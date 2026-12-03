"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Briefcase,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Loader2,
  PlusCircle,
  ShieldCheck,
  Wallet
} from 'lucide-react';
import type {
  ClinicRole,
  ClinicSessionUser,
  PayrollCompensation,
  PayrollEntry,
  PayrollEntryType,
  PayrollPeriod,
  StaffKind,
  StaffMember,
  StaffPayProfile
} from '@/types';
import { parsePhpMinor } from '@/lib/billing-values';
import {
  appendPayrollEntry,
  closedPeriodCorrectionState,
  closePayrollPeriod,
  confirmPayrollPayoutLimit,
  createPayrollPeriod,
  getPayrollHead,
  listPayProfiles,
  listPayrollEntries,
  listPayrollPeriods,
  listStaff,
  loadPayrollCoverageConflicts,
  loadPayrollReservations,
  payrollBalanceForPeriod,
  pendingPayrollDeduction,
  PayrollPayoutLimitError,
  saveStaffMember,
  sendPayroll,
  verifyPayrollChain,
  watchPayrollCompensations,
  watchPayrollPayoutLimits,
  type ChainVerification,
  type PayrollHead,
  type PayrollCommand,
  type PayrollPayoutLimit
} from '@/lib/payroll';

const currency = (value: number) =>
  `PHP ${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const startOfWeek = () => {
  const today = new Date();
  const weekday = today.getDay();
  const diff = weekday === 0 ? -6 : 1 - weekday;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diff);
  return monday;
};

const DEMO_STAFF: StaffMember[] = [
  {
    id: 'demo-vet-1',
    name: 'Dr. Ana Reyes',
    kind: 'veterinarian',
    position: 'Senior Veterinarian',
    email: 'ana.reyes@example.com',
    phone: '0917-000-0001',
    active: true,
    hiredAt: '2023-02-01',
    notes: ''
  },
  {
    id: 'demo-vet-2',
    name: 'Dr. Marco Lim',
    kind: 'veterinarian',
    position: 'Associate Veterinarian',
    email: 'marco.lim@example.com',
    phone: '0917-000-0002',
    active: true,
    hiredAt: '2024-06-15',
    notes: ''
  },
  {
    id: 'demo-emp-1',
    name: 'Joy Santos',
    kind: 'employee',
    position: 'Veterinary Assistant',
    email: 'joy.santos@example.com',
    phone: '0917-000-0003',
    active: true,
    hiredAt: '2024-01-10',
    notes: ''
  }
];

type StaffDraft = {
  id?: string;
  revision?: number;
  payRevision?: number;
  name: string;
  kind: StaffKind;
  position: string;
  email: string;
  phone: string;
  active: boolean;
  hiredAt: string;
  notes: string;
  payBasis: StaffPayProfile['payBasis'];
  rate: string;
};

type PayrollReview = {
  operationId: string;
  member: StaffMember;
  period: PayrollPeriod;
  approvedMinor: number;
  paidMinor: number;
} & (
  | { kind: 'limit'; availableMinor: number; outstandingMinor: number }
  | ({ kind: 'payout'; requestedMinor: number; source: 'calculated' | 'manual'; note: string; closedPeriodCorrection?: boolean } & PayrollPayoutLimit)
);

const emptyStaffDraft = (): StaffDraft => ({
  name: '',
  kind: 'employee',
  position: '',
  email: '',
  phone: '',
  active: true,
  hiredAt: '',
  notes: '',
  payBasis: 'daily',
  rate: ''
});

export const StaffPayrollView = ({
  clinicId,
  clinicName,
  user,
  role,
  isDemo,
  isCurrent,
  triggerToast
}: {
  clinicId: string | null;
  clinicName: string;
  user: ClinicSessionUser | null;
  role: ClinicRole | null;
  isDemo: boolean;
  isCurrent: () => boolean;
  triggerToast: (msg: string) => void;
}) => {
  // Payroll administration, including rates and frozen gross, is owner-only.
  // Members keep the staff roster and ordinary clinic work.
  const canManagePayroll = role === 'owner' && !isDemo;
  const canViewCompensation = role === 'owner' && !isDemo;
  const canEditRoster = isDemo || role !== null;
  const payrollActor = { uid: user?.uid ?? '', isCurrent };

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [profiles, setProfiles] = useState<Record<string, StaffPayProfile>>({});
  const [periods, setPeriods] = useState<PayrollPeriod[]>([]);
  const [entries, setEntries] = useState<PayrollEntry[]>([]);
  const [head, setHead] = useState<PayrollHead | null>(null);
  const [chain, setChain] = useState<ChainVerification | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState('');

  const [showStaffForm, setShowStaffForm] = useState(false);
  const [staffDraft, setStaffDraft] = useState<StaffDraft>(emptyStaffDraft());

  const [showPeriodForm, setShowPeriodForm] = useState(false);
  const [periodStart, setPeriodStart] = useState(isoDate(startOfWeek()));
  const [periodEnd, setPeriodEnd] = useState(isoDate(new Date(startOfWeek().getTime() + 6 * 86400000)));
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [coverageConflicts, setCoverageConflicts] = useState<Awaited<ReturnType<typeof loadPayrollCoverageConflicts>> | null>(null);
  const [limitSnapshot, setLimitSnapshot] = useState<{
    clinicId: string;
    periodId: string;
    limits: Record<string, PayrollPayoutLimit>;
  } | null>(null);
  const [compensationSnapshot, setCompensationSnapshot] = useState<{
    clinicId: string;
    periodId: string;
    compensations: Record<string, PayrollCompensation>;
  } | null>(null);

  const [ledgerStaffId, setLedgerStaffId] = useState('');
  const [ledgerType, setLedgerType] = useState<Exclude<PayrollEntryType, 'payout-reversal' | 'advance-reconciliation'>>('advance');
  const [ledgerDirection, setLedgerDirection] = useState<'in' | 'out'>('out');
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerNote, setLedgerNote] = useState('');
  const [review, setReview] = useState<PayrollReview | null>(null);
  const [reconciledAmount, setReconciledAmount] = useState('0');
  const [deductionAmount, setDeductionAmount] = useState('0');
  const [reviewError, setReviewError] = useState('');
  const [retryReview, setRetryReview] = useState(false);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const reviewCancel = useRef<HTMLButtonElement>(null);
  const reviewOrigin = useRef<HTMLElement | null>(null);
  const reviewBusy = useRef(false);
  const pendingManualEntry = useRef<{ details: string; operationId: string } | null>(null);
  const payrollHeading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const dialog = reviewDialog.current;
    if (review && dialog && !dialog.open) {
      dialog.showModal();
      reviewCancel.current?.focus();
    }
  }, [review]);

  const closeReview = () => {
    reviewDialog.current?.close();
    setReview(null);
    setRetryReview(false);
    const origin = reviewOrigin.current;
    if (origin?.isConnected && !origin.matches(':disabled')) origin.focus();
    else payrollHeading.current?.focus();
  };

  useEffect(() => {
    let active = true;

    const load = async () => {
      setIsLoading(true);
      setError('');

      if (isDemo) {
        if (active) {
          setStaff(DEMO_STAFF);
          setIsLoading(false);
        }
        return;
      }

      if (!clinicId) {
        if (active) setIsLoading(false);
        return;
      }

      try {
        const members = await listStaff(clinicId);
        if (active) setStaff(members);

        if (canManagePayroll) {
          const [loadedProfiles, loadedPeriods, loadedEntries, loadedHead] = await Promise.all([
            canViewCompensation ? listPayProfiles(clinicId) : Promise.resolve({} as Record<string, StaffPayProfile>),
            listPayrollPeriods(clinicId),
            listPayrollEntries(clinicId),
            getPayrollHead(clinicId)
          ]);
          if (!active) return;
          setProfiles(loadedProfiles);
          setPeriods(loadedPeriods);
          setEntries(loadedEntries);
          setHead(loadedHead);
          setChain(await verifyPayrollChain(loadedEntries, loadedHead));
          setSelectedPeriodId(previous => previous || loadedPeriods.find(period => period.status === 'open')?.id || loadedPeriods[0]?.id || '');
        }
      } catch (loadError) {
        console.error('[Staff & payroll] Failed to load:', loadError);
        if (active) setError('Could not load staff records. Check that the latest security rules are published.');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    load();
    return () => { active = false; };
  }, [clinicId, isDemo, canManagePayroll, canViewCompensation]);

  const activeStaff = useMemo(() => staff.filter(member => member.active), [staff]);
  const selectedPeriod = periods.find(period => period.id === selectedPeriodId) ?? null;
  const selectedPeriodIsOpen = selectedPeriod?.status === 'open';
  const limits = limitSnapshot?.clinicId === clinicId && limitSnapshot.periodId === selectedPeriodId
    ? limitSnapshot.limits
    : null;
  const compensations = canViewCompensation && compensationSnapshot?.clinicId === clinicId
    && compensationSnapshot.periodId === selectedPeriodId ? compensationSnapshot.compensations : null;
  const hasUnpaidLimit = limits !== null && Object.values(limits).some(limit =>
    !limit.voided && (limit.paidMinor < limit.approvedMinor || pendingPayrollDeduction(limit) > 0));
  const currentReviewLimit = review ? limits?.[review.member.id] : undefined;
  const staleReview = review && (!canManagePayroll
    || (!selectedPeriodIsOpen && !(review.kind === 'payout' && review.closedPeriodCorrection))
    || selectedPeriod?.id !== review.period.id
    || !staff.some(member => member.id === review.member.id && member.active)
    || !limits || (review.kind === 'limit' ? !!currentReviewLimit
      : currentReviewLimit?.approvedMinor !== review.approvedMinor || currentReviewLimit?.paidMinor !== review.paidMinor
        || pendingPayrollDeduction(currentReviewLimit) !== pendingPayrollDeduction(review) || currentReviewLimit.voided));
  let deductionMinor: number | null = 0;
  if (review?.kind === 'limit' && review.outstandingMinor > 0) {
    try { deductionMinor = parsePhpMinor(deductionAmount); }
    catch { deductionMinor = null; }
  }
  const reviewRemaining = review ? review.approvedMinor - review.paidMinor - (deductionMinor ?? 0) : 0;
  let reconciledMinor: number | null = 0;
  if (review?.kind === 'limit' && review.availableMinor > 0) {
    try { reconciledMinor = parsePhpMinor(reconciledAmount); }
    catch { reconciledMinor = null; }
  }
  const invalidReconciliation = review?.kind === 'limit'
    && (deductionMinor === null || deductionMinor > review.outstandingMinor
      || reconciledMinor === null || reconciledMinor > Math.min(review.availableMinor, reviewRemaining));

  useEffect(() => {
    if (!clinicId || !selectedPeriodId || !canManagePayroll) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const onError = (loadError: Error) => {
      console.error('[Staff & payroll] Failed to load payout limits:', loadError);
      if (active) {
        setLimitSnapshot(null);
        setError(previous => previous || 'Could not load confirmed payout limits.');
      }
    };
    void watchPayrollPayoutLimits(clinicId, selectedPeriodId, confirmed => {
      if (active) setLimitSnapshot(confirmed ? { clinicId, periodId: selectedPeriodId, limits: confirmed } : null);
    }, onError).then(stop => {
      if (active) unsubscribe = stop;
      else stop();
    }, onError);
    return () => { active = false; unsubscribe?.(); };
  }, [clinicId, selectedPeriodId, canManagePayroll]);

  useEffect(() => {
    if (!clinicId || !selectedPeriodId || !canViewCompensation) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const onError = (loadError: Error) => {
      console.error('[Staff & payroll] Failed to load compensation snapshots:', loadError);
      if (active) {
        setCompensationSnapshot(null);
        setError(previous => previous || 'Could not load owner-only compensation snapshots.');
      }
    };
    void watchPayrollCompensations(clinicId, selectedPeriodId, confirmed => {
      if (active) setCompensationSnapshot(confirmed ? { clinicId, periodId: selectedPeriodId, compensations: confirmed } : null);
    }, onError).then(stop => {
      if (active) unsubscribe = stop;
      else stop();
    }, onError);
    return () => { active = false; unsubscribe?.(); };
  }, [clinicId, selectedPeriodId, canViewCompensation]);

  const recentEntries = useMemo(
    () => [...entries].sort((a, b) => b.seq - a.seq).slice(0, 25),
    [entries]
  );

  const openStaffForm = (member?: StaffMember) => {
    const profile = member ? profiles[member.id] : undefined;
    setStaffDraft(
      member
        ? {
            id: member.id,
            revision: member.revision ?? 0,
            payRevision: profile?.revision,
            name: member.name,
            kind: member.kind,
            position: member.position,
            email: member.email ?? '',
            phone: member.phone ?? '',
            active: member.active,
            hiredAt: member.hiredAt ?? '',
            notes: member.notes ?? '',
            payBasis: profile?.payBasis ?? 'daily',
            rate: profile ? String(profile.rate) : ''
          }
        : emptyStaffDraft()
    );
    setShowStaffForm(true);
  };

  const handleSaveStaff = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isCurrent()) return;
    if (!staffDraft.name.trim()) {
      setError('Enter the staff member’s name.');
      return;
    }

    setIsWorking(true);
    setError('');

    try {
      if (isDemo) {
        const localMember: StaffMember = {
          id: staffDraft.id ?? `demo-staff-${crypto.randomUUID()}`,
          name: staffDraft.name.trim(),
          kind: staffDraft.kind,
          position: staffDraft.position.trim(),
          email: staffDraft.email.trim(),
          phone: staffDraft.phone.trim(),
          active: staffDraft.active,
          hiredAt: staffDraft.hiredAt,
          notes: staffDraft.notes.trim()
        };
        setStaff(previous =>
          staffDraft.id ? previous.map(member => (member.id === staffDraft.id ? localMember : member)) : [...previous, localMember]
        );
      } else if (clinicId) {
        const rate = Number(staffDraft.rate);
        const previous = staffDraft.id ? profiles[staffDraft.id] : undefined;
        const payProfile = canViewCompensation && staffDraft.rate.trim()
          && (previous?.rate !== rate || previous?.payBasis !== staffDraft.payBasis)
          ? { payBasis: staffDraft.payBasis, rate, revision: staffDraft.payRevision }
          : undefined;
        const saved = await saveStaffMember(clinicId, {
          id: staffDraft.id,
          revision: staffDraft.revision,
          name: staffDraft.name,
          kind: staffDraft.kind,
          position: staffDraft.position,
          email: staffDraft.email,
          phone: staffDraft.phone,
          active: staffDraft.active,
          hiredAt: staffDraft.hiredAt,
          notes: staffDraft.notes
        }, payProfile, payrollActor);
        if (!isCurrent()) return;

        setStaff(previous =>
          staffDraft.id ? previous.map(member => (member.id === saved.id ? saved : member)) : [...previous, saved]
        );

        if (payProfile) setProfiles(current => ({
          ...current, [saved.id]: { ...payProfile, revision: (payProfile.revision ?? 0) + 1 }
        }));
      }

      triggerToast(staffDraft.id ? 'Staff record updated.' : 'Staff member added.');
      setShowStaffForm(false);
      setStaffDraft(emptyStaffDraft());
    } catch (saveError) {
      console.error('[Staff & payroll] Failed to save staff:', saveError);
      setError(saveError instanceof Error ? saveError.message : 'Could not save the staff record.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleCreatePeriod = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!clinicId || !isCurrent()) return;

    setIsWorking(true);
    setError('');
    try {
      const period = await createPayrollPeriod(clinicId, periodStart, periodEnd, payrollActor);
      if (!isCurrent()) return;
      setPeriods(previous => [period, ...previous]);
      setSelectedPeriodId(period.id);
      setShowPeriodForm(false);
      triggerToast('Payroll period created.');
    } catch (createError) {
      console.error('[Staff & payroll] Failed to create period:', createError);
      setError(createError instanceof Error ? createError.message : 'Could not create the payroll period.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleClosePeriod = async () => {
    if (!clinicId || !selectedPeriod || !limits || hasUnpaidLimit || !isCurrent()) return;
    if (!window.confirm(`Close payroll for ${selectedPeriod.startDate} to ${selectedPeriod.endDate}? No further salary payouts can be recorded for this period.`)) {
      return;
    }

    setIsWorking(true);
    try {
      await closePayrollPeriod(clinicId, selectedPeriod.id, selectedPeriod.revision ?? 0, payrollActor);
      if (!isCurrent()) return;
      setPeriods(previous =>
        previous.map(period => period.id === selectedPeriod.id
          ? { ...period, status: 'closed', revision: (period.revision ?? 0) + 1 } : period)
      );
      triggerToast('Payroll period closed.');
    } catch (closeError) {
      console.error('[Staff & payroll] Failed to close period:', closeError);
      setError(closeError instanceof Error ? closeError.message : 'Could not close the payroll period.');
    } finally {
      setIsWorking(false);
    }
  };

  const showLedger = async (nextEntries: PayrollEntry[], nextHead: PayrollHead | null) => {
    const nextChain = await verifyPayrollChain(nextEntries, nextHead);
    if (!isCurrent()) return;
    setEntries(nextEntries);
    setHead(nextHead);
    setChain(nextChain);
  };

  const refreshLedger = async () => {
    if (!clinicId || !isCurrent()) return;
    try {
      // Read the head after the entries so verification can detect an append
      // that landed during the refresh.
      const nextEntries = await listPayrollEntries(clinicId);
      const nextHead = await getPayrollHead(clinicId);
      await showLedger(nextEntries, nextHead);
    } catch (refreshError) {
      console.error('[Staff & payroll] Failed to refresh ledger:', refreshError);
    }
  };

  const showSavedEntry = async (entry: PayrollEntry) => {
    const nextHead = { seq: entry.seq, hash: entry.hash };
    await showLedger([...entries.filter(previous => previous.id !== entry.id), entry], nextHead);
    if (entry.seq !== (head?.seq ?? 0) + 1) await refreshLedger();
  };

  const handleAddLedgerEntry = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!clinicId || !user || !canManagePayroll || !isCurrent() || isWorking || reviewBusy.current) return;

    const member = staff.find(item => item.id === ledgerStaffId);
    if (!member) {
      setError('Choose a staff member.');
      return;
    }
    if (ledgerType === 'payout') {
      if (!selectedPeriodIsOpen || !selectedPeriod) {
        setError('Choose an open payroll period before recording a salary payout.');
        return;
      }
      let requestedMinor: number;
      try { requestedMinor = parsePhpMinor(String(Number(ledgerAmount))); }
      catch (amountError) {
        setError((amountError as Error).message);
        return;
      }
      openPayoutReview(member, selectedPeriod, requestedMinor, 'manual', ledgerNote);
      return;
    }

    const details = JSON.stringify([clinicId, user.uid, member.id, ledgerType, ledgerDirection, ledgerAmount, selectedPeriod?.id, ledgerNote]);
    if (pendingManualEntry.current && pendingManualEntry.current.details !== details) {
      setError('A ledger save is unconfirmed. Retry the original entry or check the ledger before opening a new entry.');
      return;
    }
    const pending = pendingManualEntry.current ?? { details, operationId: crypto.randomUUID() };
    pendingManualEntry.current = pending;
    reviewBusy.current = true;
    setIsWorking(true);
    setError('');
    try {
      const entry = await appendPayrollEntry({
        clinicId,
        actor: payrollActor,
        type: ledgerType,
        direction: ledgerType === 'adjustment' ? ledgerDirection : ledgerType === 'repayment' ? 'in' : 'out',
        staff: member,
        amount: Number(ledgerAmount),
        periodId: selectedPeriod?.id,
        note: ledgerNote,
        operationId: pending.operationId
      });

      pendingManualEntry.current = null;
      await showSavedEntry(entry);
      if (!isCurrent()) return;
      setLedgerAmount('');
      setLedgerNote('');
      triggerToast('Ledger entry recorded.');
    } catch (entryError) {
      if (!isCurrent()) return;
      console.error('[Staff & payroll] Failed to append ledger entry:', entryError);
      if (entryError instanceof PayrollPayoutLimitError) {
        pendingManualEntry.current = null;
        await refreshLedger();
      }
      setError(entryError instanceof Error ? entryError.message : 'Could not record the ledger entry.');
    } finally {
      reviewBusy.current = false;
      setIsWorking(false);
    }
  };

  const openLimitReview = async (member: StaffMember) => {
    if (!clinicId || !user || !canManagePayroll || !selectedPeriodIsOpen || !selectedPeriod || !limits
      || limits[member.id] || !isCurrent() || isWorking || reviewBusy.current) return;

    reviewOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reviewBusy.current = true;
    setError('');
    setIsWorking(true);
    try {
      const local = payrollBalanceForPeriod(profiles[member.id], selectedPeriod, entries, member.id);
      if (local.approvedMinor === null) {
        setError('Set a valid pay rate before confirming the payout limit.');
        return;
      }
      const preview = {
        approvedMinor: local.approvedMinor, paidMinor: local.paidMinor,
        unassignedMinor: local.unassignedMinor, advanceMinor: Math.round(local.advance * 100)
      };
      if (!isCurrent() || preview.approvedMinor - preview.paidMinor <= 0) return;
      const { appliedMinor, reservedAdvanceMinor } = preview.unassignedMinor > 0 || preview.advanceMinor > 0
        ? await loadPayrollReservations(clinicId, member.id, payrollActor)
        : { appliedMinor: 0, reservedAdvanceMinor: 0 };
      if (!isCurrent()) return;
      setReconciledAmount('0');
      setDeductionAmount('0');
      setReviewError('');
      setReview({ kind: 'limit', operationId: crypto.randomUUID(), member, period: selectedPeriod,
        approvedMinor: preview.approvedMinor, paidMinor: preview.paidMinor,
        outstandingMinor: Math.max(0, preview.advanceMinor - reservedAdvanceMinor),
        availableMinor: Math.max(preview.unassignedMinor - appliedMinor, 0) });
    } catch (confirmationError) {
      if (!isCurrent()) return;
      console.error('[Staff & payroll] Failed to prepare payout limit:', confirmationError);
      await refreshLedger();
      if (isCurrent()) setError('Could not prepare the payout limit. Reopen Staff & Payroll and review the current amounts.');
    } finally {
      reviewBusy.current = false;
      setIsWorking(false);
    }
  };

  const openPayoutReview = (member: StaffMember, period: PayrollPeriod, requestedMinor: number,
    source: 'calculated' | 'manual', note: string, closedPeriodCorrection = false) => {
    if (!clinicId || !user || !canManagePayroll || !isCurrent() || isWorking || reviewBusy.current) return;
    setError('');
    if (!limits) {
      setError('Waiting for confirmed payout limits. Reopen Staff & Payroll if they do not load.');
      return;
    }
    const limit = limits?.[member.id];
    if (!limit || limit.voided) {
      setError('Confirm the payout limit for this staff member first.');
      return;
    }
    const correction = closedPeriodCorrection
      ? closedPeriodCorrectionState(period, limit, entries, member.id)
      : null;
    if (correction) {
      if (!note.trim()) {
        setError('Enter a reason for the closed-period correction.');
        return;
      }
      if ((correction.availableMinor <= 0 && correction.pendingDeductionMinor <= 0)
        || requestedMinor > correction.availableMinor) {
        setError('No reversed payout is awaiting correction in this closed period.');
        return;
      }
    }
    const remainingMinor = limit.approvedMinor - limit.paidMinor;
    if (requestedMinor < 0 || (requestedMinor === 0 && !pendingPayrollDeduction(limit)) || requestedMinor > remainingMinor) {
      setError(remainingMinor <= 0 ? 'No pay remains for this staff member in this period.'
        : requestedMinor <= 0 ? 'Enter an amount greater than zero.'
          : `Only ${currency(remainingMinor / 100)} remains payable for this staff member in this period.`);
      return;
    }
    reviewOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReviewError('');
    setReview({ kind: 'payout', operationId: crypto.randomUUID(), member, period, ...limit, requestedMinor, source, note,
      ...(closedPeriodCorrection ? { closedPeriodCorrection: true } : {}) });
  };

  const confirmReview = async () => {
    if (!review || !clinicId || !user || !isCurrent() || (!retryReview && (staleReview || reviewError)) || invalidReconciliation
      || reviewBusy.current || isWorking) return;
    reviewBusy.current = true;
    setIsWorking(true);
    const { member, period, approvedMinor, paidMinor } = review;
    try {
      if (review.kind === 'limit') {
        const unassignedPaidMinor = reconciledMinor ?? 0;
        await confirmPayrollPayoutLimit(clinicId, period.id, member.id, {
          approvedMinor: approvedMinor - (deductionMinor ?? 0), paidMinor: paidMinor + unassignedPaidMinor,
          unassignedPaidMinor, availableMinor: review.availableMinor, advanceDeductionMinor: deductionMinor ?? 0
        }, payrollActor, review.operationId);
        if (isCurrent()) triggerToast(`Payout limit confirmed for ${member.name}.`);
      } else {
        const entry = await appendPayrollEntry({
          clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff: member,
          amount: review.requestedMinor / 100, periodId: period.id, note: review.note,
          operationId: review.operationId,
          reviewedLimit: { approvedMinor, paidMinor, advanceDeductionMinor: review.advanceDeductionMinor, deductionPosted: review.deductionPosted }
        });
        await showSavedEntry(entry);
        if (!isCurrent()) return;
        if (review.source === 'manual') {
          setLedgerAmount('');
          setLedgerNote('');
          triggerToast('Ledger entry recorded.');
        } else {
          triggerToast(`Payout recorded for ${member.name}.`);
        }
      }
      if (isCurrent()) closeReview();
    } catch (saveError) {
      if (!isCurrent()) return;
      console.error('[Staff & payroll] Review was not confirmed:', saveError);
      await refreshLedger();
      if (!isCurrent()) return;
      const uncertain = !(saveError instanceof PayrollPayoutLimitError);
      setRetryReview(uncertain);
      setReviewError(uncertain ? 'The result is unconfirmed. Retry this same review or check the ledger before submitting any new payout.'
        : saveError.message);
    } finally {
      reviewBusy.current = false;
      setIsWorking(false);
    }
  };

  const recordPayrollCorrection = async (command: PayrollCommand) => {
    if (!clinicId || !canManagePayroll || !isCurrent() || isWorking || reviewBusy.current) return;
    reviewBusy.current = true;
    setIsWorking(true);
    setError('');
    try {
      await sendPayroll(clinicId, payrollActor, command);
      await refreshLedger();
      if (isCurrent()) {
        setCoverageConflicts(null);
        triggerToast('Payroll correction recorded.');
      }
    } catch (correctionError) {
      if (isCurrent()) setError(correctionError instanceof Error ? correctionError.message : 'Could not confirm the payroll correction.');
    } finally {
      reviewBusy.current = false;
      setIsWorking(false);
    }
  };

  const checkPayrollCoverage = async () => {
    if (!clinicId || !isCurrent() || isWorking) return;
    setIsWorking(true);
    setError('');
    setCoverageConflicts(null);
    try {
      const conflicts = await loadPayrollCoverageConflicts(clinicId, payrollActor);
      if (isCurrent()) setCoverageConflicts(conflicts);
    } catch {
      if (isCurrent()) setError('Could not check payroll coverage. Reconnect and try again.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleVerifyChain = async () => {
    setChain(await verifyPayrollChain(entries, head));
    triggerToast('Ledger integrity check complete.');
  };

  if (isLoading) {
    return (
      <div className="py-20 flex items-center justify-center gap-3 text-content-hint">
        <Loader2 className="w-5 h-5 animate-spin text-brand-text" /> Loading staff records…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 ref={payrollHeading} tabIndex={-1} className="text-2xl font-bold text-content-heading">
            {canManagePayroll || isDemo ? 'Staff & Payroll' : 'Staff'}
          </h2>
          <p className="text-content-hint font-medium">
            {clinicName || 'Clinic'} {canManagePayroll
              ? 'roster, pay rates, advances, and an append-only payroll ledger.'
              : isDemo ? 'roster. Payroll history needs a real clinic.'
                : 'clinic roster. Payroll administration is owner-only.'}
          </p>
        </div>
        {canEditRoster && (
          <button
            type="button"
            onClick={() => openStaffForm()}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            <PlusCircle className="w-4 h-4" /> Add staff
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-danger-stroke bg-danger-wash px-4 py-3 text-sm text-danger-text-deep">
          {error}
        </div>
      )}

      {review && <dialog
        ref={reviewDialog}
        aria-labelledby="payroll-review-title"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-2xl border border-outline-soft bg-panel p-5 text-content-copy shadow-xl backdrop:bg-black/50"
        onCancel={event => {
          event.preventDefault();
          if (!reviewBusy.current) closeReview();
        }}
      >
        <div className="space-y-4">
          <h3 id="payroll-review-title" className="text-lg font-bold text-content-heading">
            {review.kind === 'limit' ? 'Review payout limit'
              : review.closedPeriodCorrection ? 'Correct closed-period payout' : 'Review salary payout'}
          </h3>
          <p className="break-words"><strong>{review.member.name}</strong>{review.member.position && ` · ${review.member.position}`}</p>
          <p className="text-sm">Payroll period: <strong>{review.period.startDate} to {review.period.endDate}</strong></p>
          <p className="vc-note">{review.kind === 'limit'
            ? 'Approval reserves any advance deduction. The first confirmed payout applies it to the ledger.'
            : review.closedPeriodCorrection
              ? 'This settles only the amount reopened by a reversed payout. The period stays closed and valid installments are unchanged.'
              : 'Confirming records this payout in the payroll ledger. It does not send money.'}</p>
          {review.kind === 'limit' && review.outstandingMinor > 0 && <label className="block">
            <span className="vc-label">Advance deduction (PHP)</span>
            <input type="text" inputMode="decimal" className="vc-input" value={deductionAmount}
              disabled={isWorking || retryReview} onChange={event => setDeductionAmount(event.target.value)} />
            <span className="vc-note">{currency(review.outstandingMinor / 100)} available after other approved reservations.</span>
          </label>}
          {review.kind === 'limit' && review.availableMinor > 0 && <div className="space-y-1">
            <label htmlFor="payroll-reconcile-amount" className="vc-label">Older payouts assigned to this period (PHP)</label>
            <input id="payroll-reconcile-amount" type="text" inputMode="decimal" className="vc-input" value={reconciledAmount}
              disabled={isWorking || retryReview} aria-invalid={!!invalidReconciliation} aria-describedby="payroll-reconcile-hint"
              onChange={event => setReconciledAmount(event.target.value)} />
            <span id="payroll-reconcile-hint" className="vc-note">
              {invalidReconciliation
                ? `Enter a non-negative amount up to ${currency(Math.min(review.availableMinor, reviewRemaining) / 100)} with at most two decimal places.`
                : `${currency(review.availableMinor / 100)} in older payouts is unassigned. Enter 0 if none belongs to this period.`}
            </span>
          </div>}
          <dl className="space-y-1 rounded-xl bg-panel-subtle p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt>{review.kind === 'limit' ? 'Proposed cash limit' : 'Approved cash limit'}</dt>
              <dd>{invalidReconciliation ? '—' : currency((review.approvedMinor - (deductionMinor ?? 0)) / 100)}</dd>
            </div>
            {review.kind === 'payout' && pendingPayrollDeduction(review) > 0 && <div className="flex justify-between">
              <dt>Advance deduction posted with this payout</dt><dd>{currency(pendingPayrollDeduction(review) / 100)}</dd>
            </div>}
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt>Already paid</dt><dd>{invalidReconciliation ? '—' : currency((review.paidMinor + (reconciledMinor ?? 0)) / 100)}</dd>
            </div>
            {review.kind === 'payout' && <>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>Remaining before payout</dt><dd>{currency(reviewRemaining / 100)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>Requested payout</dt><dd>{currency(review.requestedMinor / 100)}</dd>
              </div>
            </>}
            <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
              <dt>{review.kind === 'payout' ? 'Remaining after payout' : 'Remaining after approval'}</dt>
              <dd>{invalidReconciliation ? '—' : currency((reviewRemaining - (review.kind === 'payout' ? review.requestedMinor : reconciledMinor ?? 0)) / 100)}</dd>
            </div>
          </dl>
          {!isWorking && (reviewError || staleReview) && <p role="alert" className="text-sm text-danger-text">
            {reviewError || 'Payroll amounts or access changed. Cancel and review the latest figures before confirming. Reopen Staff & Payroll to refresh if needed.'}
          </p>}
          {isWorking && <p role="status" className="vc-note">Saving payroll review…</p>}
          <div className="flex flex-wrap gap-2">
            <button ref={reviewCancel} type="button" className="vc-btn" disabled={isWorking} onClick={closeReview}>Cancel</button>
            <button type="button" className="vc-btn vc-btn-primary"
              disabled={isWorking || !!invalidReconciliation || (!retryReview && (!!staleReview || !!reviewError))} onClick={confirmReview}>
              {retryReview ? 'Retry same review' : review.kind === 'limit' ? 'Approve payout limit' : 'Confirm payout'}
            </button>
          </div>
        </div>
      </dialog>}

      {isDemo && (
        <div className="rounded-xl border border-warning-stroke bg-warning-wash px-4 py-3 text-sm text-warning-text-deep">
          Demo workspace: the roster is editable in memory, but payroll history needs a real clinic.
        </div>
      )}

      {showStaffForm && canEditRoster && (
        <form onSubmit={handleSaveStaff} className="bg-panel p-6 rounded-2xl border border-outline-soft shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-content-heading flex items-center gap-2">
              <Briefcase className="w-5 h-5 text-brand-text" />
              {staffDraft.id ? 'Edit staff member' : 'New staff member'}
            </h3>
            <button type="button" onClick={() => setShowStaffForm(false)} className="text-xs font-bold text-content-faint hover:text-content-copy">
              Cancel
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-bold text-content-secondary">
              Full name
              <input
                autoFocus
                required
                maxLength={100}
                value={staffDraft.name}
                onChange={event => setStaffDraft({ ...staffDraft, name: event.target.value })}
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
              />
            </label>
            <label className="text-xs font-bold text-content-secondary">
              Type
              <select
                value={staffDraft.kind}
                onChange={event => setStaffDraft({ ...staffDraft, kind: event.target.value as StaffKind })}
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none"
              >
                <option value="veterinarian">Veterinarian</option>
                <option value="employee">Employee</option>
              </select>
            </label>
            <label className="text-xs font-bold text-content-secondary">
              Position
              <input
                value={staffDraft.position}
                onChange={event => setStaffDraft({ ...staffDraft, position: event.target.value })}
                placeholder="e.g. Veterinary Assistant"
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
              />
            </label>
            <label className="text-xs font-bold text-content-secondary">
              Email
              <input
                type="email"
                value={staffDraft.email}
                onChange={event => setStaffDraft({ ...staffDraft, email: event.target.value })}
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
              />
            </label>
            <label className="text-xs font-bold text-content-secondary">
              Phone
              <input
                value={staffDraft.phone}
                onChange={event => setStaffDraft({ ...staffDraft, phone: event.target.value })}
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
              />
            </label>
            <label className="text-xs font-bold text-content-secondary">
              Hired on
              <input
                type="date"
                value={staffDraft.hiredAt}
                onChange={event => setStaffDraft({ ...staffDraft, hiredAt: event.target.value })}
                className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
              />
            </label>

            {canViewCompensation && (
              <>
                <label className="text-xs font-bold text-content-secondary">
                  Pay basis
                  <select
                    value={staffDraft.payBasis}
                    onChange={event => setStaffDraft({ ...staffDraft, payBasis: event.target.value as StaffPayProfile['payBasis'] })}
                    className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none"
                  >
                    <option value="daily">Daily</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-content-secondary">
                  Rate (PHP)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={staffDraft.rate}
                    onChange={event => setStaffDraft({ ...staffDraft, rate: event.target.value })}
                    className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </label>
              </>
            )}
          </div>

          <label className="text-xs font-bold text-content-secondary block">
            Notes
            <textarea
              rows={2}
              value={staffDraft.notes}
              onChange={event => setStaffDraft({ ...staffDraft, notes: event.target.value })}
              className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm font-medium text-content-title outline-none focus:ring-2 focus:ring-teal-500"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-xs font-bold text-content-secondary">
            <input
              type="checkbox"
              checked={staffDraft.active}
              onChange={event => setStaffDraft({ ...staffDraft, active: event.target.checked })}
              className="h-4 w-4 rounded border-outline text-brand-text"
            />
            Active
          </label>

          <button
            type="submit"
            disabled={isWorking}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            {isWorking && <Loader2 className="w-4 h-4 animate-spin" />}
            {staffDraft.id ? 'Save changes' : 'Add to roster'}
          </button>
        </form>
      )}

      <div className="bg-panel rounded-2xl border border-outline-soft shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-hairline flex items-center justify-between">
          <h3 className="text-lg font-bold text-content-heading">Clinic roster</h3>
          <span className="text-xs font-bold text-content-faint">{activeStaff.length} active / {staff.length} total</span>
        </div>

        {staff.length ? (
          <div className="overflow-x-auto">
            <table role="table" className="block w-full text-sm md:table">
              <thead className="hidden bg-panel-subtle text-[10px] uppercase tracking-wider text-content-faint md:table-header-group">
                <tr>
                  <th className="px-6 py-3 text-left">Name</th>
                  <th className="px-6 py-3 text-left">Type</th>
                  <th className="px-6 py-3 text-left">Position</th>
                  <th className="px-6 py-3 text-left">Contact</th>
                  {canViewCompensation && <th className="px-6 py-3 text-left">Pay</th>}
                  <th className="px-6 py-3 text-left">Status</th>
                  {canEditRoster && <th className="px-6 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody role="rowgroup" className="block divide-y divide-hairline md:table-row-group">
                {staff.map(member => {
                  const profile = profiles[member.id];
                  return (
                    <tr role="row" key={member.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 md:table-row md:p-0">
                      <td role="cell" className="col-start-1 row-start-1 break-words font-bold text-content-heading md:px-6 md:py-3">{member.name}</td>
                      <td role="cell" className="col-start-1 text-content-secondary capitalize md:px-6 md:py-3">{member.kind}</td>
                      <td role="cell" className="col-span-2 break-words text-content-secondary md:px-6 md:py-3">{member.position || '-'}</td>
                      <td role="cell" className="col-span-2 break-words text-content-hint text-xs md:px-6 md:py-3">
                        {member.email && <div>{member.email}</div>}
                        {member.phone && <div>{member.phone}</div>}
                        {!member.email && !member.phone && '-'}
                      </td>
                      {canViewCompensation && (
                        <td role="cell" className="col-span-2 text-content-secondary md:px-6 md:py-3">
                          {profile ? `${currency(profile.rate)} / ${profile.payBasis === 'monthly' ? 'month' : 'day'}` : '-'}
                        </td>
                      )}
                      <td role="cell" className="col-start-2 row-start-2 text-right md:px-6 md:py-3 md:text-left">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${member.active ? 'bg-success-wash text-success-text' : 'bg-panel-raised text-content-hint'}`}>
                          {member.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      {canEditRoster && (
                        <td role="cell" className="col-start-2 row-start-1 text-right md:px-6 md:py-3">
                          <button
                            type="button"
                            aria-label={`Edit ${member.name}`}
                            onClick={() => openStaffForm(member)}
                            className="min-h-10 rounded-lg border border-outline-soft px-3 text-xs font-bold text-brand-text-strong hover:bg-panel-subtle focus-visible:outline-2 focus-visible:outline-brand-text md:border-0"
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-6 py-8 text-sm text-content-hint">No staff yet. Add your veterinarians and employees to start tracking payroll.</p>
        )}
      </div>

      {canManagePayroll ? (
        <div className="space-y-6">
          <div className="bg-panel rounded-2xl border border-outline-soft shadow-sm">
            <div className="px-6 py-4 border-b border-hairline flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarRange className="w-5 h-5 text-brand-text" />
                <h3 className="text-lg font-bold text-content-heading">Payroll periods</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <label htmlFor="payroll-period" className="sr-only">Payroll period</label>
                  <select
                    id="payroll-period"
                    value={selectedPeriodId}
                    disabled={isWorking}
                    onChange={event => setSelectedPeriodId(event.target.value)}
                    className="appearance-none rounded-xl border border-field-outline bg-field-panel px-3 py-2 pr-8 text-xs font-bold text-content-copy outline-none"
                  >
                    <option value="">Select a period</option>
                    {periods.map(period => (
                      <option key={period.id} value={period.id}>
                        {period.startDate} → {period.endDate} ({period.status})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-2.5 w-4 h-4 text-content-faint" />
                </div>
                <button
                  type="button"
                  onClick={() => setShowPeriodForm(value => !value)}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  <PlusCircle className="w-3.5 h-3.5" /> New period
                </button>
                <button type="button" className="vc-btn vc-btn-sm" disabled={isWorking}
                  onClick={checkPayrollCoverage}>Check overlapping approvals</button>
                {selectedPeriod && selectedPeriod.status === 'open' && (
                  <button
                    type="button"
                    onClick={handleClosePeriod}
                    disabled={isWorking || limits === null || hasUnpaidLimit}
                    className="rounded-xl border border-outline-soft px-3 py-2 text-xs font-bold text-content-secondary hover:bg-panel-subtle disabled:opacity-50"
                  >
                    Close period
                  </button>
                )}
                {selectedPeriodIsOpen && hasUnpaidLimit && (
                  <span className="text-xs text-content-hint">Finish confirmed payouts before closing.</span>
                )}
              </div>
            </div>
            {coverageConflicts && <div role="status" className="space-y-2 px-6 py-3 text-sm">
              {coverageConflicts.length === 0 ? 'No overlapping approvals found in the records checked.' : <>
                <p className="font-bold">Overlapping approvals require review before further payment.</p>
                <ul>
                  {coverageConflicts.map(({ staffId, first, second }) => <li key={`${staffId}/${first.id}/${second.id}`}>
                    {staff.find(member => member.id === staffId)?.name ?? staffId}{' · '}
                    {[first, second].map(period => <button type="button" key={period.id} className="vc-btn vc-btn-sm"
                      disabled={isWorking || !periods.some(row => row.id === period.id)}
                      onClick={() => setSelectedPeriodId(period.id)}>
                      {period.startDate} to {period.endDate} ({period.id.slice(0, 6)})
                    </button>)}
                  </li>)}
                </ul>
              </>}
            </div>}

            {showPeriodForm && (
              <form onSubmit={handleCreatePeriod} className="px-6 py-4 border-b border-hairline flex flex-wrap items-end gap-3 bg-panel-subtle">
                <label className="text-xs font-bold text-content-secondary">
                  Start
                  <input
                    type="date"
                    required
                    value={periodStart}
                    onChange={event => setPeriodStart(event.target.value)}
                    className="mt-1 block rounded-xl border border-field-outline bg-field-panel px-3 py-2 text-sm text-content-title outline-none"
                  />
                </label>
                <label className="text-xs font-bold text-content-secondary">
                  End
                  <input
                    type="date"
                    required
                    value={periodEnd}
                    onChange={event => setPeriodEnd(event.target.value)}
                    className="mt-1 block rounded-xl border border-field-outline bg-field-panel px-3 py-2 text-sm text-content-title outline-none"
                  />
                </label>
                <button
                  type="submit"
                  disabled={isWorking}
                  className="rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  Create period
                </button>
              </form>
            )}

            {selectedPeriod ? (
              <div className="overflow-x-auto">
                <table role="table" className="block w-full text-sm lg:table">
                  <thead className="hidden bg-panel-subtle text-[10px] uppercase tracking-wider text-content-faint lg:table-header-group">
                    <tr>
                      <th className="px-6 py-3 text-left">Staff</th>
                      <th className="px-6 py-3 text-left">Basis</th>
                      <th className="px-6 py-3 text-right">Base pay</th>
                      <th className="px-6 py-3 text-right">Advances</th>
                      <th className="px-6 py-3 text-right">Paid</th>
                      <th className="px-6 py-3 text-right">{selectedPeriodIsOpen ? 'Remaining payable' : 'Remaining (period closed)'}</th>
                      <th className="px-6 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup" className="block divide-y divide-hairline lg:table-row-group">
                    {staff.filter(member => member.active || limits?.[member.id]
                      || compensations?.[member.id]
                      || entries.some(entry => entry.staffId === member.id && entry.periodId === selectedPeriod.id)).map(member => {
                      const profile = profiles[member.id];
                      const limit = limits?.[member.id];
                      const compensation = compensations?.[member.id];
                      const calculated = payrollBalanceForPeriod(profile, selectedPeriod, entries, member.id, 0, compensation);
                      const displayedPay = canViewCompensation
                        ? compensation ?? (selectedPeriodIsOpen ? profile : undefined)
                        : undefined;
                      const paid = (limit ? limit.paidMinor : calculated.paidMinor) / 100;
                      const remaining = limit ? (limit.approvedMinor - limit.paidMinor) / 100
                        : calculated.remaining;
                      const awaitingDeduction = limit && pendingPayrollDeduction(limit) > 0;
                      const closedCorrection = closedPeriodCorrectionState(selectedPeriod, limit, entries, member.id);
                      const canCorrectClosed = !selectedPeriodIsOpen
                        && (closedCorrection.availableMinor > 0 || closedCorrection.pendingDeductionMinor > 0);
                      const canReviewPayout = !!limit && (selectedPeriodIsOpen
                        ? (remaining ?? 0) > 0 || !!awaitingDeduction
                        : canCorrectClosed);
                      const needsHistoricalReview = canManagePayroll && entries.some(entry => entry.staffId === member.id && entry.type === 'advance')
                        && !entries.some(entry => entry.staffId === member.id && entry.type === 'advance-reconciliation')
                        && ((limit && limit.advanceDeductionMinor === undefined)
                          || entries.some(entry => entry.staffId === member.id && entry.type === 'payout' && entry.advanceDeductionMinor === undefined));
                      return (
                        <tr role="row" key={member.id} className="grid grid-cols-2 gap-2 px-4 py-3 lg:table-row lg:p-0">
                          <td role="cell" className="col-span-2 break-words font-bold text-content-heading lg:px-6 lg:py-3">{member.name}</td>
                          <td role="cell" className="col-span-2 text-content-hint text-xs lg:px-6 lg:py-3">
                            {displayedPay?.payBasis && displayedPay.rate !== undefined
                              ? `${displayedPay.payBasis === 'monthly' ? 'Monthly' : 'Daily'} · ${currency(displayedPay.rate)}`
                              : canViewCompensation ? (selectedPeriodIsOpen ? 'No rate set' : 'Not recorded') : 'Restricted'}
                          </td>
                          <td role="cell" className="text-content-copy lg:px-6 lg:py-3 lg:text-right"><span className="block text-xs lg:hidden">Base pay</span>{calculated.baseRecorded ? currency(calculated.base ?? 0) : canViewCompensation ? 'Not recorded' : 'Restricted'}</td>
                          <td role="cell" className="text-content-copy lg:px-6 lg:py-3 lg:text-right"><span className="block text-xs lg:hidden">Advances</span>{currency(calculated.advance)}</td>
                          <td role="cell" className="text-content-copy lg:px-6 lg:py-3 lg:text-right"><span className="block text-xs lg:hidden">Paid</span>{currency(paid)}</td>
                          <td role="cell" className="font-bold text-content-title lg:px-6 lg:py-3 lg:text-right">
                            <span className="block text-xs lg:hidden">Remaining {selectedPeriodIsOpen ? 'payable' : '(period closed)'}</span>
                            <span>{remaining === null ? (canViewCompensation ? 'Not recorded' : 'Restricted') : currency(remaining)}</span>
                          </td>
                          <td role="cell" className="col-span-2 lg:px-6 lg:py-3 lg:text-right">
                            <button
                              type="button"
                              onClick={() => {
                                if (!limit) {
                                  void openLimitReview(member);
                                  return;
                                }
                                if (canCorrectClosed) {
                                  const note = window.prompt('Reason for this closed-period correction? The period stays closed and the original reversal remains in the ledger.');
                                  if (!note?.trim()) return;
                                  openPayoutReview(member, selectedPeriod, closedCorrection.availableMinor, 'calculated',
                                    `Closed-period correction: ${note.trim()}`, true);
                                  return;
                                }
                                openPayoutReview(member, selectedPeriod, limit.approvedMinor - limit.paidMinor, 'calculated',
                                  `Payroll ${selectedPeriod.startDate} to ${selectedPeriod.endDate}`);
                              }}
                              disabled={isWorking || !limits || !!limit?.voided
                                || (limit ? !canReviewPayout : !selectedPeriodIsOpen)}
                              className="vc-btn vc-btn-sm"
                            >
                              {limit?.voided ? 'Approval voided' : canCorrectClosed ? 'Correct closed-period payout'
                                : limit ? 'Review payout' : 'Review payout limit'}
                            </button>
                            {limit?.voided && limit.voidReason && <p className="vc-note">{limit.voidReason}</p>}
                            {limit && !limit.voided && limit.paidMinor === (limit.unassignedPaidMinor ?? 0) && !limit.deductionPosted && <button
                              type="button" className="vc-btn vc-btn-sm" disabled={isWorking}
                              onClick={() => {
                                const note = window.prompt('Reason for voiding this approval? The original approval stays in history. Any older payouts assigned here become unassigned again.');
                                if (note?.trim()) void recordPayrollCorrection({ action: 'void', staffId: member.id, periodId: selectedPeriod.id, note: note.trim() });
                              }}>Void approval</button>}
                            {needsHistoricalReview && <button type="button" className="vc-btn vc-btn-sm" disabled={isWorking}
                              onClick={() => {
                                const amount = window.prompt('Verified advance deductions already withheld in historical payroll (PHP). Enter 0 only if none were withheld.');
                                if (amount === null) return;
                                try {
                                  const amountMinor = parsePhpMinor(amount);
                                  const note = window.prompt('Record the evidence and reason for the historical amount.');
                                  if (note?.trim()) void recordPayrollCorrection({ action: 'reconcile-advances', staffId: member.id, amountMinor, note: note.trim() });
                                } catch (amountError) { setError((amountError as Error).message); }
                              }}>Reconcile historical advances</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-6 py-8 text-sm text-content-hint">Create a payroll period to compute base pay and remaining pay.</p>
            )}
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <form onSubmit={handleAddLedgerEntry} className="bg-panel p-6 rounded-2xl border border-outline-soft shadow-sm space-y-3 h-fit">
              <h3 className="text-lg font-bold text-content-heading flex items-center gap-2">
                <Wallet className="w-5 h-5 text-brand-text" /> Cash in / out
              </h3>
              <p className="text-xs text-content-hint leading-relaxed">
                Record advances, repayments, payouts, or corrections. Confirm the staff member’s payout limit above before recording a salary payout. Posted entries cannot be edited.
              </p>

              <label className="text-xs font-bold text-content-secondary block">
                Staff
                <select
                  required
                  value={ledgerStaffId}
                  onChange={event => setLedgerStaffId(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm text-content-title outline-none"
                >
                  <option value="">Select staff</option>
                  {activeStaff.map(member => (
                    <option key={member.id} value={member.id}>{member.name}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-bold text-content-secondary block">
                  Entry type
                  <select
                    value={ledgerType}
                    onChange={event => setLedgerType(event.target.value as typeof ledgerType)}
                    className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm text-content-title outline-none"
                  >
                    <option value="advance">Cash advance</option>
                    <option value="repayment">Repayment</option>
                    <option value="payout">Salary payout</option>
                    <option value="adjustment">Adjustment</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-content-secondary block">
                  Amount (PHP)
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={ledgerAmount}
                    onChange={event => setLedgerAmount(event.target.value)}
                    className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm text-content-title outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </label>
              </div>

              {ledgerType === 'adjustment' && (
                <label className="text-xs font-bold text-content-secondary block">
                  Direction
                  <select
                    value={ledgerDirection}
                    onChange={event => setLedgerDirection(event.target.value as 'in' | 'out')}
                    className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm text-content-title outline-none"
                  >
                    <option value="out">Cash out</option>
                    <option value="in">Cash in</option>
                  </select>
                </label>
              )}

              <label className="text-xs font-bold text-content-secondary block">
                Note
                <input
                  value={ledgerNote}
                  onChange={event => setLedgerNote(event.target.value)}
                  placeholder="e.g. Advance for school fees"
                  className="mt-1 w-full rounded-xl border border-field-outline bg-field-subtle px-3 py-2.5 text-sm text-content-title outline-none focus:ring-2 focus:ring-teal-500"
                />
              </label>

              <button
                type="submit"
                disabled={isWorking || (ledgerType === 'payout' && !selectedPeriodIsOpen)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {isWorking && <Loader2 className="w-4 h-4 animate-spin" />}
                {ledgerType === 'payout' ? 'Review payout' : 'Record entry'}
              </button>
            </form>

            <div className="xl:col-span-2 bg-panel rounded-2xl border border-outline-soft shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-hairline flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-bold text-content-heading">Ledger history</h3>
                <button
                  type="button"
                  onClick={handleVerifyChain}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-outline-soft px-3 py-1.5 text-xs font-bold text-content-secondary hover:bg-panel-subtle"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Verify integrity
                </button>
              </div>

              {chain && (
                <div className={`mx-6 mt-4 rounded-xl px-3 py-2 text-xs font-bold inline-flex items-center gap-2 ${chain.ok ? 'bg-success-wash text-success-text' : 'bg-danger-wash text-danger-text'}`}>
                  {chain.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                  {chain.ok
                    ? `Chain verified · ${chain.count} entries`
                    : `Chain broken at entry #${chain.brokenAt}: ${chain.reason}`}
                </div>
              )}

              {recentEntries.length ? (
                <div className="overflow-x-auto mt-4">
                  <table className="w-full text-sm">
                    <thead className="bg-panel-subtle text-[10px] uppercase tracking-wider text-content-faint">
                      <tr>
                        <th className="px-6 py-3 text-left">#</th>
                        <th className="px-6 py-3 text-left">Staff</th>
                        <th className="px-6 py-3 text-left">Type</th>
                        <th className="px-6 py-3 text-right">Amount</th>
                        <th className="px-6 py-3 text-left">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {recentEntries.map(entry => (
                        <tr key={entry.id}>
                          <td className="px-6 py-3 text-xs font-mono text-content-faint">{entry.seq}</td>
                          <td className="px-6 py-3 font-bold text-content-heading">{entry.staffName}</td>
                          <td className="px-6 py-3 text-content-secondary capitalize">
                            {entry.type} <span className="text-[10px] uppercase text-content-faint">({entry.direction})</span>
                            {entry.closedPeriodCorrection && <span className="block text-[10px] text-content-faint">closed-period correction</span>}
                          </td>
                          <td className={`px-6 py-3 text-right font-bold ${entry.direction === 'out' ? 'text-danger-icon' : 'text-success-icon'}`}>
                            {entry.direction === 'out' ? '-' : '+'}{currency(entry.amount)}
                          </td>
                          <td className="px-6 py-3 text-xs text-content-hint">
                            {entry.note || '-'}
                            {!!entry.advanceDeductionMinor && <div>
                              {entry.advanceDeductionMinor > 0 ? 'Advance settled: ' : 'Advance restored: '}
                              {currency(Math.abs(entry.advanceDeductionMinor) / 100)}
                            </div>}
                            {entry.type === 'payout' && entry.periodId && !entries.some(row => row.reversesEntryId === entry.id) &&
                              <button type="button" className="vc-btn vc-btn-sm" disabled={isWorking} onClick={() => {
                                const note = window.prompt(`Reverse this payout only if the clinic recovered ${currency(entry.amount)} in cash (if any). Enter the reason.`);
                                if (note?.trim()) void recordPayrollCorrection({ action: 'reverse', entryId: entry.id, note: note.trim() });
                              }}>Reverse payout</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-6 py-8 text-sm text-content-hint">No ledger entries yet.</p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-outline-soft bg-panel px-6 py-5 text-sm text-content-hint flex items-center gap-2">
          <BadgeCheck className="w-4 h-4 text-content-faint" />
          {isDemo ? 'Payroll history needs a real clinic.' : 'Payroll administration is owner-only.'}
        </div>
      )}
    </div>
  );
};
