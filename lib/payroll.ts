import type {
  PayBasis,
  PayrollCompensation,
  PayrollEntry,
  PayrollEntryType,
  PayrollPeriod,
  StaffMember,
  StaffPayProfile
} from '@/types';
import type { DocumentData, Firestore } from 'firebase/firestore';
import { initializeFirebase } from '@/lib/firebase';
import { mutateClinicalRecord, mutateClinicalRecords } from '@/lib/clinical-mutations';
import type { ClinicalMutation } from '@/lib/clinical-mutations';

type FirestoreModule = typeof import('firebase/firestore');
type FirebaseHandles = { db: Firestore; fs: FirestoreModule; uid?: string };
export type PayrollActor = { uid: string; isCurrent: () => boolean };

export const GENESIS = 'GENESIS';

const getHandles = async (): Promise<FirebaseHandles> => {
  const { db: initializedDb, firestore: initializedModule, auth } = await initializeFirebase();
  const db = initializedDb as Firestore | null;
  const fs = initializedModule as FirestoreModule | null;
  if (!db || !fs) throw new Error('Firebase is not available. Check the connection and try again.');
  return { db, fs, uid: auth?.currentUser?.uid };
};

const getWriteHandles = async (actor: PayrollActor) => {
  const handles = await getHandles();
  if (!actor.uid || handles.uid !== actor.uid) throw new Error('The signed-in account changed. Reopen Staff & Payroll.');
  if (!actor.isCurrent()) throw new Error('The clinic workspace changed. Reopen Staff & Payroll.');
  return { ...handles, uid: actor.uid };
};

export const payProfileFromData = (data: DocumentData): StaffPayProfile => ({
  revision: data.revision ?? 0,
  payBasis: data.payBasis === 'monthly' ? 'monthly' : 'daily',
  rate: Number(data.rate) || 0
});

const staffFromData = (id: string, data: DocumentData): StaffMember => ({
  id,
  revision: data.revision ?? 0,
  name: typeof data.name === 'string' ? data.name : 'Unnamed staff',
  kind: data.kind === 'veterinarian' ? 'veterinarian' : 'employee',
  position: typeof data.position === 'string' ? data.position : '',
  email: typeof data.email === 'string' ? data.email : '',
  phone: typeof data.phone === 'string' ? data.phone : '',
  active: data.active !== false,
  hiredAt: typeof data.hiredAt === 'string' ? data.hiredAt : '',
  notes: typeof data.notes === 'string' ? data.notes : '',
  prcLicense: typeof data.prcLicense === 'string' ? data.prcLicense : '',
  ptrNumber: typeof data.ptrNumber === 'string' ? data.ptrNumber : '',
  tinNumber: typeof data.tinNumber === 'string' ? data.tinNumber : '',
  s2Number: typeof data.s2Number === 'string' ? data.s2Number : ''
});

/** Strictly parse the owner-only frozen compensation. Missing, null, or empty
 *  numeric fields stay unknown instead of becoming a zero gross amount. */
export const payrollCompensationFromData = (data: DocumentData | undefined): PayrollCompensation | null => {
  if (!data || typeof data !== 'object'
    || typeof data.baseMinor !== 'number' || !Number.isSafeInteger(data.baseMinor) || data.baseMinor < 0) return null;
  const compensation: PayrollCompensation = { baseMinor: data.baseMinor };
  if (data.payBasis === 'daily' || data.payBasis === 'monthly') compensation.payBasis = data.payBasis;
  if (typeof data.rate === 'number' && Number.isFinite(data.rate) && data.rate >= 0) compensation.rate = data.rate;
  if (typeof data.approvedMinor === 'number' && Number.isSafeInteger(data.approvedMinor) && data.approvedMinor >= 0) {
    compensation.approvedMinor = data.approvedMinor;
  }
  if (typeof data.advanceDeductionMinor === 'number' && Number.isSafeInteger(data.advanceDeductionMinor)
    && data.advanceDeductionMinor >= 0) compensation.advanceDeductionMinor = data.advanceDeductionMinor;
  if (typeof data.confirmationId === 'string' && data.confirmationId) compensation.confirmationId = data.confirmationId;
  return compensation;
};

export const periodFromData = (id: string, data: DocumentData): PayrollPeriod => ({
  id,
  revision: data.revision ?? 0,
  startDate: typeof data.startDate === 'string' ? data.startDate : '',
  endDate: typeof data.endDate === 'string' ? data.endDate : '',
  status: data.status === 'closed' ? 'closed' : 'open',
  createdAt: data.createdAt ?? null,
  closedAt: data.closedAt ?? null
});

export const entryFromData = (id: string, data: DocumentData): PayrollEntry => ({
  id,
  seq: Number(data.seq) || 0,
  type: (data.type as PayrollEntryType) || 'adjustment',
  direction: data.direction === 'in' ? 'in' : 'out',
  staffId: typeof data.staffId === 'string' ? data.staffId : '',
  staffName: typeof data.staffName === 'string' ? data.staffName : '',
  amount: Number(data.amount) || 0,
  periodId: typeof data.periodId === 'string' ? data.periodId : '',
  note: typeof data.note === 'string' ? data.note : '',
  createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
  createdAt: data.createdAt ?? null,
  prevHash: typeof data.prevHash === 'string' ? data.prevHash : '',
  hash: typeof data.hash === 'string' ? data.hash : '',
  ...(typeof data.advanceDeductionMinor === 'number' ? { advanceDeductionMinor: data.advanceDeductionMinor } : {}),
  ...(typeof data.reversesEntryId === 'string' ? { reversesEntryId: data.reversesEntryId } : {}),
  ...(data.closedPeriodCorrection === true ? { closedPeriodCorrection: true } : {}),
  ...(Array.isArray(data.advanceAllocations) ? { advanceAllocations: data.advanceAllocations } : {}),
});

export const listStaff = async (clinicId: string): Promise<StaffMember[]> => {
  const { db, fs } = await getHandles();
  const snapshot = await fs.getDocs(fs.collection(db, 'clinics', clinicId, 'staff'));
  return snapshot.docs
    .map(member => staffFromData(member.id, member.data()))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
};

export const saveStaffMember = async (
  clinicId: string,
  staff: Omit<StaffMember, 'id'> & { id?: string },
  profile: StaffPayProfile | undefined,
  actor: PayrollActor
): Promise<StaffMember> => {
  const name = staff.name.trim();
  if (!name) throw new Error('Enter the staff member’s name.');
  if (profile && (!Number.isFinite(profile.rate) || profile.rate < 0)) throw new Error('Enter a valid pay rate.');

  const prcLicense = staff.prcLicense?.trim() ?? '';
  const ptrNumber = staff.ptrNumber?.trim() ?? '';
  const tinNumber = staff.tinNumber?.trim() ?? '';
  const s2Number = staff.s2Number?.trim() ?? '';
  if (prcLicense.length > 60 || ptrNumber.length > 60 || tinNumber.length > 60 || s2Number.length > 60) {
    throw new Error('License credentials are limited to 60 characters each.');
  }

  const { db, fs, uid } = await getWriteHandles(actor);
  const payload = {
    name,
    kind: staff.kind,
    position: staff.position.trim(),
    email: staff.email?.trim().toLowerCase() ?? '',
    phone: staff.phone?.trim() ?? '',
    active: staff.active,
    hiredAt: staff.hiredAt ?? '',
    notes: staff.notes?.trim() ?? '',
    ...(prcLicense || staff.prcLicense !== undefined ? { prcLicense } : {}),
    ...(ptrNumber || staff.ptrNumber !== undefined ? { ptrNumber } : {}),
    ...(tinNumber || staff.tinNumber !== undefined ? { tinNumber } : {}),
    ...(s2Number || staff.s2Number !== undefined ? { s2Number } : {})
  };

  const id = staff.id ?? fs.doc(fs.collection(db, 'clinics', clinicId, 'staff')).id;
  const writes: ClinicalMutation[] = [{
    clinicId, collection: 'staff', id, expectedRevision: staff.id ? staff.revision ?? 0 : null,
    expectedUid: uid, action: 'save', data: payload
  }];
  if (profile) writes.push({
    clinicId, collection: 'payProfiles', id, expectedRevision: profile.revision ?? null, expectedUid: uid, action: 'save',
    data: { payBasis: profile.payBasis, rate: profile.rate, updatedAt: fs.serverTimestamp() }
  });
  const [saved] = await mutateClinicalRecords(writes);
  return { id, ...payload, revision: saved.revision };
};

export const listPayProfiles = async (clinicId: string): Promise<Record<string, StaffPayProfile>> => {
  const { db, fs } = await getHandles();
  const snapshot = await fs.getDocs(fs.collection(db, 'clinics', clinicId, 'payProfiles'));
  const profiles: Record<string, StaffPayProfile> = {};
  snapshot.docs.forEach(profile => {
    profiles[profile.id] = payProfileFromData(profile.data());
  });
  return profiles;
};

export const listPayrollPeriods = async (clinicId: string): Promise<PayrollPeriod[]> => {
  const { db, fs } = await getHandles();
  const snapshot = await fs.getDocs(fs.collection(db, 'clinics', clinicId, 'payrollPeriods'));
  return snapshot.docs
    .map(period => periodFromData(period.id, period.data()))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
};

export const createPayrollPeriod = async (
  clinicId: string,
  startDate: string,
  endDate: string,
  actor: PayrollActor
): Promise<PayrollPeriod> => {
  if (!startDate || !endDate) throw new Error('Choose a start and end date.');
  if (endDate < startDate) throw new Error('The end date must be on or after the start date.');

  const { fs, uid } = await getWriteHandles(actor);
  const saved = await mutateClinicalRecord({
    clinicId, collection: 'payrollPeriods', expectedRevision: null, expectedUid: uid, action: 'save',
    data: { startDate, endDate, status: 'open', createdAt: fs.serverTimestamp() }
  });
  return { id: saved.id, revision: saved.revision, startDate, endDate, status: 'open' };
};

export const closePayrollPeriod = async (clinicId: string, periodId: string, revision: number, actor: PayrollActor): Promise<void> => {
  const { db, fs, uid } = await getWriteHandles(actor);
  const summary = fs.doc(db, 'clinics', clinicId, 'payrollPeriods', periodId, 'payoutState', 'summary');
  const assertSettled = (data: DocumentData | undefined) => {
    if ((data?.unpaidCount ?? 0) > 0) throw new PayrollPayoutLimitError('Finish confirmed payouts before closing this period.');
  };
  assertSettled((await fs.getDocFromServer(summary)).data());
  if (!actor.isCurrent()) throw new Error('The clinic workspace changed. Reopen Staff & Payroll.');
  try {
    await mutateClinicalRecord({
      clinicId, collection: 'payrollPeriods', id: periodId, expectedRevision: revision, expectedUid: uid, action: 'save',
      data: { status: 'closed', closedAt: fs.serverTimestamp() }
    });
  } catch (error) {
    if (actor.isCurrent() && error instanceof Error && 'code' in error && error.code === 'permission-denied') {
      const current = await fs.getDocFromServer(summary).catch(() => null);
      if (current && actor.isCurrent()) assertSettled(current.data());
    }
    throw error;
  }
};

export const listPayrollEntries = async (clinicId: string): Promise<PayrollEntry[]> => {
  const { db, fs } = await getHandles();
  const snapshot = await fs.getDocsFromServer(
    fs.query(fs.collection(db, 'clinics', clinicId, 'payrollLedger'), fs.orderBy('seq', 'asc'))
  );
  return snapshot.docs.map(entry => entryFromData(entry.id, entry.data()));
};

const sha256 = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
};

/** Deterministic string for hashing. Server timestamps are excluded because
 *  they are only resolved after the write completes. */
export const canonicalEntry = (entry: Omit<PayrollEntry, 'id' | 'hash' | 'createdAt'>) =>
  JSON.stringify([
    entry.seq,
    entry.type,
    entry.direction,
    entry.staffId,
    entry.staffName,
    entry.amount,
    entry.periodId ?? '',
    entry.note ?? '',
    entry.createdBy,
    entry.prevHash,
    ...(entry.advanceDeductionMinor !== undefined || entry.reversesEntryId
      ? [entry.advanceDeductionMinor ?? 0, entry.reversesEntryId ?? ''] : []),
    ...(entry.closedPeriodCorrection ? [true] : []),
    ...(entry.advanceAllocations ? [entry.advanceAllocations.map(({ advanceId, minor }) => [advanceId, minor])] : []),
  ]);

export class PayrollPayoutLimitError extends Error {}

export type PayrollPayoutLimit = {
  approvedMinor: number; paidMinor: number; advanceDeductionMinor?: number; deductionPosted?: boolean; voided?: boolean;
  unassignedPaidMinor?: number; voidReason?: string;
};
export type ReviewedPayrollApproval = PayrollPayoutLimit & { unassignedPaidMinor: number; availableMinor: number };
type ManualPayrollType = 'advance' | 'repayment' | 'adjustment';
export type PayrollCommand =
  | { action: 'approve'; staffId: string; periodId: string; operationId: string; reviewed: ReviewedPayrollApproval }
  | { action: 'payout'; staffId: string; periodId: string; operationId: string; amountMinor: number; reviewed: PayrollPayoutLimit; note: string }
  | { action: 'entry'; staffId: string; periodId: string; operationId: string; type: ManualPayrollType; direction: 'in' | 'out'; amountMinor: number; note: string }
  | { action: 'reverse'; entryId: string; note: string }
  | { action: 'void'; staffId: string; periodId: string; note: string }
  | { action: 'reconcile-advances'; staffId: string; amountMinor: number; note: string };

export function pendingPayrollDeduction(limit: PayrollPayoutLimit) {
  return limit.voided || limit.deductionPosted ? 0 : limit.advanceDeductionMinor ?? 0;
}

export const payrollPeriodsOverlap = (a: PayrollPeriod, b: PayrollPeriod) =>
  a.startDate <= b.endDate && b.startDate <= a.endDate;

export async function loadPayrollCoverageConflicts(clinicId: string, actor: PayrollActor) {
  const { db, fs } = await getWriteHandles(actor);
  const periodRows = await fs.getDocsFromServer(fs.collection(db, 'clinics', clinicId, 'payrollPeriods'));
  const coverage = new Map<string, PayrollPeriod[]>();
  const conflicts: { staffId: string; first: PayrollPeriod; second: PayrollPeriod }[] = [];
  for (const row of periodRows.docs) {
    if (!actor.isCurrent()) throw new Error('The payroll workspace changed.');
    const period = periodFromData(row.id, row.data());
    const approvals = await fs.getDocsFromServer(fs.collection(row.ref, 'payoutLimits'));
    for (const approval of approvals.docs) {
      if (approval.data().voided) continue;
      const earlier = coverage.get(approval.id) ?? [];
      for (const other of earlier) {
        if (payrollPeriodsOverlap(other, period)) conflicts.push({ staffId: approval.id, first: other, second: period });
      }
      earlier.push(period);
      coverage.set(approval.id, earlier);
    }
  }
  if (!actor.isCurrent()) throw new Error('The payroll workspace changed.');
  return conflicts;
}

export const loadPayrollReservations = async (clinicId: string, staffId: string, actor: PayrollActor) => {
  const { db, fs } = await getWriteHandles(actor);
  const snapshot = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'payrollReconciliations', staffId));
  if (!actor.isCurrent()) throw new Error('The clinic workspace changed. Reopen Staff & Payroll.');
  const data = snapshot.data();
  return { appliedMinor: data?.appliedMinor ?? 0, reservedAdvanceMinor: data?.reservedAdvanceMinor ?? 0 };
};

export const watchPayrollPayoutLimits = async (
  clinicId: string,
  periodId: string,
  onLimits: (limits: Record<string, PayrollPayoutLimit> | null) => void,
  onError: (error: Error) => void
) => {
  const { db, fs } = await getHandles();
  const limits = fs.collection(db, 'clinics', clinicId, 'payrollPeriods', periodId, 'payoutLimits');
  return fs.onSnapshot(limits, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) {
      onLimits(null);
      return;
    }
    if (snapshot.metadata.hasPendingWrites) return;
    onLimits(Object.fromEntries(snapshot.docs.map(row => {
      const { approvedMinor, paidMinor, advanceDeductionMinor, deductionPosted, voided, unassignedPaidMinor, voidReason } = row.data();
      return [row.id, { approvedMinor, paidMinor, advanceDeductionMinor, deductionPosted, voided, unassignedPaidMinor, voidReason }];
    })));
  }, onError);
};

/** Owner-only frozen compensation snapshots, kept out of the member-readable
 *  period, payout-limit, and ledger documents. */
export const watchPayrollCompensations = async (
  clinicId: string,
  periodId: string,
  onCompensations: (compensations: Record<string, PayrollCompensation> | null) => void,
  onError: (error: Error) => void
) => {
  const { db, fs } = await getHandles();
  const compensations = fs.collection(db, 'clinics', clinicId, 'payrollPeriods', periodId, 'compensations');
  return fs.onSnapshot(compensations, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) {
      onCompensations(null);
      return;
    }
    if (snapshot.metadata.hasPendingWrites) return;
    onCompensations(Object.fromEntries(snapshot.docs.flatMap(row => {
      const compensation = payrollCompensationFromData(row.data());
      return compensation ? [[row.id, compensation]] : [];
    })));
  }, onError);
};

export const confirmPayrollPayoutLimit = async (
  clinicId: string,
  periodId: string,
  staffId: string,
  reviewed: ReviewedPayrollApproval,
  actor: PayrollActor,
  operationId = crypto.randomUUID()
): Promise<void> => sendPayroll(clinicId, actor, { action: 'approve', staffId, periodId, reviewed, operationId });

export const appendPayrollEntry = async ({
  clinicId,
  actor,
  type,
  direction,
  staff,
  amount,
  periodId,
  note,
  reviewedLimit,
  operationId = crypto.randomUUID()
}: {
  clinicId: string;
  actor: PayrollActor;
  direction: 'in' | 'out';
  staff: Pick<StaffMember, 'id' | 'name'>;
  amount: number;
  note?: string;
  operationId?: string;
} & (
  | { type: 'payout'; periodId: string; reviewedLimit: PayrollPayoutLimit }
  | { type: ManualPayrollType; periodId?: string; reviewedLimit?: never }
)): Promise<PayrollEntry> => {
  const amountMinor = payrollMinor(amount);
  if (!Number.isSafeInteger(amountMinor) || amount !== amountMinor / 100 || amount < 0) {
    throw new PayrollPayoutLimitError('Enter an amount with up to two decimal places.');
  }
  const fields = { staffId: staff.id, operationId, amountMinor, note: note?.trim() ?? '' };
  return sendPayroll(clinicId, actor, type === 'payout'
    ? { ...fields, action: 'payout', periodId, reviewed: reviewedLimit }
    : { ...fields, action: 'entry', periodId: periodId ?? '', type, direction });
};

export async function sendPayroll<T>(clinicId: string, actor: PayrollActor, command: PayrollCommand): Promise<T> {
  const endpoint = process.env.NEXT_PUBLIC_PAYROLL_ENDPOINT;
  if (!endpoint) throw new PayrollPayoutLimitError('The trusted payroll service is not configured.');
  const { auth } = await initializeFirebase();
  const current = () => {
    if (!actor.isCurrent() || auth.currentUser?.uid !== actor.uid) throw new PayrollPayoutLimitError('The payroll workspace changed.');
    return auth.currentUser;
  };
  const token = await current().getIdToken();
  current();
  const response = await fetch(endpoint, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId, command }), redirect: 'error', signal: AbortSignal.timeout(25_000),
  });
  current();
  const result = await response.json();
  if (response.status >= 500) throw new Error('The payroll result could not be confirmed.');
  if (!response.ok) throw new PayrollPayoutLimitError(result.message ?? 'Payroll changes are unavailable.');
  return result;
}

export type PayrollHead = { seq: number; hash: string };

export const getPayrollHead = async (clinicId: string): Promise<PayrollHead | null> => {
  const { db, fs } = await getHandles();
  const snapshot = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'payrollMeta', 'ledger'));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  return { seq: Number(data.seq) || 0, hash: typeof data.hash === 'string' ? data.hash : '' };
};

export type ChainVerification =
  | { ok: true; count: number }
  | { ok: false; count: number; brokenAt: number; reason: string };

/** Recomputes the chain and compares it with the recorded head. Any edited,
 *  reordered, or deleted entry — including trailing entries — breaks it. */
export const verifyPayrollChain = async (
  entries: PayrollEntry[],
  head?: PayrollHead | null
): Promise<ChainVerification> => {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let previous = GENESIS;

  for (let index = 0; index < sorted.length; index += 1) {
    const entry = sorted[index];

    if (entry.seq !== index + 1) {
      return { ok: false, count: sorted.length, brokenAt: entry.seq, reason: 'A ledger entry is missing or reordered.' };
    }
    if (entry.prevHash !== previous) {
      return { ok: false, count: sorted.length, brokenAt: entry.seq, reason: 'An earlier entry was modified.' };
    }

    const expected = await sha256(canonicalEntry(entry));
    if (expected !== entry.hash) {
      return { ok: false, count: sorted.length, brokenAt: entry.seq, reason: 'This entry does not match its recorded hash.' };
    }

    previous = entry.hash;
  }

  if (head && head.seq > 0) {
    if (sorted.length !== head.seq) {
      return {
        ok: false,
        count: sorted.length,
        brokenAt: sorted.length + 1,
        reason: `The ledger has ${sorted.length} entries but the recorded head is #${head.seq}.`
      };
    }
    if (previous !== head.hash) {
      return { ok: false, count: sorted.length, brokenAt: head.seq, reason: 'The last entry does not match the recorded head.' };
    }
  }

  return { ok: true, count: sorted.length };
};

// Payroll periods are calendar dates, not instants in the device timezone.
const payrollDate = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
};

const countWorkingDays = (start: Date, end: Date): number => {
  let days = 0;
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
};

export const basePayForPeriod = (
  profile: StaffPayProfile | undefined,
  period: Pick<PayrollPeriod, 'startDate' | 'endDate'>
): number => {
  if (!profile) return 0;
  const start = payrollDate(period.startDate);
  const end = payrollDate(period.endDate);
  if (!start || !end || end < start) return 0;
  if (profile.payBasis === 'daily') return profile.rate * countWorkingDays(start, end);

  // Prorate each part of the period against the working days in its own month.
  let base = 0;
  const monthStart = new Date(start);
  monthStart.setUTCDate(1);
  for (; monthStart <= end; monthStart.setUTCMonth(monthStart.getUTCMonth() + 1)) {
    const monthEnd = new Date(monthStart);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
    const coveredStart = start > monthStart ? start : monthStart;
    const coveredEnd = end < monthEnd ? end : monthEnd;
    base += (profile.rate * countWorkingDays(coveredStart, coveredEnd)) / countWorkingDays(monthStart, monthEnd);
  }
  return base;
};

/** Positive means the clinic has released more cash to the staff member than
 *  has been repaid. Payouts and adjustments do not change this balance. */
export const advanceBalanceForStaff = (entries: PayrollEntry[], staffId: string): number =>
  entries
    .filter(entry => entry.staffId === staffId)
    .reduce((balance, entry) => {
      if (entry.type === 'advance') return balance + payrollMinor(entry.amount);
      if (entry.type === 'repayment') return balance - payrollMinor(entry.amount);
      return balance - (entry.advanceDeductionMinor ?? 0);
    }, 0) / 100;

export const payrollMinor = (amount: number): number => Math.round((amount + Math.abs(amount) * Number.EPSILON) * 100);

type AdvanceAllocation = NonNullable<PayrollEntry['advanceAllocations']>[number];

export function allocatePayrollAdvances(obligations: AdvanceAllocation[], amountMinor: number) {
  const allocated: AdvanceAllocation[] = [];
  for (const { advanceId, minor } of obligations) {
    if (amountMinor <= 0) break;
    const applied = Math.min(minor, amountMinor);
    if (applied > 0) allocated.push({ advanceId, minor: applied });
    amountMinor -= applied;
  }
  return allocated;
}

export function payrollAdvanceObligations(entries: PayrollEntry[], staffId: string) {
  const obligations = new Map<string, AdvanceAllocation>();
  for (const entry of entries.filter(row => row.staffId === staffId).sort((a, b) => a.seq - b.seq)) {
    if (entry.type === 'advance') {
      obligations.set(entry.id, { advanceId: entry.id, minor: payrollMinor(entry.amount) });
      continue;
    }
    const amount = entry.type === 'repayment' ? payrollMinor(entry.amount) : entry.advanceDeductionMinor ?? 0;
    const allocations = entry.advanceAllocations
      ?? (amount > 0 ? allocatePayrollAdvances([...obligations.values()], amount) : []);
    for (const { advanceId, minor } of allocations) {
      const obligation = obligations.get(advanceId);
      if (obligation) obligation.minor -= minor;
    }
  }
  return [...obligations.values()].filter(obligation => obligation.minor > 0);
}

export const payrollBalanceForPeriod = (
  profile: StaffPayProfile | undefined,
  period: Pick<PayrollPeriod, 'id' | 'startDate' | 'endDate'> & Partial<Pick<PayrollPeriod, 'status'>>,
  entries: PayrollEntry[],
  staffId: string,
  deductionMinor = 0,
  compensation?: PayrollCompensation | null
) => {
  const frozenBaseMinor = compensation?.baseMinor;
  // Only an explicit approval snapshot or the current open-period profile can
  // produce a base. Missing legacy values and closed periods stay unknown.
  const baseMinor = Number.isSafeInteger(frozenBaseMinor) && frozenBaseMinor! >= 0
    ? frozenBaseMinor!
    : period.status === 'closed' || !profile ? null : payrollMinor(basePayForPeriod(profile, period));
  const advance = advanceBalanceForStaff(entries, staffId);
  let paidMinor = 0;
  let unassignedMinor = 0;
  for (const entry of entries) {
    if (entry.staffId !== staffId || (entry.type !== 'payout' && entry.type !== 'payout-reversal')) continue;
    if (entry.periodId === period.id) paidMinor += (entry.type === 'payout' ? 1 : -1) * payrollMinor(entry.amount);
    else if (!entry.periodId) unassignedMinor += payrollMinor(entry.amount);
  }
  const approvedMinor = baseMinor === null ? null : baseMinor - deductionMinor;
  return {
    base: baseMinor === null ? null : baseMinor / 100,
    baseRecorded: baseMinor !== null,
    advance, paidMinor, unassignedMinor, approvedMinor,
    remaining: approvedMinor === null ? null : Math.max(approvedMinor - paidMinor, 0) / 100
  };
};

export const currentPeriodEntries = (entries: PayrollEntry[], periodId: string): PayrollEntry[] =>
  entries.filter(entry => entry.periodId === periodId);

export type ClosedPeriodCorrection = { availableMinor: number; pendingDeductionMinor: number };

/** A closed period stays final, but reversing one of its payouts reopens only
 *  that reversed cash amount (and its original deduction) for a recorded
 *  correction. Valid installments are left untouched. */
export const closedPeriodCorrectionState = (
  period: Pick<PayrollPeriod, 'id' | 'status'>,
  limit: PayrollPayoutLimit | undefined,
  entries: PayrollEntry[],
  staffId: string
): ClosedPeriodCorrection => {
  if (period.status !== 'closed' || !limit || limit.voided) {
    return { availableMinor: 0, pendingDeductionMinor: 0 };
  }
  const remainingMinor = Math.max(limit.approvedMinor - limit.paidMinor, 0);
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  let reversedMinor = 0;
  let hasReversal = false;
  for (const entry of entries) {
    if (entry.staffId !== staffId || entry.periodId !== period.id || entry.type !== 'payout-reversal') continue;
    hasReversal = true;
    const original = entry.reversesEntryId ? byId.get(entry.reversesEntryId) : undefined;
    if (!original?.closedPeriodCorrection) reversedMinor += payrollMinor(entry.amount);
  }
  let correctedMinor = 0;
  for (const entry of entries) {
    if (entry.staffId !== staffId || entry.periodId !== period.id || entry.type !== 'payout' || !entry.closedPeriodCorrection) continue;
    const returnedMinor = entries.reduce((total, row) => row.type === 'payout-reversal' && row.reversesEntryId === entry.id
      ? total + payrollMinor(row.amount) : total, 0);
    correctedMinor += payrollMinor(entry.amount) - returnedMinor;
  }
  return {
    availableMinor: Math.min(Math.max(reversedMinor - correctedMinor, 0), remainingMinor),
    pendingDeductionMinor: hasReversal ? pendingPayrollDeduction(limit) : 0,
  };
};

export const payBasisLabel = (basis: PayBasis): string =>
  basis === 'monthly' ? 'Monthly' : 'Daily';
