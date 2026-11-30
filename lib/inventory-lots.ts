export type LotExpiry = { kind: 'dated'; date: string } | { kind: 'none' } | { kind: 'unknown' };

export type InventoryLot = {
  id: string;
  received: number;
  remaining: number;
  receivedAtMs: number;
  name?: string;
  deletable?: true;
  purchasedOn?: string;
  expiry: LotExpiry;
  legacyExpiry?: string;
  held?: boolean;
};

export type LotAllocation = { lotId: string; quantity: number };

export class StockAvailabilityError extends Error {
  name = 'StockAvailabilityError';
}

export function lotDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function legacyOpeningLot(item: { stock: number; expiryDate?: unknown }, today: string): InventoryLot {
  if (!Number.isSafeInteger(item.stock) || item.stock < 0) throw new Error('Reconcile the existing stock to a whole quantity first.');
  const legacyExpiry = lotDate(item.expiryDate) ? item.expiryDate : undefined;
  return {
    id: 'opening', received: item.stock, remaining: item.stock, receivedAtMs: 0, expiry: { kind: 'unknown' },
    ...(legacyExpiry ? { legacyExpiry } : {}),
    ...(legacyExpiry && legacyExpiry < today ? { held: true } : {}),
  };
}

/** Only use this when the trusted catalog operation establishes the date's origin. */
export function confirmStartingLotExpiry(lot: InventoryLot): InventoryLot {
  const { legacyExpiry, ...rest } = lot;
  return lot.id === 'opening' && lot.expiry.kind === 'unknown' && lotDate(legacyExpiry)
    ? { ...rest, expiry: { kind: 'dated', date: legacyExpiry } } : lot;
}

export function summarizeLots(lots: InventoryLot[]): { stock: number; expiryDate?: string } {
  let stock = 0;
  let expiryDate: string | undefined;
  for (const lot of lots) {
    if (!Number.isSafeInteger(lot.remaining) || lot.remaining < 0) throw new Error('Reconcile the invalid lot balance first.');
    stock += lot.remaining;
    const date = lot.expiry.kind === 'dated' ? lot.expiry.date : lot.legacyExpiry;
    if (lot.remaining > 0 && date && (!expiryDate || date < expiryDate)) expiryDate = date;
  }
  if (!Number.isSafeInteger(stock)) throw new Error('The resulting stock total is too large.');
  return expiryDate ? { stock, expiryDate } : { stock };
}

const order = (expiry: LotExpiry) => expiry.kind === 'dated' ? expiry.date : expiry.kind === 'none' ? '~1' : '~2';
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const canDispense = (lot: InventoryLot, today: string) => lot.remaining > 0 && !lot.held
  && (!lot.legacyExpiry || lot.legacyExpiry >= today)
  && (lot.expiry.kind !== 'dated' || lot.expiry.date >= today);

export function dispensableStock(lots: InventoryLot[], today: string): number {
  return lots.reduce((sum, lot) => sum + (canDispense(lot, today) ? lot.remaining : 0), 0);
}

export function allocateLots(lots: InventoryLot[], quantity: number, today: string): LotAllocation[] {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('Enter a whole positive quantity.');
  const eligible = lots.filter(lot => canDispense(lot, today));
  const available = eligible.reduce((sum, lot) => sum + lot.remaining, 0);
  if (available < quantity) {
    const expiredLegacy = lots.some(lot => lot.remaining > 0 && lot.legacyExpiry && lot.legacyExpiry < today);
    throw new StockAvailabilityError(`Only ${available} units are available to dispense.${expiredLegacy ? ' Reconcile the legacy stock with a passed expiry first.' : ''}`);
  }
  eligible.sort((a, b) => compare(order(a.expiry), order(b.expiry)) || a.receivedAtMs - b.receivedAtMs || compare(a.id, b.id));
  const allocations: LotAllocation[] = [];
  for (const lot of eligible) {
    const used = Math.min(lot.remaining, quantity);
    allocations.push({ lotId: lot.id, quantity: used });
    quantity -= used;
    if (quantity === 0) break;
  }
  return allocations;
}
