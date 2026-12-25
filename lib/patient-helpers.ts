import type { ClinicalAlert, ClinicalAlertCategory, PatientRecord } from '@/types';
import { patientBalanceDisplay } from '@/lib/end-of-day-values';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const CLINICAL_ALERT_PRESETS: { category: ClinicalAlertCategory; label: string; text: string }[] = [
  { category: 'allergy', label: 'Drug allergy', text: 'Allergy: ' },
  { category: 'temperament', label: 'Aggressive / Muzzle', text: 'Aggressive — needs muzzle' },
  { category: 'temperament', label: 'Bite / Scratch risk', text: 'Handle with caution (bite/scratch risk)' },
  { category: 'medical', label: 'Chronic condition', text: 'Chronic condition: ' },
  { category: 'medical', label: 'Sedation risk', text: 'Anesthesia / sedation sensitivity' },
];

export function alertCategoryLabel(category: ClinicalAlertCategory): string {
  switch (category) {
    case 'allergy': return 'Allergy';
    case 'temperament': return 'Temperament';
    case 'medical': return 'Medical alert';
  }
}

export function sanitizeClinicalAlerts(alerts?: ClinicalAlert[]): ClinicalAlert[] {
  if (!Array.isArray(alerts)) return [];
  const validCategories = new Set<ClinicalAlertCategory>(['allergy', 'temperament', 'medical']);
  const out: ClinicalAlert[] = [];
  for (const item of alerts) {
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 120) : '';
    if (!text) continue;
    const category: ClinicalAlertCategory = validCategories.has(item.category) ? item.category : 'medical';
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `alert-${out.length + 1}`;
    out.push({ id, category, text });
    if (out.length >= 10) break;
  }
  return out;
}

export function isValidBirthDate(value?: string, now: Date = new Date()): boolean {
  if (!value) return true;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1980 || month < 1 || month > 12) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) return false;
  const candidate = Date.UTC(year, month - 1, day);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return candidate <= todayUtc;
}

export function formatPetAge(birthDate?: string, estimated = false, now: Date = new Date()): string {
  if (!birthDate || !DATE_RE.test(birthDate)) return '';
  const match = DATE_RE.exec(birthDate)!;
  const by = Number(match[1]);
  const bm = Number(match[2]) - 1;
  const bd = Number(match[3]);

  const ny = now.getFullYear();
  const nm = now.getMonth();
  const nd = now.getDate();

  const birthMs = Date.UTC(by, bm, bd);
  const nowMs = Date.UTC(ny, nm, nd);
  if (!Number.isFinite(birthMs) || birthMs > nowMs) return '';

  const totalDays = Math.floor((nowMs - birthMs) / 86_400_000);
  const prefix = estimated ? '~' : '';

  if (totalDays < 14) {
    return `${prefix}${totalDays} ${totalDays === 1 ? 'day' : 'days'}`;
  }
  if (totalDays < 63) {
    const weeks = Math.floor(totalDays / 7);
    return `${prefix}${weeks} ${weeks === 1 ? 'wk' : 'wks'}`;
  }

  let years = ny - by;
  let months = nm - bm;
  if (nd < bd) months -= 1;
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years <= 0) {
    const m = Math.max(1, months);
    return `${prefix}${m} ${m === 1 ? 'mo' : 'mos'}`;
  }
  if (months === 0) {
    return `${prefix}${years} ${years === 1 ? 'yr' : 'yrs'}`;
  }
  return `${prefix}${years} ${years === 1 ? 'yr' : 'yrs'} ${months} ${months === 1 ? 'mo' : 'mos'}`;
}

export function estimateBirthDateFromAge(
  amount: number,
  unit: 'days' | 'weeks' | 'months' | 'years',
  now: Date = new Date(),
): string {
  const safeAmount = Math.max(0, Math.floor(amount));
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (unit === 'days') target.setDate(target.getDate() - safeAmount);
  else if (unit === 'weeks') target.setDate(target.getDate() - safeAmount * 7);
  else if (unit === 'months') target.setMonth(target.getMonth() - safeAmount);
  else target.setFullYear(target.getFullYear() - safeAmount);

  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const d = String(target.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normalizes Philippine & international phone numbers to their trailing 10 digits
 * when at least 7 digits exist so `0917-123-4567` and `+63 917 123 4567` match.
 */
export function normalizeOwnerPhone(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeOwnerName(name?: string): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function findHouseholdPatients(patient: PatientRecord, allPatients: PatientRecord[]): PatientRecord[] {
  const phoneKey = normalizeOwnerPhone(patient.ownerContact);
  const nameKey = normalizeOwnerName(patient.ownerName);
  if (!phoneKey && !nameKey) return [];

  return allPatients.filter(candidate => {
    if (candidate.id === patient.id) return false;
    const candPhone = normalizeOwnerPhone(candidate.ownerContact);
    if (phoneKey && candPhone && phoneKey === candPhone) return true;
    const candName = normalizeOwnerName(candidate.ownerName);
    if (nameKey && candName && nameKey === candName && (!phoneKey || !candPhone)) return true;
    return false;
  });
}

export function householdBillingSummary(
  patient: PatientRecord,
  siblings: PatientRecord[],
): { totalPets: number; totalBalanceMinor: number; hasUnverified: boolean } {
  const group = [patient, ...siblings];
  let totalBalanceMinor = 0;
  let hasUnverified = false;
  for (const pet of group) {
    const { balance } = patientBalanceDisplay(pet);
    if (balance.kind === 'verified') {
      totalBalanceMinor += balance.minor;
    } else if (balance.kind === 'unverified') {
      totalBalanceMinor += balance.minor;
      hasUnverified = true;
    } else {
      hasUnverified = true;
    }
  }
  return { totalPets: group.length, totalBalanceMinor, hasUnverified };
}
