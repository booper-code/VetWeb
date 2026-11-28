import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const values = loadSource('../../lib/consultation-values.ts');
const billing = loadSource('../../lib/billing-values.ts');
const visitBilling = loadSource('../../lib/visit-billing-values.ts');

test('legacy visit dates sort only when the calendar day can be determined', () => {
  for (const input of ['2024-02-29', '2/29/2024', '29/2/2024']) {
    assert.equal(values.legacyConsultationSortDate(input)?.toISOString(), '2024-02-29T00:00:00.000Z');
  }
  for (const input of ['2/3/2024', '2023-02-29', '4/31/2024', '']) {
    assert.equal(values.legacyConsultationSortDate(input), null);
  }
});

const inventory = [
  { itemCode: 'MED-1', itemName: 'Amoxicillin', category: 'Medicine', stock: 5, buyingPrice: 10, sellingPrice: 25, threshold: 2 },
  { itemCode: 'SUP-1', itemName: 'Bandage', category: 'Supplies', stock: 3, buyingPrice: 5, sellingPrice: 12, threshold: 1 },
  { itemCode: 'SRV-1', itemName: 'Consultation', category: 'Service', stock: 999, buyingPrice: 0, sellingPrice: 500, threshold: 0 }
];

const patient = {
  id: 'patient-1', name: 'Bantay', species: 'Canine', breed: 'Aspin', gender: 'Male',
  ownerName: 'Synthetic Owner', ownerContact: '09170000000', weight: 10,
  admissionTypes: [], reason: 'Checkup', status: 'Waiting', balance: 0
};

const line = (overrides = {}) => ({
  id: 'TRT-1', itemCode: 'MED-1', itemName: 'Amoxicillin', category: 'Medicine',
  quantity: 1, unitPrice: 25, dose: '0.5 mL', notes: '', ...overrides
});

const draft = (overrides = {}) => ({
  patientId: patient.id,
  occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  type: 'Consultation',
  notes: 'Day-end entry',
  treatments: [line(), { ...line({ id: 'TRT-2', itemCode: 'SRV-1', itemName: 'Consultation', category: 'Service', quantity: 1, unitPrice: 500 }) }],
  staffUid: 'editor-1',
  staffName: 'Synthetic Editor',
  ...overrides
});

test('a backdated treatment record validates and keeps visit time separate from entry time', () => {
  assert.equal(values.consultationValidationError(draft(), inventory), '');
  const occurredAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const recordedAt = new Date().toISOString();
  const record = values.buildConsultationRecord('CON-1', draft({ occurredAt }), patient, recordedAt);
  assert.equal(record.occurredAt, occurredAt);
  assert.equal(record.recordedAt, recordedAt);
  assert.equal(record.status, 'Completed');
  assert.equal(record.patientId, patient.id);
  assert.equal(record.patient, patient.name);
  assert.equal(record.client, patient.ownerName);
  assert.equal(record.treatments.length, 2);
  assert.equal(record.staffName, 'Synthetic Editor');
});

test('future, fractional, duplicated, oversold and oversized stock sets are rejected', () => {
  assert.match(values.consultationValidationError(draft({
    occurredAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
  }), inventory), /cannot be in the future/);
  assert.match(values.consultationValidationError(draft({
    treatments: [line({ quantity: 1.5 })]
  }), inventory), /whole positive quantities/);
  assert.match(values.consultationValidationError(draft({
    treatments: [line(), line({ id: 'TRT-2' })]
  }), inventory), /only once/);
  assert.match(values.consultationValidationError(draft({
    treatments: [line({ quantity: 6 })]
  }), inventory), /Only 5/);
  assert.match(values.consultationValidationError(draft({
    treatments: [
      line(),
      line({ id: 'TRT-2', itemCode: 'SUP-1', itemName: 'Bandage', category: 'Supplies' }),
      line({ id: 'TRT-3', itemCode: 'MED-2', itemName: 'Other', category: 'Medicine' })
    ]
  }), inventory), /at most 2 stock items/);
  assert.match(values.consultationValidationError(draft({
    treatments: [line({ itemCode: 'MISSING', itemName: 'Missing' })]
  }), inventory), /not loaded/);
  assert.match(values.consultationValidationError(draft({
    type: 'Not a visit type'
  }), inventory), /valid visit type/);
});

test('stock moves once for medicine/supply lines and services never change stock', () => {
  const changes = values.treatmentStockChanges(draft().treatments, inventory);
  assert.deepEqual(changes.map(item => [item.itemCode, item.stock]), [['MED-1', 4]]);
  assert.equal(changes.some(item => item.itemCode === 'SRV-1'), false);

  const supply = values.treatmentStockChanges([line({
    id: 'TRT-3', itemCode: 'SUP-1', itemName: 'Bandage', category: 'Supplies', quantity: 2
  })], inventory);
  assert.equal(supply[0].stock, 1);
});

test('a visit quotes only positively priced lines marked for billing', () => {
  const quote = visitBilling.quoteVisitBilling([
    line({ noCharge: true }),
    line({ itemCode: 'GR-1', itemName: 'Grooming', category: 'Grooming', unitPrice: 120.25, quantity: 2 }),
    line({ itemCode: 'SRV-0', itemName: 'Complimentary check', category: 'Service', unitPrice: 0 }),
  ]);
  assert.deepEqual(structuredClone(quote), {
    amountMinor: 24050,
    lines: [{ itemCode: 'GR-1', itemName: 'Grooming', category: 'Grooming', unitPriceMinor: 12025, quantity: 2 }],
  });
  assert.equal(visitBilling.quoteVisitBilling([]), null);
  assert.throws(() => visitBilling.quoteVisitBilling([line({ unitPrice: 0.125 })]), /price/i);
});

test('automatic billing waits if the opening needs verification or already covers the visit time', () => {
  const now = Date.now();
  const reviewed = { cutoffKind: 'reviewed', cutoffMs: now };
  assert.equal(visitBilling.canAutoPostVisitCharge(null, 1500, now), false);
  assert.equal(visitBilling.canAutoPostVisitCharge(null, undefined, now), false);
  assert.equal(visitBilling.canAutoPostVisitCharge(null, 0, now), true);
  assert.equal(visitBilling.canAutoPostVisitCharge(reviewed, 1500, now), false);
  assert.equal(visitBilling.canAutoPostVisitCharge(reviewed, 1500, now + 1), true);
});

test('posting an already dispensed visit increases the ledger without moving inventory', () => {
  const now = Date.now();
  const result = billing.calculateBillingTransition(null, 0, { kind: 'visit-charge', amountMinor: 24050 }, now);
  assert.equal(result.next.balanceMinor, 24050);
  assert.equal(result.stockMoves.length, 0);
  assert.throws(() => billing.calculateBillingTransition(null, 1500, { kind: 'visit-charge', amountMinor: 24050 }, now), /verify/i);
});

test('legacy rows still match by patient name and fall back to the display date', () => {
  const legacy = {
    id: 'SOAP-1', date: '06/22/2026', client: patient.ownerName, patient: patient.name,
    type: 'Consultation', status: 'Draft', notes: ''
  };
  assert.equal(values.consultationMatchesPatient(legacy, patient), true);
  assert.ok(values.consultationTime(legacy) > 0);
  assert.equal(values.consultationOccurredAt(legacy), '');

  const structured = values.buildConsultationRecord('CON-2', draft(), patient);
  assert.equal(values.consultationMatchesPatient({
    ...structured, patient: 'Another name'
  }, patient), true);
  assert.equal(values.consultationOccurredAt(structured), structured.occurredAt);
});

test('correcting old notes can keep the original nonstandard visit type', () => {
  const visit = { patientId: 'patient-1', status: 'Completed', type: 'Custom legacy type', notes: 'Before' };
  const change = { kind: 'correct', type: visit.type, notes: 'After', reason: 'Corrected transcription' };
  assert.equal(values.consultationChangeError(visit, change), '');
  assert.match(values.consultationChangeError(visit, { ...change, type: 'Another custom type' }), /valid visit type/);
});
