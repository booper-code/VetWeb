import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const {
  estimateBirthDateFromAge,
  findHouseholdPatients,
  formatPetAge,
  householdBillingSummary,
  isValidBirthDate,
  normalizeOwnerPhone,
  sanitizeClinicalAlerts,
} = loadSource('../../lib/patient-helpers.ts');
const { isValidClinicLogoDataUrl, MAX_CLINIC_LOGO_DATA_URL_LENGTH } = loadSource('../../lib/clinic-logo.ts');
const { buildRestockRows, formatRestockCsv } = loadSource('../../lib/restock-export.ts');

test('pet DOB and age helpers format days, weeks, months, years and estimated DOBs', () => {
  const now = new Date(2026, 11, 25); // 2026-12-25
  assert.equal(formatPetAge('2026-12-20', false, now), '5 days');
  assert.equal(formatPetAge('2026-11-27', false, now), '4 wks');
  assert.equal(formatPetAge('2026-06-25', false, now), '6 mos');
  assert.equal(formatPetAge('2024-08-25', false, now), '2 yrs 4 mos');
  assert.equal(formatPetAge('2024-12-25', true, now), '~2 yrs');
  assert.equal(formatPetAge('2027-01-01', false, now), '');
  assert.equal(isValidBirthDate('2024-02-29', now), true);
  assert.equal(isValidBirthDate('2025-02-29', now), false);
  assert.equal(isValidBirthDate('2027-01-01', now), false);
  assert.equal(estimateBirthDateFromAge(2, 'years', now), '2024-12-25');
  assert.equal(estimateBirthDateFromAge(3, 'months', now), '2026-09-25');
});

test('clinical alerts are sanitized and capped at 10 entries', () => {
  const raw = Array.from({ length: 14 }, (_, idx) => ({
    id: `a-${idx}`,
    category: idx % 2 === 0 ? 'allergy' : 'temperament',
    text: idx === 0 ? '   ' : `Alert ${idx}`,
  }));
  const cleaned = sanitizeClinicalAlerts(raw);
  assert.equal(cleaned.length, 10);
  assert.equal(cleaned[0].text, 'Alert 1');
});

test('household grouping matches normalized phone numbers and sums household balances', () => {
  assert.equal(normalizeOwnerPhone('+63 917-123-4567'), '9171234567');
  assert.equal(normalizeOwnerPhone('0917 123 4567'), '9171234567');

  const petA = {
    id: 'PAT-1', name: 'Mochi', species: 'Canine', breed: 'Shih Tzu', gender: 'Female',
    ownerName: 'Juan Dela Cruz', ownerContact: '0917-123-4567', weight: 4, admissionTypes: [], reason: '',
    status: 'Waiting', balance: 0, billing: { balanceMinor: 150000, seq: 1, lastEntryId: 'e1' },
  };
  const petB = {
    id: 'PAT-2', name: 'Bantay', species: 'Canine', breed: 'Aspin', gender: 'Male',
    ownerName: 'J. Dela Cruz', ownerContact: '+63 917 123 4567', weight: 12, admissionTypes: [], reason: '',
    status: 'Waiting', balance: 0, billing: { balanceMinor: 50000, seq: 1, lastEntryId: 'e1' },
  };
  const other = {
    id: 'PAT-3', name: 'Kiki', species: 'Feline', breed: 'Puspin', gender: 'Female',
    ownerName: 'Maria', ownerContact: '09180000000', weight: 3, admissionTypes: [], reason: '',
    status: 'Waiting', balance: 0,
  };

  const siblings = findHouseholdPatients(petA, [petA, petB, other]);
  assert.deepEqual([...siblings.map(p => p.id)], ['PAT-2']);
  const summary = householdBillingSummary(petA, siblings);
  assert.deepEqual({ ...summary }, { totalPets: 2, totalBalanceMinor: 200000, hasUnverified: false });
});

test('clinic logo validator accepts PNG/WebP/JPEG within bounds and rejects SVG or oversized payloads', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(isValidClinicLogoDataUrl(png), true);
  assert.equal(isValidClinicLogoDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(
    isValidClinicLogoDataUrl('data:image/png;base64,' + 'A'.repeat(MAX_CLINIC_LOGO_DATA_URL_LENGTH)),
    false,
  );
});

test('restock export flags low-stock, out-of-stock, and expiring items and formats valid CSV', () => {
  const now = new Date('2026-12-25T04:00:00Z');
  const inventory = [
    { itemCode: 'MED-1', itemName: 'Amoxicillin, 500mg', category: 'Medicine', stock: 3, threshold: 5, buyingPrice: 12.5, sellingPrice: 25 },
    { itemCode: 'MED-2', itemName: 'Rabies Vaccine', category: 'Medicine', stock: 20, threshold: 5, buyingPrice: 100, sellingPrice: 250, expiryDate: '2027-01-10' },
    { itemCode: 'MED-3', itemName: 'Healthy Stock', category: 'Medicine', stock: 50, threshold: 5, buyingPrice: 10, sellingPrice: 20, expiryDate: '2028-01-01' },
    { itemCode: 'SRV-1', itemName: 'Consultation', category: 'Service', stock: 0, threshold: 0, buyingPrice: 0, sellingPrice: 500 },
  ];
  const rows = buildRestockRows(inventory, now, 60);
  assert.deepEqual([...rows.map(r => r.itemCode)], ['MED-1', 'MED-2']);
  assert.deepEqual([...rows[0].flags], ['Low stock']);
  assert.deepEqual([...rows[1].flags], ['Expiring <=30d']);
  const csv = formatRestockCsv(rows);
  assert.match(csv, /"Amoxicillin, 500mg"/);
  assert.match(csv, /MED-2/);
});
