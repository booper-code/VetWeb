import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { initializeApp as initializeAdmin, deleteApp as deleteAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminStore } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth';
import * as fs from 'firebase/firestore';
import { openInventoryLotService } from './helpers/inventory-lot-service.mjs';

for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env[key] ?? '')) throw new Error('Local Firestore and Auth emulators are required.');
}
const projectId = 'demo-vetcloud-rules';

test('trusted receiving, billing and visits use atomic, retry-safe lot mutations in Firestore', { timeout: 90_000 }, async t => {
  const admin = initializeAdmin({ projectId }, 'inventory-lot-fixture');
  const store = getAdminStore(admin);
  const app = initializeApp({ apiKey: 'fake-key', projectId }, 'inventory-lot-fixture');
  const outsider = initializeApp({ apiKey: 'fake-key', projectId }, 'inventory-lot-outsider');
  const owner = getAuth(app);
  const other = getAuth(outsider);
  for (const auth of [owner, other]) connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const clientStore = fs.getFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  fs.connectFirestoreEmulator(clientStore, host, Number(port));
  const service = await openInventoryLotService(projectId, 'http://localhost:3000');
  const { server } = service;
  if (!server.listening) await once(server, 'listening');
  t.after(async () => {
    await service.close();
    await fs.terminate(clientStore);
    await Promise.all([deleteApp(app), deleteApp(outsider), deleteAdmin(admin)]);
  });

  const clinicId = `lot-fixture-${Date.now()}`;
  const { user } = await createUserWithEmailAndPassword(owner, `${clinicId}@example.com`, 'Fixture123!');
  const { user: nonmember } = await createUserWithEmailAndPassword(other, `other-${clinicId}@example.com`, 'Fixture123!');
  const token = await user.getIdToken();
  const outsiderToken = await nonmember.getIdToken();
  const clinic = store.doc(`clinics/${clinicId}`);
  const item = code => clinic.collection('inventory').doc(code);
  const patient = id => clinic.collection('patients').doc(id);
  const visit = id => clinic.collection('consultations').doc(id);
  const entry = id => clinic.collection('billingEntries').doc(id);
  const read = async ref => (await ref.get()).data();
  const sku = (code, stock, extra = {}) => ({ id: code, itemCode: code, itemName: code, category: 'Medicine',
    stock, sellingPrice: 10, buyingPrice: 5, threshold: 1, ...extra });
  await Promise.all([
    clinic.set({ inventoryLotsEnabled: true, name: 'Fixture', ownerId: user.uid }),
    clinic.collection('members').doc(user.uid).set({ role: 'owner' }),
    item('MED').set(sku('MED', 1)),
    item('OLD').set(sku('OLD', 3, { expiryDate: '2000-01-01' })),
    item('LEGACY').set(sku('LEGACY', 2)),
    item('HISTORIC').set(sku('HISTORIC', 1)),
    item('FRACTION').set(sku('FRACTION', 2.5)),
    ...['a', 'b', 'c', 'd', 'e'].map(id => patient(id).set({ id, name: 'Fixture patient', ownerName: 'Fixture client', balance: 0 })),
  ]);

  async function request(body, bearer = token) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/inventory-lots`, {
      method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinicId, ...body }),
    });
    return { status: response.status, data: await response.json() };
  }
  async function ok(body) {
    const response = await request(body);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  }
  const receive = (code, rev, operationId, quantity, date) => ({ action: 'stock', change: {
    kind: 'receive', itemCode: code, expectedRevision: rev, operationId, quantity,
    expiry: date ? { kind: 'dated', date } : { kind: 'none' },
  } });
  const charge = (patientId, operationId, itemCode, expectedRevision, quantity, expectedPatientRevision = 0) => ({
    action: 'billing', operation: { clinicId, patientId, operationId, expectedPatientRevision,
      draft: { kind: 'charge', lines: [{ itemCode, expectedRevision, quantity, unitPriceMinor: 1000 }] } },
  });
  const treatment = (itemCode, quantity) => ({ id: `line-${itemCode}`, itemCode, itemName: itemCode, category: 'Medicine',
    quantity, unitPrice: 10, dose: '', notes: '', noCharge: true });

  const first = receive('MED', 0, 'later', 3, '2090-03-01');
  assert.equal((await request(first, outsiderToken)).status, 409);
  assert.equal((await item('MED').collection('lots').get()).size, 0);
  assert.equal((await request(charge('a', 'VISIT-reserved', 'MED', 0, 1))).status, 409);
  assert.equal((await entry('VISIT-reserved').get()).exists, false);
  await ok(first);
  await ok(receive('MED', 1, 'earlier', 2, '2090-02-01'));
  assert.equal((await ok(first)).item.stock, 6);
  assert.equal((await item('MED').collection('lots').get()).size, 3);
  assert.equal((await clinic.collection('inventoryLotOperations').get()).size, 2);
  assert.equal((await read(item('MED'))).expiryDate, '2090-02-01');

  const race = await Promise.all([
    request(charge('a', 'sale-a', 'MED', 2, 4)),
    request(charge('b', 'sale-b', 'MED', 2, 4)),
  ]);
  assert.deepEqual(race.map(result => result.status).sort(), [200, 409], JSON.stringify(race));
  const [winner, loser] = race[0].status === 200 ? ['a', 'b'] : ['b', 'a'];
  const saleId = `sale-${winner}`;
  assert.deepEqual((await read(entry(saleId))).lotMovements, [{ itemCode: 'MED', allocations: [
    { lotId: 'receipt-earlier', quantity: 2 }, { lotId: 'receipt-later', quantity: 2 },
  ] }]);
  await ok(charge(winner, saleId, 'MED', 2, 4));
  assert.equal((await read(item('MED'))).stock, 2);
  assert.equal((await read(item('MED'))).expiryDate, '2090-03-01');
  assert.equal((await entry(`sale-${loser}`).get()).exists, false);
  assert.equal((await read(patient(loser))).billing, undefined);
  assert.equal((await read(patient(winner))).billing.balanceMinor, 4000);

  const reverse = { action: 'billing', operation: { clinicId, patientId: winner, operationId: `reverse_${saleId}`, expectedPatientRevision: 1,
    draft: { kind: 'reversal', originalEntryId: saleId, reason: 'All units physically returned', returnStock: true, expectedStockRevisions: { MED: 3 } } } };
  await ok(reverse);
  await ok(reverse);
  assert.equal((await read(item('MED'))).stock, 6);
  assert.equal((await read(item('MED').collection('lots').doc('receipt-earlier'))).remaining, 2);
  assert.equal((await read(patient(winner))).billing.balanceMinor, 0);

  const draft = { operationId: 'multi-visit', patientId: 'c', type: 'Consultation', notes: '', occurredAt: '', useClinicTime: true,
    staffUid: user.uid, staffName: 'Fixture staff', treatments: [treatment('MED', 1), treatment('OLD', 1)] };
  const malformed = await request({ action: 'visit', draft: { ...draft, operationId: 'invalid-notes', notes: { unexpected: true },
    treatments: [treatment('MED', 1)] } });
  assert.equal(malformed.status, 409);
  assert.equal((await visit('invalid-notes').get()).exists, false);
  await entry('VISIT-collision').set({ immutable: true });
  const collision = await request({ action: 'visit', draft: { ...draft, operationId: 'collision',
    treatments: [{ ...treatment('MED', 1), noCharge: false }] } });
  assert.equal(collision.status, 409);
  assert.deepEqual(await read(entry('VISIT-collision')), { immutable: true });
  assert.equal((await visit('collision').get()).exists, false);
  assert.equal((await read(item('MED'))).stock, 6);
  const blocked = await request({ action: 'visit', draft });
  assert.match(blocked.data.message, /reconcil/i);
  assert.equal(blocked.data.name, 'StockAvailabilityError');
  assert.equal(blocked.status, 409);
  assert.equal((await visit('multi-visit').get()).exists, false);
  assert.equal((await read(item('MED'))).stock, 6);
  assert.equal((await read(item('OLD'))).stock, 3);
  const fractional = await request(charge('d', 'fractional', 'FRACTION', 0, 1));
  assert.equal(fractional.data.name, 'StockAvailabilityError');
  assert.match(fractional.data.message, /whole quantity/i);
  assert.equal((await read(item('FRACTION'))).stock, 2.5);
  await ok({ action: 'stock', change: { kind: 'reconcile', operationId: 'count-legacy', itemCode: 'OLD',
    expectedRevision: 0, lotId: 'opening', quantity: 4, expiry: { kind: 'none' }, held: false, reason: 'Verified packaging and count' } });
  assert.equal((await read(clinic.collection('inventoryLotOperations').doc('count-legacy'))).previousLot.remaining, 3);
  assert.equal((await read(item('OLD').collection('lots').doc('opening'))).received, 3);
  await ok({ action: 'visit', draft });
  await ok({ action: 'visit', draft });
  assert.equal((await read(item('MED'))).stock, 5);
  assert.equal((await read(item('OLD'))).stock, 3);
  assert.deepEqual((await read(visit('multi-visit'))).lotMovements.map(move => move.itemCode), ['MED', 'OLD']);
  assert.equal((await entry('VISIT-multi-visit').get()).exists, false);
  const visitReturn = { action: 'visit-return', patientId: 'c', visitId: 'multi-visit', expectedRevision: 1 };
  assert.deepEqual(await ok(visitReturn), await ok(visitReturn));
  assert.equal((await read(item('MED'))).stock, 6);
  assert.equal((await read(item('OLD'))).stock, 4);

  await ok(charge('d', 'legacy-sale', 'LEGACY', 0, 2));
  assert.equal((await read(item('LEGACY'))).inventoryLotVersion, 1);
  assert.deepEqual((await read(entry('legacy-sale'))).lotMovements, [{ itemCode: 'LEGACY', allocations: [{ lotId: 'opening', quantity: 2 }] }]);
  await ok({ action: 'billing', operation: { clinicId, patientId: 'd', operationId: 'reverse_legacy-sale', expectedPatientRevision: 1,
    draft: { kind: 'reversal', originalEntryId: 'legacy-sale', reason: 'Physically returned', returnStock: true,
      expectedStockRevisions: { LEGACY: 1 } } } });
  assert.equal((await read(item('LEGACY').collection('lots').doc('opening'))).remaining, 2);
  await patient('e').update({ billing: { seq: 1, lastEntryId: 'historic-sale', balanceMinor: 1000,
    openingMinor: 0, cutoffKind: 'implicit-zero', cutoffMs: Date.now() - 86_400_000 } });
  await entry('historic-sale').set({ kind: 'charge', clinicId, patientId: 'e', seq: 1, amountMinor: 1000,
    stockMoves: [{ itemCode: 'HISTORIC', quantityDelta: -1 }] });
  await ok({ action: 'billing', operation: { clinicId, patientId: 'e', operationId: 'reverse_historic-sale', expectedPatientRevision: 0,
    draft: { kind: 'reversal', originalEntryId: 'historic-sale', reason: 'Physically returned', returnStock: true,
      expectedStockRevisions: { HISTORIC: 0 } } } });
  const legacyLots = await item('HISTORIC').collection('lots').get();
  assert.deepEqual(legacyLots.docs.map(row => [row.data().remaining, row.data().expiry.kind, row.data().held ?? false]),
    [[1, 'unknown', false], [1, 'unknown', true]]);
  assert.equal((await read(item('HISTORIC'))).stock, 2);

  const batchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const newCatalog = { action: 'catalog-create', item: sku('NEW', 4), batchId };
  assert.equal((await ok(newCatalog)).revision, 1);
  assert.equal((await ok(newCatalog)).revision, 1);
  assert.equal((await read(item('NEW').collection('lots').doc('opening'))).remaining, 4);
  assert.equal((await read(clinic.collection('inventoryImportReceipts').doc('NEW'))).batchId, batchId);
  const create = fs.writeBatch(clientStore);
  const createAudit = { actorUid: user.uid, action: 'create', entityType: 'inventory', entityId: 'OLDER',
    time: fs.serverTimestamp(), seq: 1, eventId: 'old-client-catalog-create' };
  create.set(fs.doc(clientStore, 'clinics', clinicId, 'inventory', 'OLDER'), { ...sku('OLDER', 4), revision: 1 });
  create.set(fs.doc(clientStore, 'clinics', clinicId, 'auditHeads', 'inventory_OLDER'), createAudit);
  create.set(fs.doc(clientStore, 'clinics', clinicId, 'auditEvents', createAudit.eventId), createAudit);
  await assert.rejects(create.commit(), { code: 'permission-denied' });

  const medRef = fs.doc(clientStore, 'clinics', clinicId, 'inventory', 'MED');
  assert.equal((await fs.getDocsFromServer(fs.collection(medRef, 'lots'))).size, 3);
  await assert.rejects(fs.setDoc(fs.doc(medRef, 'lots', 'invented'), { remaining: 500 }), { code: 'permission-denied' });
  const oldClient = fs.writeBatch(clientStore);
  const med = await read(item('MED'));
  const audit = { actorUid: user.uid, action: 'update', entityType: 'inventory', entityId: 'MED',
    time: fs.serverTimestamp(), seq: med.revision + 1, eventId: 'legacy-stock-write' };
  oldClient.set(medRef, { ...med, stock: med.stock - 1, revision: med.revision + 1 });
  oldClient.set(fs.doc(clientStore, 'clinics', clinicId, 'auditHeads', 'inventory_MED'), audit);
  oldClient.set(fs.doc(clientStore, 'clinics', clinicId, 'auditEvents', audit.eventId), audit);
  await assert.rejects(oldClient.commit(), { code: 'permission-denied' });
  assert.equal((await read(item('MED'))).stock, 6);

  await t.test('explicitly dated CSV starting stock participates in FEFO', async () => {
    await patient('dated').set({ name: 'Fixture', balance: 0 });
    await ok({ action: 'catalog-create', item: sku('DATED', 1, { expiryDate: '2080-01-01' }), batchId });
    await ok(receive('DATED', 1, 'dated-later', 1, '2090-01-01'));
    await ok(charge('dated', 'dated-sale', 'DATED', 2, 1));
    assert.equal((await read(item('DATED').collection('lots').doc('opening'))).remaining, 0);
    assert.equal((await read(item('DATED').collection('lots').doc('receipt-dated-later'))).remaining, 1);

    await patient('dated-compat').set({ name: 'Fixture', balance: 0 });
    await item('DATED-COMPAT').set(sku('DATED-COMPAT', 2, { inventoryLotVersion: 1, expiryDate: '2080-01-01' }));
    await item('DATED-COMPAT').collection('lots').doc('opening').set({
      remaining: 1, received: 1, expiry: { kind: 'unknown' }, legacyExpiry: '2080-01-01', receivedAtMs: 0,
    });
    await item('DATED-COMPAT').collection('lots').doc('later').set({
      remaining: 1, received: 1, expiry: { kind: 'dated', date: '2090-01-01' }, receivedAtMs: 1,
    });
    await clinic.collection('inventoryLotOperations').doc('catalog:DATED-COMPAT').set({ kind: 'catalog-create' });
    await ok(charge('dated-compat', 'dated-compat-sale', 'DATED-COMPAT', 0, 1));
    assert.equal((await read(item('DATED-COMPAT').collection('lots').doc('opening'))).remaining, 0);
  });

  await t.test('reconciliation repairs drift atomically and requires a member and a reason', async () => {
    await item('DRIFT').set(sku('DRIFT', 4, { inventoryLotVersion: 1 }));
    const lot = item('DRIFT').collection('lots').doc('opening');
    await lot.set({ id: 'opening', received: 3, remaining: 3, expiry: { kind: 'none' }, receivedAtMs: 0 });
    const repair = { action: 'stock', change: { kind: 'reconcile', operationId: 'fix-drift', itemCode: 'DRIFT',
      expectedRevision: 0, lotId: 'opening', quantity: 2, expiry: { kind: 'none' }, held: false, reason: 'Counted two on shelf' } };
    assert.equal((await request(repair, outsiderToken)).status, 409);
    assert.equal((await request({ ...repair, change: { ...repair.change, reason: ' ' } })).status, 409);
    assert.equal((await request(receive('DRIFT', 0, 'drift-receipt', 1))).status, 409);
    await ok(repair);
    await ok(repair);
    assert.equal((await read(item('DRIFT'))).stock, 2);
    assert.equal((await read(item('DRIFT'))).revision, 1);
    const audit = await read(clinic.collection('inventoryLotOperations').doc('fix-drift'));
    assert.equal(audit.previousStock, 4);
    assert.equal(audit.previousLot.remaining, 3);
    assert.equal(audit.input.reason, 'Counted two on shelf');

    await item('CORRUPT').set(sku('CORRUPT', 1, { inventoryLotVersion: 1 }));
    await item('CORRUPT').collection('lots').doc('good').set({ received: 1, remaining: 1, expiry: { kind: 'none' }, receivedAtMs: 0 });
    await item('CORRUPT').collection('lots').doc('bad').set({ received: 1, expiry: { kind: 'none' }, receivedAtMs: 0 });
    await patient('corrupt').set({ name: 'Fixture', balance: 0 });
    assert.equal((await request(charge('corrupt', 'no-corrupt-sale', 'CORRUPT', 0, 1))).status, 409);
    assert.equal((await read(item('CORRUPT'))).stock, 1);
  });

  await t.test('a deleted legacy SKU recovers as held, retired inventory with its audit chain intact', async () => {
    await item('RETIRED').set(sku('RETIRED', 0));
    await visit('legacy-return').set({ patientId: 'c', status: 'Completed',
      treatments: [{ itemCode: 'RETIRED', itemName: 'Old product', category: 'Medicine', quantity: 1 }],
      stockMoves: [{ itemCode: 'RETIRED', quantity: 1 }] });
    const deletion = fs.writeBatch(clientStore);
    const tombstone = { ...audit, action: 'delete', entityId: 'RETIRED', eventId: 'legacy-sku-delete', seq: 1 };
    deletion.delete(fs.doc(clientStore, 'clinics', clinicId, 'inventory', 'RETIRED'));
    deletion.set(fs.doc(clientStore, 'clinics', clinicId, 'auditHeads', 'inventory_RETIRED'), tombstone);
    deletion.set(fs.doc(clientStore, 'clinics', clinicId, 'auditEvents', tombstone.eventId), tombstone);
    await deletion.commit();
    const recreate = { action: 'catalog-create', item: sku('RETIRED', 1, { itemName: 'Different product' }) };
    assert.equal((await request(recreate)).status, 409);
    const returned = { action: 'visit-return', patientId: 'c', visitId: 'legacy-return', expectedRevision: 0 };
    await ok(returned);
    await ok(returned);
    const retired = await read(item('RETIRED'));
    assert.equal(retired.inventoryRetired, true);
    assert.equal(retired.itemName, 'Old product');
    assert.equal(retired.stock, 1);
    assert.equal(retired.revision, 2);
    assert.equal((await read(clinic.collection('auditHeads').doc('inventory_RETIRED'))).seq, 2);
    const [held] = (await item('RETIRED').collection('lots').get()).docs;
    assert.equal(held.data().held, true);
    assert.equal((await request(receive('RETIRED', 2, 'cannot-receive', 1))).status, 409);
    assert.equal((await request(charge('dated', 'cannot-sell', 'RETIRED', 2, 1, 1))).status, 409);
    const release = { action: 'stock', change: { kind: 'reconcile', operationId: 'cannot-release', itemCode: 'RETIRED',
      expectedRevision: 2, lotId: held.id, quantity: 1, expiry: { kind: 'none' }, held: false, reason: 'Attempt to release hold' } };
    assert.equal((await request(release)).status, 409);
    assert.equal((await request(recreate)).status, 409);
    const directEdit = fs.writeBatch(clientStore);
    const editAudit = { ...audit, entityId: 'RETIRED', eventId: 'retired-catalog-edit', seq: 3 };
    directEdit.set(fs.doc(clientStore, 'clinics', clinicId, 'inventory', 'RETIRED'), {
      ...retired, inventoryRetired: false, itemName: 'Different product', revision: 3,
    });
    directEdit.set(fs.doc(clientStore, 'clinics', clinicId, 'auditHeads', 'inventory_RETIRED'), editAudit);
    directEdit.set(fs.doc(clientStore, 'clinics', clinicId, 'auditEvents', editAudit.eventId), editAudit);
    await assert.rejects(directEdit.commit(), { code: 'permission-denied' });
  });

  await t.test('standalone returns restore paid and financially reversed sales without touching billing', async () => {
    await item('PAID').set(sku('PAID', 3));
    await patient('paid').set({ name: 'Fixture', balance: 0 });
    await ok(charge('paid', 'paid-sale', 'PAID', 0, 1));
    const paid = await read(patient('paid'));
    await patient('paid').update({ billing: { ...paid.billing, balanceMinor: 0, seq: 2, lastEntryId: 'posted-payment' } });
    const standalone = (patientId, originalEntryId) => ({ action: 'billing-return', patientId, originalEntryId, reason: 'All units returned' });
    assert.equal((await request(standalone('paid', 'paid-sale'), outsiderToken)).status, 409);
    assert.equal((await request(standalone('c', 'paid-sale'))).status, 409);
    const marker = fs.doc(clientStore, 'clinics', clinicId, 'billingStockReturns', 'paid-sale');
    await assert.rejects(fs.setDoc(marker, { patientId: 'paid' }), { code: 'permission-denied' });
    await ok(standalone('paid', 'paid-sale'));
    await ok(standalone('paid', 'paid-sale'));
    assert.equal((await read(item('PAID'))).stock, 3);
    assert.equal((await read(patient('paid'))).billing.lastEntryId, 'posted-payment');
    assert.equal((await entry('reverse_paid-sale').get()).exists, false);
    assert.equal((await fs.getDocFromServer(marker)).data().reason, 'All units returned');

    await patient('finance-only').set({ name: 'Fixture', balance: 0 });
    await ok(charge('finance-only', 'finance-only-sale', 'PAID', 2, 1));
    const original = await read(entry('finance-only-sale'));
    await entry('reverse_finance-only-sale').set({ ...original, kind: 'reversal', originalEntryId: 'finance-only-sale',
      returnStock: false, stockMoves: [], seq: 2, balanceAfterMinor: 0 });
    await ok(standalone('finance-only', 'finance-only-sale'));
    assert.equal((await read(item('PAID'))).stock, 3);
  });

  await t.test('standalone and combined reversals share exactly-once stock protection', async () => {
    await item('RACE').set(sku('RACE', 2));
    await patient('race').set({ name: 'Fixture', balance: 0 });
    await ok(charge('race', 'return-race', 'RACE', 0, 1));
    const direct = { action: 'billing-return', patientId: 'race', originalEntryId: 'return-race', reason: 'Returned to clinic' };
    const combined = { action: 'billing', operation: { clinicId, patientId: 'race', operationId: 'reverse_return-race',
      expectedPatientRevision: 1, draft: { kind: 'reversal', originalEntryId: 'return-race',
        reason: 'Reverse and return', returnStock: true, expectedStockRevisions: { RACE: 1 } } } };
    const unreviewed = { ...combined, operation: { ...combined.operation,
      draft: { ...combined.operation.draft, expectedStockRevisions: null } } };
    assert.equal((await request(unreviewed)).status, 409);
    assert.equal((await read(item('RACE'))).stock, 1);
    const results = await Promise.all([request(direct), request(combined)]);
    assert.deepEqual(results.map(result => result.status), [200, 200], JSON.stringify(results));
    await ok(direct);
    await ok(combined);
    assert.equal((await read(item('RACE'))).stock, 2);
    assert.equal((await read(item('RACE'))).revision, 2);
    assert.equal((await read(patient('race'))).billing.balanceMinor, 0);
    assert.equal((await read(entry('reverse_return-race'))).kind, 'reversal');
  });

  await t.test('batch edits reuse reconciliation and only unused, verified receipts can be deleted', async () => {
    await item('EDIT').set(sku('EDIT', 0));
    await patient('edit').set({ id: 'edit', name: 'Fixture patient', balance: 0 });
    await ok(receive('EDIT', 0, 'edit-first', 2, '2090-03-01'));
    await ok(receive('EDIT', 1, 'edit-second', 2, '2090-02-01'));
    const edit = { action: 'stock', change: { kind: 'reconcile', itemCode: 'EDIT', expectedRevision: 2,
      operationId: 'edit-fields', lotId: 'receipt-edit-first', name: 'Corrected delivery', purchasedOn: '2026-11-25',
      quantity: 3, expiry: { kind: 'dated', date: '2090-01-01' }, held: false, reason: 'Correct receipt details' } };
    const edited = await ok(edit);
    const lot = edited.lots.find(row => row.id === 'receipt-edit-first');
    assert.equal(lot.name, 'Corrected delivery');
    assert.equal(lot.purchasedOn, '2026-11-25');
    assert.equal(lot.received, 2);
    assert.equal(edited.item.stock, 5);
    await ok(charge('edit', 'edit-sale', 'EDIT', 3, 1));
    assert.deepEqual((await read(entry('edit-sale'))).lotMovements[0].allocations, [{ lotId: lot.id, quantity: 1 }]);
    await ok({ action: 'billing-return', patientId: 'edit', originalEntryId: 'edit-sale', reason: 'Returned unit' });

    const remove = (id, expectedRevision, operationId) => ({ action: 'stock', change: {
      kind: 'delete', itemCode: 'EDIT', expectedRevision, operationId, lotId: id, reason: 'Entered in error',
    } });
    assert.equal((await request(remove(lot.id, 5, 'delete-used'))).status, 409);
    assert.equal((await request(remove('opening', 5, 'delete-opening'))).status, 409);
    const deletion = remove('receipt-edit-second', 5, 'delete-unused');
    assert.equal((await request(deletion, outsiderToken)).status, 409);
    assert.equal((await request(remove('receipt-edit-second', 4, 'delete-stale'))).status, 409);
    const deleted = await ok(deletion);
    assert.equal(deleted.item.stock, 3);
    assert.equal(deleted.lots.some(row => row.id === 'receipt-edit-second'), false);
    assert.equal((await ok(deletion)).item.revision, 6);
    assert.equal((await read(clinic.collection('inventoryLotOperations').doc('delete-unused'))).previousLot.remaining, 2);
    assert.equal((await read(clinic.collection('auditHeads').doc('inventory_EDIT'))).seq, 6);
  });

  await t.test('measure concurrent dispensing as depleted lot history grows', { skip: process.env.INVENTORY_LOT_MEASURE !== '1' }, async t => {
    for (const depleted of [0, 2500]) {
      const code = `MEASURE-${depleted}`;
      await item(code).set(sku(code, 24, { inventoryLotVersion: 1 }));
      const writer = store.bulkWriter();
      const lots = item(code).collection('lots');
      const writes = Array.from({ length: depleted + 12 }, (_, index) =>
        writer.set(lots.doc(`lot-${index}`), { received: 2, remaining: index < depleted ? 0 : 2,
          expiry: { kind: 'none' }, receivedAtMs: index }));
      await writer.close();
      await Promise.all(writes);

      const timed = async index => {
        const start = performance.now();
        const result = await request({ action: 'visit', draft: { ...draft, patientId: 'c',
          operationId: `measure-${depleted}-${index}`, treatments: [treatment(code, 1)] } });
        return { ...result, ms: Math.round(performance.now() - start) };
      };
      assert.equal((await timed(0)).status, 200);
      const measurements = [];
      for (let wave = 0; wave < 3; wave++) {
        measurements.push(...await Promise.all(Array.from({ length: 4 }, (_, index) => timed(wave * 4 + index + 1))));
      }
      const times = measurements.map(row => row.ms).sort((a, b) => a - b);
      const statuses = measurements.map(row => row.status);
      t.diagnostic(JSON.stringify({ depleted, stocked: 12, concurrency: 4, samples: times.length,
        medianMs: (times[5] + times[6]) / 2, p95Ms: times[Math.ceil(times.length * 0.95) - 1], statuses }));
      assert.ok(statuses.every(status => status === 200), JSON.stringify(measurements));
      assert.equal((await read(item(code))).stock, 11);
    }
  });
});
