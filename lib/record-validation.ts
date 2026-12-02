import type { PatientRecord, InventoryItem } from '@/types';
import { isExpiryDate, isStockedCategory } from '@/lib/stock-alert-values';

export type PatientValidationField = 'name' | 'gender' | 'status' | 'weight' | 'phone' | 'email';

export function patientValidationIssue(record: PatientRecord): { message: string; field?: PatientValidationField } | null {
  if (!record.name.trim() || record.name.length > 150) return { field: 'name', message: 'Enter a patient name of up to 150 characters.' };
  if (!['Male', 'Female', 'Unknown'].includes(record.gender)) return { field: 'gender', message: 'Choose a valid gender.' };
  if (!['Waiting', 'In Treatment', 'Confined', 'Ready for Pickup', 'Discharged'].includes(record.status)) {
    return { field: 'status', message: 'Choose a valid clinical status.' };
  }
  const badWeight = !Number.isFinite(record.weight) || record.weight < 0;
  if (badWeight || !Number.isFinite(record.balance) || record.balance < 0) {
    return { field: badWeight ? 'weight' : undefined, message: 'Weight and balance must be non-negative finite numbers.' };
  }
  const digits = record.ownerContact.replace(/\D/g, '');
  if (record.ownerContact && (digits.length < 7 || digits.length > 15)) {
    return { field: 'phone', message: 'Enter a valid owner contact number.' };
  }
  if (record.ownerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.ownerEmail)) {
    return { field: 'email', message: 'Enter a valid owner email address.' };
  }
  return null;
}

export function patientValidationError(record: PatientRecord): string | null {
  return patientValidationIssue(record)?.message ?? null;
}

const quantityInput = /^\d+$/;
const priceInput = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

export type InventoryNumberKind = 'quantity' | 'price';

/**
 * Parse a staff-entered inventory number without silently rounding or
 * reinterpreting it. Whole-unit fields reject fractions and exponent notation;
 * prices keep their decimal value.
 */
export function parseInventoryInput(raw: string, kind: InventoryNumberKind): number | null {
  if (!(kind === 'quantity' ? quantityInput : priceInput).test(raw)) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  if (kind === 'quantity' && !Number.isSafeInteger(value)) return null;
  return value;
}

export function inventoryInputError(
  raw: string, kind: InventoryNumberKind, label: string, required = true
): string | null {
  if (raw === '') return required ? `Enter ${label}.` : null;
  if (parseInventoryInput(raw, kind) !== null) return null;
  return kind === 'quantity'
    ? `Enter ${label} as a whole number of units.`
    : `Enter ${label} as a non-negative amount using digits and an optional decimal point.`;
}

export function inventoryValidationError(item: InventoryItem): string | null {
  if (!item.itemName.trim() || item.itemName.length > 200) return 'Enter an item name of up to 200 characters.';
  if (!['Medicine', 'Supplies', 'Service', 'Grooming'].includes(item.category)) return 'Choose a valid inventory category.';
  if (![item.stock, item.buyingPrice, item.sellingPrice, item.threshold].every(value => Number.isFinite(value) && value >= 0)) {
    return 'Stock, prices and thresholds must be non-negative finite numbers.';
  }
  if (!Number.isSafeInteger(item.stock) || !Number.isSafeInteger(item.threshold)) {
    return 'Stock and low-stock thresholds must be whole units.';
  }
  if (item.expiryDate !== undefined && (!isStockedCategory(item.category) || !isExpiryDate(item.expiryDate))) {
    return 'Enter a valid expiry date for a medicine or supply item, or leave it blank.';
  }
  return null;
}
