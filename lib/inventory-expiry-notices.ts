import type { InventoryItem } from '@/types';
import type { InventoryLot } from '@/lib/inventory-lots';
import { isExpiryDate, isStockedCategory } from '@/lib/stock-alert-values';

const MS_PER_DAY = 86_400_000;

/** The dashboard reviews stock through the next seven Manila calendar days. */
export const EXPIRY_REVIEW_DAYS = 7;

export type ExpiryNoticeStatus = 'expired' | 'expires-today' | 'expiring-soon';

export type InventoryExpiryNotice = {
  itemCode: string;
  itemName: string;
  status: ExpiryNoticeStatus;
  expiryDate: string;
  quantity: number;
  days: number;
  batchId?: string;
  batchName?: string;
};

const priority: Record<ExpiryNoticeStatus, number> = {
  expired: 0,
  'expires-today': 1,
  'expiring-soon': 2,
};

/** Classify a date-only expiry against a Manila calendar day. */
export function expiryNoticeStatus(
  expiryDate: string,
  today: string,
): { status: ExpiryNoticeStatus; days: number } | null {
  if (!isExpiryDate(expiryDate) || !isExpiryDate(today)) return null;
  const days = Math.round(
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / MS_PER_DAY,
  );
  if (days < 0) return { status: 'expired', days };
  if (days === 0) return { status: 'expires-today', days };
  if (days <= EXPIRY_REVIEW_DAYS) return { status: 'expiring-soon', days };
  return null;
}

/** Lot-tracked stocked items whose summary expiry needs a batch-level review. */
export function expiryNoticeCandidates(inventory: InventoryItem[], today: string): InventoryItem[] {
  return inventory.filter(item =>
    item.inventoryLotVersion === 1 &&
    !item.inventoryRetired &&
    isStockedCategory(item.category) &&
    item.stock > 0 &&
    !!item.expiryDate &&
    expiryNoticeStatus(item.expiryDate, today) !== null,
  );
}

function lotExpiryDate(lot: InventoryLot): string | undefined {
  return lot.expiry.kind === 'dated' ? lot.expiry.date : lot.legacyExpiry;
}

/**
 * Build actionable expiry notices from the catalog, using each batch's own
 * quantity and date when lot detail is available. Depleted stock is excluded.
 * When a tracked item has no loaded batch detail, its catalog summary is used
 * so a failed lot read cannot hide an expiry.
 */
export function buildInventoryExpiryNotices(
  inventory: InventoryItem[],
  lotsByItem: Record<string, InventoryLot[]> = {},
  today: string,
): InventoryExpiryNotice[] {
  const notices: InventoryExpiryNotice[] = [];

  for (const item of inventory) {
    if (item.inventoryRetired || !isStockedCategory(item.category) || !(item.stock > 0)) continue;

    const lots = item.inventoryLotVersion === 1 ? lotsByItem[item.itemCode] : undefined;
    let hasBatchNotice = false;

    for (const lot of lots ?? []) {
      if (!(lot.remaining > 0)) continue;
      const date = lotExpiryDate(lot);
      if (!date) continue;
      const state = expiryNoticeStatus(date, today);
      if (!state) continue;
      hasBatchNotice = true;
      notices.push({
        itemCode: item.itemCode,
        itemName: item.itemName,
        status: state.status,
        expiryDate: date,
        quantity: lot.remaining,
        days: state.days,
        batchId: lot.id,
        ...(lot.name ? { batchName: lot.name } : {}),
      });
    }

    if (hasBatchNotice) continue;
    const state = item.expiryDate ? expiryNoticeStatus(item.expiryDate, today) : null;
    if (!state) continue;
    notices.push({
      itemCode: item.itemCode,
      itemName: item.itemName,
      status: state.status,
      expiryDate: item.expiryDate!,
      quantity: item.stock,
      days: state.days,
    });
  }

  return notices.sort((a, b) =>
    priority[a.status] - priority[b.status] ||
    a.expiryDate.localeCompare(b.expiryDate) ||
    a.itemName.localeCompare(b.itemName) ||
    (a.batchId ?? '').localeCompare(b.batchId ?? ''),
  );
}
