import type { BillingEntry } from '@/lib/billing';
import { readLegacyBalance, type PaymentMethod } from '@/lib/billing-values';
import type { PatientRecord } from '@/types';

export type CloseOriginal = Extract<BillingEntry, { kind: 'payment' | 'unitemized-settlement' | 'charge' }>;
export type CloseDayEntry = { entry: Exclude<CloseOriginal, { kind: 'charge' }>; reversed: boolean };
export type CloseCorrection = { entry: Extract<BillingEntry, { kind: 'reversal' }>; original: CloseOriginal };
export type CloseBalance = { id: string; ledgerMinor: unknown; legacyBalance: unknown };
export type CloseVisit = { id: string; patientId: string; patientName: string; occurredAtMs: number; linkedTreatment: boolean };
export type ClosePendingCharge = {
  id: string; patientId: string; patientName: string; occurredAtMs: number | null; amountMinor: number;
};
export type CloseClinicalVisit = {
  id: string; patientId: string; patientName: string; occurredAtMs: number; type: string; walkIn: boolean;
};
export type CloseRows = {
  entries: CloseDayEntry; corrections: CloseCorrection; balances: CloseBalance; visits: CloseVisit;
  pending: ClosePendingCharge; clinicalVisits: CloseClinicalVisit;
};
export type CloseKind = keyof CloseRows;
type PatientBalanceRecord = Pick<PatientRecord, 'id' | 'billing' | 'legacyBillingBalance' | 'balance'>;

export function balanceCategory(ledgerMinor: unknown, legacyBalance: unknown) {
  if (typeof ledgerMinor === 'number' && Number.isSafeInteger(ledgerMinor) && ledgerMinor >= 0) {
    return { kind: 'verified', minor: ledgerMinor } as const;
  }
  const legacy = readLegacyBalance(legacyBalance);
  return legacy.kind === 'valid'
    ? { kind: 'unverified', minor: legacy.minor } as const
    : { kind: 'unknown' } as const;
}

export function patientBalanceRow(patient: PatientBalanceRecord): CloseBalance {
  return { id: patient.id, ledgerMinor: patient.billing?.balanceMinor,
    legacyBalance: patient.legacyBillingBalance === undefined ? patient.balance : patient.legacyBillingBalance };
}

export function patientBalanceDisplay(patient: PatientBalanceRecord) {
  const row = patientBalanceRow(patient);
  const balance = balanceCategory(row.ledgerMinor, row.legacyBalance);
  const label = balance.kind === 'verified' ? 'Current ledger debt'
    : balance.kind === 'unverified' ? 'Unverified opening balance' : 'Balance unknown';
  const note = balance.kind === 'unverified'
    ? 'Not a confirmed debt. Verify it against a clinic record before collecting.' : '';
  const amount = balance.kind === 'unknown' ? null : formatCloseMinor(BigInt(balance.minor));
  return { balance, label, amount, note, text: amount === null ? label : `${label}: ${amount}` };
}

const zero = BigInt(0);
const centavosPerPeso = BigInt(100);

export function summarizeCollections(rows: readonly CloseDayEntry[]): Record<PaymentMethod, bigint> {
  const totals = { cash: zero, 'e-wallet': zero, 'bank-transfer': zero, card: zero, other: zero };
  for (const { entry, reversed } of rows) {
    if (entry.kind === 'payment' && !reversed) totals[entry.method] += BigInt(entry.amountMinor);
  }
  return totals;
}

export function summarizeBalances(rows: readonly CloseBalance[]) {
  const totals = { ledgerMinor: zero, unverifiedMinor: zero, unverifiedCount: 0, unknownCount: 0 };
  for (const { ledgerMinor, legacyBalance } of rows) {
    const balance = balanceCategory(ledgerMinor, legacyBalance);
    if (balance.kind === 'verified') totals.ledgerMinor += BigInt(balance.minor);
    else if (balance.kind === 'unverified') {
      totals.unverifiedMinor += BigInt(balance.minor);
      totals.unverifiedCount++;
    } else totals.unknownCount++;
  }
  return totals;
}

export const formatCloseMinor = (minor: bigint) =>
  `PHP ${(minor / centavosPerPeso).toLocaleString('en-PH')}.${String(minor % centavosPerPeso).padStart(2, '0')}`;
