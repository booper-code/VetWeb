import { createHash } from 'node:crypto';
import { FieldValue, type DocumentData, type Firestore } from 'firebase-admin/firestore';
import {
  advanceBalanceForStaff, allocatePayrollAdvances, canonicalEntry, closedPeriodCorrectionState, entryFromData, GENESIS,
  payProfileFromData, payrollAdvanceObligations, payrollBalanceForPeriod, payrollPeriodsOverlap,
  payrollMinor, pendingPayrollDeduction, periodFromData, type PayrollCommand, type PayrollPayoutLimit,
} from '@/lib/payroll';
import type { PayrollEntry } from '@/types';
import { validSegment } from './inventory-lot-transactions';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
const roles = ['owner', 'member', 'editor', 'viewer'];

function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === day;
}

const isUnpaid = (limit: PayrollPayoutLimit) =>
  !limit.voided && (limit.paidMinor < limit.approvedMinor || pendingPayrollDeduction(limit) > 0);

const validPayProfile = (data: DocumentData | undefined): data is DocumentData =>
  !!data && (data.payBasis === 'daily' || data.payBasis === 'monthly')
  && typeof data.rate === 'number' && Number.isFinite(data.rate) && data.rate >= 0;

export async function commitPayroll(db: Firestore, clinicId: string, uid: string, command: PayrollCommand) {
  if (!validSegment(clinicId) || clinicId === 'demo-clinic' || !command || typeof command !== 'object') {
    throw new Error('Choose an online payroll workspace.');
  }
  const { action } = command;
  if (!['approve', 'payout', 'entry', 'reverse', 'void', 'reconcile-advances', 'preview'].includes(action)
    || ('operationId' in command && !/^[a-f0-9-]{36}$/.test(command.operationId))
    || ((action === 'approve' || action === 'payout' || action === 'entry') && !validSegment(command.operationId))
    || ('amountMinor' in command && !whole(command.amountMinor))
    || (action !== 'approve' && action !== 'preview'
      && (typeof command.note !== 'string' || command.note.length > 500))
    || ((action === 'reverse' || action === 'void' || action === 'reconcile-advances') && !command.note.trim())) {
    throw new Error('Review the payroll details and enter a reason for any correction.');
  }
  const clinic = db.collection('clinics').doc(clinicId);
  const ledger = clinic.collection('payrollLedger');
  const periods = clinic.collection('payrollPeriods');
  const meta = clinic.collection('payrollMeta').doc('ledger');
  const fingerprint = hash(JSON.stringify(command));

  return db.runTransaction(async tx => {
    const [settings, member] = await tx.getAll(clinic, clinic.collection('members').doc(uid));
    if (!settings.exists || !roles.includes(member.get('role'))
      || (action === 'reconcile-advances' && (member.get('role') !== 'owner' || settings.get('ownerId') !== uid))) {
      throw new Error('Payroll access is unavailable for this clinic.');
    }

    let original: PayrollEntry | undefined;
    if (action === 'reverse') {
      if (!validSegment(command.entryId)) throw new Error('Choose a recorded payout.');
      const snapshot = await tx.get(ledger.doc(command.entryId));
      if (snapshot.get('type') !== 'payout') throw new Error('Choose a recorded payout.');
      original = entryFromData(snapshot.id, snapshot.data()!);
    }
    const staffId = action === 'reverse' ? original!.staffId : command.staffId;
    const periodId = action === 'reverse' ? original!.periodId ?? '' : 'periodId' in command ? command.periodId : '';
    if (!validSegment(staffId) || (periodId !== '' && !validSegment(periodId))
      || (!periodId && action !== 'entry' && action !== 'reconcile-advances')) {
      throw new Error('Choose a staff member and payroll period.');
    }
    const entryId = action === 'reverse' ? `reverse_${original!.id}`
      : action === 'reconcile-advances' ? `advance-reconciliation_${staffId}`
      : action === 'payout' || action === 'entry' ? command.operationId : null;
    if (entryId) {
      const previous = await tx.get(ledger.doc(entryId));
      if (previous.exists) {
        if (previous.get('requestFingerprint') !== fingerprint || previous.get('createdBy') !== uid) {
          throw new Error('This payroll operation was already recorded. Check the ledger.');
        }
        const { createdAt: _createdAt, ...entry } = entryFromData(entryId, previous.data()!);
        void _createdAt;
        return entry;
      }
    }

    // Reading and writing this staff document serializes approvals even when
    // both requests start with no limit in their proposed period.
    const staffState = clinic.collection('payrollReconciliations').doc(staffId);
    const [staff, state, head] = await tx.getAll(clinic.collection('staff').doc(staffId), staffState, meta);
    if (!staff.exists) throw new Error('This staff member is unavailable.');
    const allPeriods = await tx.get(periods);
    const limitSnapshots = allPeriods.empty ? [] : await tx.getAll(
      ...allPeriods.docs.map(period => period.ref.collection('payoutLimits').doc(staffId))
    );
    const limits = new Map(limitSnapshots.filter(row => row.exists).map(row => [row.ref.parent.parent!.id, row.data()!]));
    const period = allPeriods.docs.find(row => row.id === periodId);
    const limitRef = period?.ref.collection('payoutLimits').doc(staffId);
    const limit = limits.get(periodId) as (PayrollPayoutLimit & DocumentData) | undefined;
    const history = (await tx.get(ledger.where('staffId', '==', staffId))).docs
      .map(row => entryFromData(row.id, row.data())).sort((a, b) => a.seq - b.seq);
    const outstanding = payrollMinor(advanceBalanceForStaff(history, staffId));
    const reserved = [...limits.values()].reduce((total, row) => total + pendingPayrollDeduction(row as PayrollPayoutLimit), 0);
    const hasReconciliation = history.some(row => row.type === 'advance-reconciliation');
    const firstAdvance = history.find(row => row.type === 'advance');
    const ambiguous = !hasReconciliation && !!firstAdvance && history.some(row => row.type === 'payout'
      && row.advanceDeductionMinor === undefined && row.seq > firstAdvance.seq);
    let nextLimit: PayrollPayoutLimit | undefined;
    let newLimit: DocumentData | undefined;
    let newCompensation: DocumentData | undefined;
    let appliedMinor: number | undefined;
    let movement: Pick<PayrollEntry, 'type' | 'direction' | 'amount' | 'note' | 'advanceDeductionMinor'
      | 'reversesEntryId' | 'closedPeriodCorrection' | 'advanceAllocations'> | undefined;

    function allocateAdvances(amountMinor: number) {
      const allocations = allocatePayrollAdvances(payrollAdvanceObligations(history, staffId), amountMinor);
      if (allocations.reduce((total, row) => total + row.minor, 0) !== amountMinor) {
        throw new Error('The outstanding advance entries need reconciliation.');
      }
      return allocations;
    }

    function assertCoverage() {
      const target = periodFromData(period!.id, period!.data()!);
      if (!validDay(target.startDate) || !validDay(target.endDate) || target.endDate < target.startDate) {
        throw new Error('Review the payroll period dates.');
      }
      const conflict = allPeriods.docs.find(other => {
        if (other.id === periodId) return false;
        const otherLimit = limits.get(other.id);
        const otherPeriod = periodFromData(other.id, other.data());
        const hasOldPaidCoverage = !otherLimit
          && payrollBalanceForPeriod(undefined, otherPeriod, history, staffId).paidMinor > 0;
        return ((otherLimit && !otherLimit.voided) || hasOldPaidCoverage)
          && payrollPeriodsOverlap(target, otherPeriod);
      });
      if (conflict) {
        throw new Error(`Overlapping payroll coverage: ${conflict.get('startDate')} to ${conflict.get('endDate')} (period ${conflict.id}). Review both approvals before paying.`);
      }
    }

    switch (action) {
      case 'approve': {
        if (limit?.confirmationId === command.operationId && limit.confirmationFingerprint === fingerprint && limit.confirmedBy === uid) return {};
        if (period?.get('status') !== 'open') throw new Error('This payroll period is closed or unavailable.');
        if (staff.get('active') === false) throw new Error('Choose an active employee for a new approval.');
        if (limit) throw new Error('This approval already exists. After voiding it, use a new period.');
        assertCoverage();
        if (ambiguous || outstanding < 0) throw new Error('Reconcile historical salary advances before approving payroll.');
        const profile = (await tx.get(clinic.collection('payProfiles').doc(staffId))).data();
        if (!validPayProfile(profile)) throw new Error('Set a valid pay rate before confirming the payout limit.');
        const reviewed = command.reviewed;
        const deduction = reviewed?.advanceDeductionMinor ?? 0;
        if (!whole(deduction) || deduction > outstanding - reserved) {
          throw new Error('The advance balance or reservations changed. Review the available amount again.');
        }
        const { approvedMinor, paidMinor, unassignedMinor } = payrollBalanceForPeriod(
          payProfileFromData(profile), periodFromData(period.id, period.data()!), history, staffId, deduction
        );
        if (approvedMinor === null) throw new Error('The pay rate could not be calculated.');
        const unassigned = reviewed?.unassignedPaidMinor;
        if (!whole(unassigned) || unassigned > unassignedMinor) throw new Error('Use only older unassigned payouts.');
        const previouslyApplied = state.get('appliedMinor') ?? 0;
        const available = Math.max(unassignedMinor - previouslyApplied, 0);
        const paid = paidMinor + unassigned;
        if (reviewed.approvedMinor !== approvedMinor || reviewed.paidMinor !== paid
          || reviewed.availableMinor !== available || unassigned > available) {
          throw new Error('Payroll changed. Review the current amounts before confirming again.');
        }
        if (!whole(approvedMinor) || !whole(paid) || paid > approvedMinor || approvedMinor + deduction <= 0) {
          throw new Error('The already-paid amount exceeds the calculated payout limit or cannot be confirmed.');
        }
        if (unassigned > 0) appliedMinor = previouslyApplied + unassigned;
        nextLimit = { approvedMinor, paidMinor: paid, advanceDeductionMinor: deduction, deductionPosted: false };
        newLimit = {
          ...nextLimit, unassignedPaidMinor: unassigned, lastEntryId: '', confirmedBy: uid, confirmedAt: FieldValue.serverTimestamp(),
          confirmationId: command.operationId, confirmationFingerprint: fingerprint,
        };
        newCompensation = {
          baseMinor: approvedMinor + deduction,
          payBasis: profile.payBasis,
          rate: profile.rate,
          approvedMinor,
          advanceDeductionMinor: deduction,
          confirmationId: command.operationId,
          confirmedAt: FieldValue.serverTimestamp(),
        };
        break;
      }
      case 'preview': {
        if (period?.get('status') !== 'open') throw new Error('This payroll period is closed or unavailable.');
        if (staff.get('active') === false) throw new Error('Choose an active employee for a new approval.');
        if (limit) throw new Error('This approval already exists. After voiding it, use a new period.');
        assertCoverage();
        if (ambiguous || outstanding < 0) throw new Error('Reconcile historical salary advances before approving payroll.');
        const previewProfile = (await tx.get(clinic.collection('payProfiles').doc(staffId))).data();
        if (!validPayProfile(previewProfile)) throw new Error('Set a valid pay rate before confirming the payout limit.');
        const preview = payrollBalanceForPeriod(
          payProfileFromData(previewProfile!), periodFromData(period.id, period.data()), history, staffId
        );
        if (preview.approvedMinor === null) throw new Error('The pay rate could not be calculated.');
        return {
          approvedMinor: preview.approvedMinor, paidMinor: preview.paidMinor,
          unassignedMinor: preview.unassignedMinor, advanceMinor: outstanding,
        };
      }
      case 'payout': {
        const closedCorrection = period?.get('status') === 'closed';
        if (period?.get('status') !== 'open' && !closedCorrection) {
          throw new Error('This payroll period is closed or unavailable.');
        }
        if (!limit || limit.voided) throw new Error('Confirm an active payout limit first.');
        const correction = closedCorrection
          ? closedPeriodCorrectionState(periodFromData(period!.id, period!.data()!), limit, history, staffId)
          : { availableMinor: 0, pendingDeductionMinor: 0 };
        if (closedCorrection) {
          if (correction.availableMinor <= 0 && correction.pendingDeductionMinor <= 0) {
            throw new Error('This payroll period is closed or unavailable.');
          }
          if (!command.note.trim()) throw new Error('Enter a reason for the closed-period correction.');
        }
        assertCoverage();
        if (ambiguous || (firstAdvance && limit.advanceDeductionMinor === undefined && !hasReconciliation)) {
          throw new Error('Reconcile historical salary advances before making another payroll payment.');
        }
        const deduction = pendingPayrollDeduction(limit);
        const reviewed = command.reviewed;
        if (reviewed?.approvedMinor !== limit.approvedMinor || reviewed?.paidMinor !== limit.paidMinor
          || pendingPayrollDeduction(reviewed) !== deduction) {
          throw new Error('Payroll changed. Review the current amounts and confirm again.');
        }
        const { amountMinor } = command;
        if (!whole(amountMinor) || (amountMinor === 0 && deduction === 0)
          || amountMinor > limit.approvedMinor - limit.paidMinor
          || (closedCorrection && amountMinor > correction.availableMinor)
          || (deduction > 0 && outstanding < reserved)) {
          throw new Error('The reviewed payout exceeds the amount available or has nothing to post.');
        }
        nextLimit = { ...limit, paidMinor: limit.paidMinor + amountMinor, deductionPosted: !!limit.deductionPosted || deduction > 0 };
        movement = { type: 'payout', direction: 'out', amount: amountMinor / 100, advanceDeductionMinor: deduction,
          ...(deduction ? { advanceAllocations: allocateAdvances(deduction) } : {}),
          ...(closedCorrection ? { closedPeriodCorrection: true } : {}), note: command.note.trim() };
        break;
      }
      case 'reverse': {
        if (!limit || limit.voided || !original || (limit.unassignedPaidMinor ?? 0) > limit.paidMinor - payrollMinor(original.amount)) {
          throw new Error('This payout has no matching balance to reverse. Reconcile the historical ledger first.');
        }
        const deduction = original.advanceDeductionMinor ?? 0;
        nextLimit = { ...limit, paidMinor: limit.paidMinor - payrollMinor(original.amount), deductionPosted: deduction ? false : !!limit.deductionPosted };
        movement = { type: 'payout-reversal', direction: 'in', amount: original.amount,
          advanceDeductionMinor: -deduction, reversesEntryId: original.id, note: command.note.trim(),
          ...(original.advanceAllocations ? { advanceAllocations: original.advanceAllocations.map(row => ({ ...row, minor: -row.minor })) } : {}) };
        break;
      }
      case 'void': {
        if (limit?.voided && limit.voidFingerprint === fingerprint && limit.voidedBy === uid) return {};
        const previouslyAssigned = limit?.unassignedPaidMinor ?? 0;
        if (!limit || limit.voided || limit.paidMinor !== previouslyAssigned || limit.deductionPosted) {
          throw new Error('Reverse recorded payouts and deductions before voiding this approval.');
        }
        if (previouslyAssigned) {
          appliedMinor = (state.get('appliedMinor') ?? 0) - previouslyAssigned;
          if (!whole(appliedMinor)) throw new Error('The older payout assignments need reconciliation.');
        }
        nextLimit = { ...limit, voided: true };
        newLimit = { ...nextLimit, voidedBy: uid, voidedAt: FieldValue.serverTimestamp(), voidReason: command.note.trim(), voidFingerprint: fingerprint };
        break;
      }
      case 'entry': {
        if (!whole(command.amountMinor) || command.amountMinor === 0
          || !['advance', 'repayment', 'adjustment'].includes(command.type)
          || !['in', 'out'].includes(command.direction)
          || (command.type === 'advance' && command.direction !== 'out')
          || (command.type === 'repayment' && (command.direction !== 'in' || ambiguous || command.amountMinor > outstanding - reserved))) {
          throw new Error('Review the direction and amount. Cash repayments cannot use advances reserved for payroll.');
        }
        if (periodId && !period) throw new Error('Choose an existing payroll period.');
        movement = { type: command.type, direction: command.direction, amount: command.amountMinor / 100, note: command.note.trim(),
          ...(command.type === 'repayment' ? { advanceAllocations: allocateAdvances(command.amountMinor) } : {}) };
        break;
      }
      case 'reconcile-advances': {
        if (!ambiguous && !(firstAdvance && [...limits.values()].some(row => !row.voided && row.advanceDeductionMinor === undefined))) {
          throw new Error('There are no historical salary deductions awaiting review.');
        }
        if (!whole(command.amountMinor) || command.amountMinor > outstanding - reserved) {
          throw new Error('The historical deduction cannot exceed the unreserved advance balance.');
        }
        movement = { type: 'advance-reconciliation', direction: 'in', amount: 0, advanceDeductionMinor: command.amountMinor, note: command.note.trim(),
          ...(command.amountMinor ? { advanceAllocations: allocateAdvances(command.amountMinor) } : {}) };
        break;
      }
    }

    const summaryRef = period?.ref.collection('payoutState').doc('summary');
    const countChange = nextLimit ? Number(isUnpaid(nextLimit)) - Number(!!limit && isUnpaid(limit)) : 0;
    if (summaryRef && countChange) {
      const total = ((await tx.get(summaryRef)).get('unpaidCount') ?? 0) + countChange;
      if (!whole(total)) throw new Error('The payroll period summary needs reconciliation.');
      tx.set(summaryRef, { unpaidCount: total, lastStaffId: staffId });
    }
    if (period && newCompensation) tx.set(period.ref.collection('compensations').doc(staffId), newCompensation);
    tx.set(staffState, {
      revision: FieldValue.increment(1),
      reservedAdvanceMinor: reserved + (nextLimit ? pendingPayrollDeduction(nextLimit) - (limit ? pendingPayrollDeduction(limit) : 0) : 0),
      ...(appliedMinor === undefined ? {} : { appliedMinor, lastPeriodId: periodId }),
    }, { merge: true });
    if (limitRef && newLimit) tx.set(limitRef, newLimit);
    else if (limitRef && nextLimit) tx.update(limitRef, {
      paidMinor: nextLimit.paidMinor, deductionPosted: nextLimit.deductionPosted, lastEntryId: entryId,
    });
    if (!movement || !entryId) return {};
    const entry = {
      seq: (head.get('seq') ?? 0) + 1, ...movement, staffId, staffName: staff.get('name'), periodId,
      createdBy: uid, prevHash: head.get('hash') ?? GENESIS,
    };
    const entryHash = hash(canonicalEntry(entry));
    tx.create(ledger.doc(entryId), { ...entry, hash: entryHash, requestFingerprint: fingerprint, createdAt: FieldValue.serverTimestamp() });
    tx.set(meta, { seq: entry.seq, hash: entryHash, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { id: entryId, ...entry, hash: entryHash };
  });
}
