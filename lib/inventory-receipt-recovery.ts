import type { InventoryLotChange } from './inventory-lot-contract';
import { getDevicePreference } from './offline-device';

type PendingReceipt = Extract<InventoryLotChange, { kind: 'receive' }>;
const storagePrefix = 'vetcloud:pending-stock:';
const sharedDeviceReceipts = new Map<string, PendingReceipt>();

export function receiptRecoveryScope(clinicId: string, uid: string, itemCode: string): string {
  return `${storagePrefix}${JSON.stringify([clinicId, uid, itemCode])}:`;
}

export function pendingStockReceipt(scope: string): PendingReceipt | null {
  for (const [key, receipt] of sharedDeviceReceipts) if (key.startsWith(scope)) return receipt;
  if (getDevicePreference() !== 'trusted') return null;
  const storage = window.localStorage;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(scope)) continue;
    const saved = storage.getItem(key);
    if (saved) return JSON.parse(saved) as PendingReceipt;
  }
  return null;
}

export function rememberStockReceipt(scope: string, receipt: PendingReceipt): void {
  const key = scope + receipt.operationId;
  if (getDevicePreference() === 'trusted') window.localStorage.setItem(key, JSON.stringify(receipt));
  else sharedDeviceReceipts.set(key, receipt);
}

export function forgetStockReceipt(scope: string, operationId: string): void {
  const key = scope + operationId;
  sharedDeviceReceipts.delete(key);
  if (getDevicePreference() === 'trusted') window.localStorage.removeItem(key);
}

export function clearStockReceiptRecovery(): void {
  sharedDeviceReceipts.clear();
  const storage = window.localStorage;
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith(storagePrefix)) storage.removeItem(key);
  }
}

/** Clears only one clinic's pending receipts, leaving other clinics available. */
export function clearClinicStockReceiptRecovery(clinicId: string): void {
  const prefix = `${storagePrefix}[${JSON.stringify(clinicId)},`;
  for (const key of [...sharedDeviceReceipts.keys()]) {
    if (key.startsWith(prefix)) sharedDeviceReceipts.delete(key);
  }
  const storage = window.localStorage;
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) storage.removeItem(key);
  }
}
