import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';
const { patientValidationError, inventoryValidationError, inventoryInputError, parseInventoryInput } = loadSource('../../lib/record-validation.ts');
const patient = {
  name: 'Synthetic patient', gender: 'Unknown', status: 'Waiting', weight: 0, balance: 0,
  ownerContact: '0917-123-4567'
};
const item = { itemName: 'Synthetic', category: 'Supplies', stock: 1, buyingPrice: 0, sellingPrice: 1, threshold: 0 };
test('valid legacy formatted contacts and non-negative records are accepted', () => {
  assert.equal(patientValidationError(patient), null);
  assert.equal(inventoryValidationError(item), null);
});
test('non-finite, negative and invalid clinical fields are rejected', () => {
  for (const change of [{ weight: -1 }, { weight: NaN }, { balance: Infinity }, { name: '' }, { gender: 'Other' }, { ownerContact: 'bad' }, { ownerEmail: 'bad' }]) {
    assert.ok(patientValidationError({ ...patient, ...change }));
  }
  for (const change of [{ stock: -1 }, { stock: 1.5 }, { threshold: 2.5 }, { sellingPrice: Infinity }, { threshold: NaN }, { category: 'Other' }, { itemName: '' }]) {
    assert.ok(inventoryValidationError({ ...item, ...change }));
  }
});

test('inventory numbers keep zero and decimals but reject blanks, fractions and ambiguous input', () => {
  assert.equal(parseInventoryInput('0', 'quantity'), 0);
  assert.equal(parseInventoryInput('12', 'quantity'), 12);
  assert.equal(parseInventoryInput('12.50', 'price'), 12.5);
  assert.equal(parseInventoryInput('0.50', 'price'), 0.5);
  assert.equal(parseInventoryInput('.5', 'price'), 0.5);
  for (const raw of ['', '1.5', '1e3', ' 5', '-1', 'abc']) {
    assert.equal(parseInventoryInput(raw, 'quantity'), null);
  }
  for (const raw of ['', '1e3', ' 5', '-1', 'abc', '2.001', '12.345', '90071992547409.92']) {
    assert.equal(parseInventoryInput(raw, 'price'), null);
  }
  assert.match(inventoryInputError('', 'price', 'selling price'), /Enter selling price/i);
  assert.equal(inventoryInputError('0', 'price', 'selling price'), null);
  assert.match(inventoryInputError('1.5', 'quantity', 'current stock'), /whole number/i);
  assert.match(inventoryInputError('12.345', 'price', 'selling price'), /two decimal places/i);
  assert.equal(inventoryInputError('', 'quantity', 'initial stock', false), null);
  assert.equal(inventoryInputError('', 'quantity', 'initial stock', false, false), null);
  assert.match(inventoryInputError('', 'quantity', 'initial stock', false, true), /whole number/i);
  assert.match(inventoryInputError('', 'price', 'selling price', true, true), /two decimal places/i);
});

test('billable inventory prices follow the billing minor-unit rules', () => {
  for (const sellingPrice of [0, 0.5, 12.5, 12.05]) {
    assert.equal(inventoryValidationError({ ...item, sellingPrice }), null, String(sellingPrice));
  }
  for (const sellingPrice of [12.505, 2.001]) {
    assert.match(inventoryValidationError({ ...item, sellingPrice }), /two decimal places/i);
  }
  assert.match(inventoryValidationError({ ...item, buyingPrice: 1.005 }), /two decimal places/i);
});

test('inventory prices reject amounts that lose cents in the stored number', () => {
  assert.equal(parseInventoryInput('90071992547409.91', 'price'), null);
  assert.ok(inventoryInputError('90071992547409.91', 'price', 'selling price'));
  assert.equal(parseInventoryInput('90071992547409.89', 'price'), 90071992547409.89);
  assert.equal(parseInventoryInput('90071992547409.90', 'price'), 90071992547409.9);
});

test('only stocked categories may have a real expiry date', () => {
  assert.equal(inventoryValidationError({ ...item, expiryDate: '2028-02-29' }), null);
  assert.match(inventoryValidationError({ ...item, expiryDate: '2026-02-29' }), /expiry date/i);
  assert.match(inventoryValidationError({ ...item, expiryDate: '2028-02-29', category: 'Service' }), /expiry date/i);
});

test('patientFromDocument omits undefined attending vet keys and preserves assigned vets', () => {
  const { patientFromDocument } = loadSource('../../lib/clinic-pages.ts', {
    '@/lib/firebase': { initializeFirebase: async () => { throw new Error('unused'); } },
    '@/lib/stock-alert-values': loadSource('../../lib/stock-alert-values.ts'),
  });

  const withoutVet = patientFromDocument('x', {});
  assert.equal('attendingVetId' in withoutVet, false);
  assert.equal('attendingVetName' in withoutVet, false);
  assert.equal(Object.values(withoutVet).some(value => value === undefined), false);

  const blankVet = patientFromDocument('y', { attendingVetId: '   ', attendingVetName: undefined });
  assert.equal('attendingVetId' in blankVet, false);
  assert.equal('attendingVetName' in blankVet, false);

  const withVet = patientFromDocument('z', { attendingVetId: ' vet-1 ', attendingVetName: ' Dr. Reyes ' });
  assert.equal(withVet.attendingVetId, 'vet-1');
  assert.equal(withVet.attendingVetName, 'Dr. Reyes');
});

test('prepareClinicalWrites strips undefined fields before calling tx.set', async () => {
  const { prepareClinicalWrites } = loadSource('../../lib/clinical-mutations.ts', {
    '@/lib/firebase': { initializeFirebase: async () => { throw new Error('unused'); } },
  });

  const writes = [];
  const fs = {
    doc: (_db, ...parts) => ({ path: parts.join('/'), id: parts.at(-1) }),
    collection: (_db, ...parts) => ({ path: parts.join('/') }),
    serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }),
  };
  const tx = {
    get: async (ref) => ({
      exists: () => ref.path.includes('/patients/PAT-1') || ref.path.includes('/auditHeads/'),
      data: () => (ref.path.includes('/auditHeads/') ? { seq: 1 } : { revision: 1, balance: 0 }),
    }),
    set: (ref, data) => { writes.push({ path: ref.path, data }); },
    delete: () => {},
  };

  const commit = await prepareClinicalWrites({}, fs, tx, [{
    clinicId: 'clinic-1',
    collection: 'patients',
    id: 'PAT-1',
    expectedRevision: 1,
    action: 'save',
    preservePatientBilling: true,
    data: {
      id: 'PAT-1',
      name: 'Bantay QA Canine',
      attendingVetId: undefined,
      attendingVetName: undefined,
      labResults: [
        { id: 'lab-1', date: '12/26/2026', testName: 'CBC', aiSummary: undefined, aiReviewed: true },
      ],
    },
  }]);
  commit('uid-1');

  const patientWrite = writes.find(entry => entry.path === 'clinics/clinic-1/patients/PAT-1');
  assert.ok(patientWrite);
  assert.equal('attendingVetId' in patientWrite.data, false);
  assert.equal('attendingVetName' in patientWrite.data, false);
  assert.equal('aiSummary' in patientWrite.data.labResults[0], false);
  const hasUndefined = (value) => {
    if (value === undefined) return true;
    if (Array.isArray(value)) return value.some(hasUndefined);
    if (value && typeof value === 'object') return Object.values(value).some(hasUndefined);
    return false;
  };
  assert.equal(hasUndefined(patientWrite.data), false);
});
