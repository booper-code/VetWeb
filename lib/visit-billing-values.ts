import type { TreatmentLine, VisitChargeSnapshot } from '@/types';
import { calculateBillingTransition, readLegacyBalance, type BillingState } from '@/lib/billing-values';

export function quoteVisitBilling(treatments: TreatmentLine[]): VisitChargeSnapshot | null {
  const lines: VisitChargeSnapshot['lines'] = [];
  let amountMinor = 0;
  for (const { noCharge, itemCode, itemName, category, quantity, unitPrice } of treatments) {
    if (noCharge) continue;
    const price = readLegacyBalance(unitPrice);
    if (price.kind !== 'valid') throw new Error(`Check the price for ${itemName}, or mark the line No charge.`);
    if (price.minor === 0) continue;
    amountMinor += price.minor * quantity;
    if (!Number.isSafeInteger(amountMinor)) throw new Error('The total visit charge is too large.');
    lines.push({ itemCode, itemName, category, quantity, unitPriceMinor: price.minor });
  }
  return amountMinor > 0 ? { amountMinor, lines } : null;
}

export function canPostVisitCharge(billing: BillingState | null | undefined, legacy: unknown): boolean {
  return !!billing || legacy === 0;
}

export function canAutoPostVisitCharge(
  billing: BillingState | null | undefined, legacy: unknown, occurredAtMs: number, amountMinor = 0, stockLineCount = 0,
): boolean {
  // The audited commit can cover three clinical records. Two inventory
  // changes use both slots beside the visit; the charge stays reviewable.
  return stockLineCount < 2 && canPostVisitCharge(billing, legacy)
    && (billing?.cutoffKind !== 'reviewed' || occurredAtMs > billing.cutoffMs)
    && Number.isSafeInteger((billing?.balanceMinor ?? 0) + amountMinor);
}

export function prepareVisitCharge(
  clinicId: string, patientId: string, visitId: string, uid: string, quote: VisitChargeSnapshot,
  billing: BillingState | null | undefined, legacy: unknown, now: number,
) {
  const transition = calculateBillingTransition(billing ?? null, legacy, { kind: 'visit-charge', amountMinor: quote.amountMinor }, now);
  const id = `VISIT-${visitId}`;
  return {
    id,
    state: { ...transition.next, lastEntryId: id },
    entry: {
      kind: 'charge' as const, clinicId, patientId, consultationId: visitId, actorUid: uid,
      seq: transition.next.seq, balanceBeforeMinor: billing?.balanceMinor ?? 0, balanceAfterMinor: transition.next.balanceMinor,
      stockMoves: [], amountMinor: quote.amountMinor, lines: quote.lines,
    },
  };
}
