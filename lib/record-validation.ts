import type { PatientRecord, InventoryItem } from '@/types';
import { isExpiryDate, isStockedCategory } from '@/lib/stock-alert-values';
import { parsePhpMinor, readLegacyBalance } from '@/lib/billing-values';
import { isValidBirthDate } from '@/lib/patient-helpers';

export type PatientValidationField = 'name' | 'gender' | 'status' | 'weight' | 'phone' | 'email' | 'birthDate';

export function patientValidationIssue(record: PatientRecord): { message: string; field?: PatientValidationField } | null {
  if (!record.name.trim() || record.name.length > 150) return { field: 'name', message: 'Enter a patient name of up to 150 characters.' };
  if (!['Male', 'Female', 'Unknown'].includes(record.gender)) return { field: 'gender', message: 'Choose a valid gender.' };
  if (!['Waiting', 'In Treatment', 'Confined', 'Ready for Pickup', 'Discharged'].includes(record.status)) {
    return { field: 'status', message: 'Choose a valid clinical status.' };
  }
  if (record.birthDate && !isValidBirthDate(record.birthDate)) {
    return { field: 'birthDate', message: 'Enter a valid birth date that is not in the future.' };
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
const priceInput = /^\d{1,14}(?:\.\d{1,2})?$/;

export type InventoryNumberKind = 'quantity' | 'price';

/**
 * Parse a staff-entered inventory number without silently rounding or
 * reinterpreting it. Whole-unit fields reject fractions and exponent notation;
 * prices keep their decimal value and follow the billing minor-unit rules.
 */
export function parseInventoryInput(raw: string, kind: InventoryNumberKind): number | null {
  if (kind === 'quantity') {
    if (!quantityInput.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  const normalized = raw.startsWith('.') ? `0${raw}` : raw;
  if (!priceInput.test(normalized)) return null;
  try {
    const minor = parsePhpMinor(normalized);
    const value = minor / 100;
    const stored = readLegacyBalance(value);
    return stored.kind === 'valid' && stored.minor === minor ? value : null;
  } catch {
    return null;
  }
}

export function inventoryInputError(
  raw: string, kind: InventoryNumberKind, label: string, required = true, badInput = false
): string | null {
  if (!badInput && raw === '') return required ? `Enter ${label}.` : null;
  if (!badInput && parseInventoryInput(raw, kind) !== null) return null;
  return kind === 'quantity'
    ? `Enter ${label} as a whole number of units.`
    : `Enter ${label} as a non-negative amount with up to two decimal places within the supported range.`;
}

const isBillablePrice = (value: number) => readLegacyBalance(value).kind === 'valid';

export function inventoryValidationError(item: InventoryItem): string | null {
  if (!item.itemName.trim() || item.itemName.length > 200) return 'Enter an item name of up to 200 characters.';
  if (!['Medicine', 'Supplies', 'Service', 'Grooming'].includes(item.category)) return 'Choose a valid inventory category.';
  if (![item.stock, item.threshold].every(value => Number.isFinite(value) && value >= 0)) {
    return 'Stock and low-stock thresholds must be non-negative finite numbers.';
  }
  if (!Number.isSafeInteger(item.stock) || !Number.isSafeInteger(item.threshold)) {
    return 'Stock and low-stock thresholds must be whole units.';
  }
  if (!isBillablePrice(item.buyingPrice) || !isBillablePrice(item.sellingPrice)) {
    return 'Prices must be non-negative PHP amounts with up to two decimal places.';
  }
  if (item.expiryDate !== undefined && (!isStockedCategory(item.category) || !isExpiryDate(item.expiryDate))) {
    return 'Enter a valid expiry date for a medicine or supply item, or leave it blank.';
  }
  return null;
}
