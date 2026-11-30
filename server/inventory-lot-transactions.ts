import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { ClinicalConflictError, prepareClinicalWrites } from '@/lib/clinical-mutations';
import { operationFingerprint } from '@/lib/billing';
import { consultationFromDocument } from '@/lib/clinic-pages';
import { inventoryValidationError } from '@/lib/record-validation';
import { isStockedCategory, manilaStockDay } from '@/lib/stock-alert-values';
import { allocateLots, legacyOpeningLot, lotDate, StockAvailabilityError, summarizeLots, type InventoryLot, type LotAllocation, type LotExpiry } from '@/lib/inventory-lots';
import type { InventoryLotChange, LotCommit, LotMovement } from '@/lib/inventory-lot-contract';
import type { InventoryItem } from '@/types';
import { adminFirestore, adminTransaction, browserTransaction } from './inventory-lot-firestore';

export const validSegment = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && !value.includes('/') && value !== '.' && value !== '..';

const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
const roles = ['owner', 'editor', 'member', 'viewer'];

function readExpiry(expiry: LotExpiry): LotExpiry {
  if (expiry?.kind === 'unknown' || expiry?.kind === 'none') return { kind: expiry.kind };
  if (expiry?.kind === 'dated' && lotDate(expiry.date)) return { kind: 'dated', date: expiry.date };
  throw new Error('Choose a valid expiry date, unknown, or no expiry.');
}

export function lotTransactions(db: Firestore, clinicId: string, uid: string, now = () => Date.now()) {
  if (!validSegment(clinicId) || clinicId === 'demo-clinic' || !validSegment(uid)) throw new Error('Choose an online clinic.');
  const clinic = db.doc(`clinics/${clinicId}`);
  const itemRef = (itemCode: string) => clinic.collection('inventory').doc(itemCode);
  const readTimes = new WeakMap<Transaction, number>();
  const transactionTime = (tx: Transaction) => readTimes.get(tx) ?? now();
  const today = (tx: Transaction) => manilaStockDay(new Date(transactionTime(tx)));

  async function authorize(tx: Transaction) {
    const [settings, member] = await tx.getAll(clinic, clinic.collection('members').doc(uid));
    if (!roles.includes(member.get('role')) || settings.get('inventoryLotsEnabled') !== true) {
      throw new Error('Inventory lot operations are unavailable in this clinic.');
    }
    readTimes.set(tx, settings.readTime.toMillis());
  }

  async function listed(tx: Transaction, itemCode: string, item: DocumentData) {
    const snapshot = await tx.get(itemRef(itemCode).collection('lots'));
    const lots = snapshot.docs.map(row => ({ ...row.data(), id: row.id }) as InventoryLot);
    if (summarizeLots(lots).stock !== item.stock) throw new Error('The inventory total needs reconciliation.');
    return lots;
  }

  function prepare(tx: Transaction, itemCode: string, item: DocumentData, lots: InventoryLot[], changed: InventoryLot[]) {
    const summary = summarizeLots(lots);
    const updated = { ...item, inventoryLotVersion: 1, ...summary };
    if (!summary.expiryDate) delete updated.expiryDate;
    return {
      item: updated,
      stage() {
        for (const lot of changed) tx.set(itemRef(itemCode).collection('lots').doc(lot.id), lot);
      },
    };
  }

  async function move(tx: Transaction, itemCode: string, item: DocumentData, delta: number, original?: LotMovement) {
    if (!validSegment(itemCode) || !isStockedCategory(item.category) || !Number.isSafeInteger(delta) || delta === 0
      || !whole(item.stock) || !whole(item.stock + delta)) throw new ClinicalConflictError();
    const day = today(tx);
    const opening = item.inventoryLotVersion === 1 ? [] : [legacyOpeningLot({ stock: item.stock, expiryDate: item.expiryDate }, day)];
    const lots = opening.length ? [...opening] : await listed(tx, itemCode, item);
    const changed = [...opening];
    let allocations: LotAllocation[];
    if (delta < 0) {
      allocations = allocateLots(lots, -delta, day);
    } else if (original?.allocations.length) {
      allocations = original.allocations;
      if (allocations.reduce((sum, allocation) => sum + allocation.quantity, 0) !== delta) throw new ClinicalConflictError();
    } else {
      // A pre-lot dispense cannot be attributed to any known delivery.
      const lotId = `return-${itemRef(itemCode).collection('lots').doc().id}`;
      allocations = [{ lotId, quantity: delta }];
      lots.push({ id: lotId, expiry: { kind: 'unknown' }, held: true, received: delta, remaining: 0, receivedAtMs: transactionTime(tx) });
    }
    for (const allocation of allocations) {
      const lot = lots.find(row => row.id === allocation.lotId);
      if (!lot || !whole(allocation.quantity) || allocation.quantity === 0) throw new ClinicalConflictError();
      lot.remaining += Math.sign(delta) * allocation.quantity;
      if (delta > 0 && ((lot.expiry.kind === 'dated' && lot.expiry.date < day) || (lot.legacyExpiry && lot.legacyExpiry < day))) {
        lot.held = true;
      }
      changed.push(lot);
    }
    return { ...prepare(tx, itemCode, item, lots, changed), allocations };
  }

  async function change(input: InventoryLotChange): Promise<LotCommit> {
    if (!validSegment(input.itemCode) || !/^[A-Za-z0-9-]{1,100}$/.test(input.operationId)
      || !whole(input.expectedRevision) || !whole(input.quantity)) throw new Error('Review the stock change and try again.');
    const expiry = readExpiry(input.expiry);
    const fingerprint = await operationFingerprint(input);
    return db.runTransaction(async tx => {
      await authorize(tx);
      const operation = clinic.collection('inventoryLotOperations').doc(input.operationId);
      const [previous, snapshot] = await tx.getAll(operation, itemRef(input.itemCode));
      const item = snapshot.data();
      if (!item || !isStockedCategory(item.category)) throw new Error('Choose a stocked item.');
      if (previous.exists) {
        if (previous.get('uid') !== uid || previous.get('fingerprint') !== fingerprint) throw new ClinicalConflictError();
        return { item, lots: await listed(tx, input.itemCode, item) };
      }
      const revision = item.revision ?? 0;
      if (revision !== input.expectedRevision) throw new ClinicalConflictError();
      const migrated = item.inventoryLotVersion === 1;
      const fractionalCorrection = !migrated && !whole(item.stock) && input.kind === 'reconcile' && input.lotId === 'opening';
      const lots = migrated ? await listed(tx, input.itemCode, item)
        : [legacyOpeningLot({ stock: fractionalCorrection ? input.quantity : item.stock, expiryDate: item.expiryDate }, today(tx))];
      const changed = migrated ? [] : [...lots];
      let previousLot: InventoryLot | undefined;
      if (input.kind === 'receive') {
        if (!input.quantity || (input.purchasedOn !== undefined && !lotDate(input.purchasedOn))) throw new Error('Enter a positive quantity and a valid purchase date.');
        const lot: InventoryLot = { id: `receipt-${input.operationId}`, received: input.quantity, remaining: input.quantity,
          receivedAtMs: transactionTime(tx), expiry, ...(input.purchasedOn ? { purchasedOn: input.purchasedOn } : {}) };
        changed.push(lot);
        lots.push(lot);
      } else if (input.kind === 'reconcile') {
        if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500 || typeof input.held !== 'boolean') {
          throw new Error('Enter a reason of up to 500 characters.');
        }
        const lot = lots.find(row => row.id === input.lotId);
        if (!lot) throw new ClinicalConflictError();
        if (!fractionalCorrection) previousLot = { ...lot };
        lot.remaining = input.quantity;
        lot.expiry = expiry;
        lot.held = input.held;
        delete lot.legacyExpiry;
        changed.push(lot);
      } else {
        throw new Error('Unknown inventory operation.');
      }
      const updated = prepare(tx, input.itemCode, item, lots, changed);
      const adapter = adminFirestore(db);
      const stage = await prepareClinicalWrites(adapter.db, adapter.fs, browserTransaction(tx), [
        { clinicId, collection: 'inventory', id: input.itemCode, expectedRevision: revision, action: 'save', data: updated.item },
      ]);
      stage(uid);
      updated.stage();
      tx.create(operation, { uid, fingerprint, input, previousStock: item.stock,
        ...(previousLot ? { previousLot } : {}), recordedAt: FieldValue.serverTimestamp() });
      return { item: { ...updated.item, revision: revision + 1 }, lots };
    });
  }

  async function createCatalogItem(input: InventoryItem, batchId?: string) {
    if (!validSegment(input?.itemCode) || typeof input.itemName !== 'string' || !isStockedCategory(input.category)
      || !whole(input.stock) || input.stock === 0
      || (batchId !== undefined && (typeof batchId !== 'string'
        || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(batchId)))) {
      throw new Error('Enter a valid catalog item with a whole starting quantity.');
    }
    const { itemCode, itemName, category, stock, expiryDate, buyingPrice, sellingPrice, threshold } = input;
    const item: InventoryItem = { itemCode, itemName, category, stock, buyingPrice, sellingPrice, threshold,
      ...(expiryDate !== undefined ? { expiryDate } : {}) };
    const invalid = inventoryValidationError(item);
    if (invalid) throw new Error(invalid);
    const fingerprint = await operationFingerprint({ item, batchId });
    return db.runTransaction(async tx => {
      await authorize(tx);
      const operation = clinic.collection('inventoryLotOperations').doc(`catalog:${itemCode}`);
      const previous = await tx.get(operation);
      if (previous.exists) {
        if (previous.get('uid') !== uid || previous.get('fingerprint') !== fingerprint) throw new ClinicalConflictError();
        return { revision: 1 };
      }
      const opening = legacyOpeningLot(item, today(tx));
      const updated = prepare(tx, itemCode, item, [opening], [opening]);
      const adapter = adminFirestore(db);
      const stage = await prepareClinicalWrites(adapter.db, adapter.fs, browserTransaction(tx), [
        { clinicId, collection: 'inventory', id: itemCode, expectedRevision: null, action: 'save',
          data: updated.item, ...(batchId ? { inventoryImportBatchId: batchId } : {}) },
      ]);
      stage(uid);
      updated.stage();
      tx.create(operation, { uid, fingerprint, itemCode, kind: 'catalog-create', recordedAt: FieldValue.serverTimestamp() });
      return { revision: 1 };
    });
  }

  async function returnVisit(patientId: string, visitId: string, expectedRevision: number) {
    if (!validSegment(patientId) || !validSegment(visitId) || !whole(expectedRevision)) throw new Error('Review the visit before returning stock.');
    const visitRef = clinic.collection('consultations').doc(visitId);
    await db.runTransaction(async tx => {
      await authorize(tx);
      const visit = (await tx.get(visitRef)).data();
      if (!visit || visit.patientId !== patientId || visit.status !== 'Completed' || !visit.stockMoves?.length) {
        throw new Error('This visit has no recorded dispense to return.');
      }
      if (visit.stockReturnedAt) return;
      if ((visit.revision ?? 0) !== expectedRevision) throw new ClinicalConflictError();
      const writes: Parameters<typeof prepareClinicalWrites>[3] = [];
      const stockReturnLotMovements: LotMovement[] = [];
      const prepared = [];
      for (const { itemCode, quantity } of visit.stockMoves) {
        if (!validSegment(itemCode) || !whole(quantity) || quantity === 0) throw new ClinicalConflictError();
        const item = (await tx.get(itemRef(itemCode))).data();
        if (!item) throw new ClinicalConflictError();
        const original = (visit.lotMovements as LotMovement[] | undefined)?.find(entry => entry.itemCode === itemCode);
        const returned = await move(tx, itemCode, item, quantity, original);
        prepared.push(returned);
        stockReturnLotMovements.push({ itemCode, allocations: returned.allocations });
        writes.push({ clinicId, collection: 'inventory', id: itemCode, expectedRevision: item.revision ?? 0, action: 'save', data: returned.item });
      }
      writes.push({ clinicId, collection: 'consultations', id: visitId, expectedRevision, action: 'save',
        data: { ...visit, stockReturnedAt: FieldValue.serverTimestamp(), stockReturnedBy: uid, stockReturnLotMovements } });
      const adapter = adminFirestore(db);
      const stage = await prepareClinicalWrites(adapter.db, adapter.fs, browserTransaction(tx), writes);
      stage(uid);
      for (const returned of prepared) returned.stage();
    });
    const saved = (await visitRef.get()).data();
    if (!saved?.stockReturnedAt) throw new Error('The return could not be confirmed. Retry the same visit.');
    return consultationFromDocument(visitId, saved);
  }

  return {
    change, createCatalogItem, returnVisit,
    trusted: {
      authorize: (tx: Parameters<typeof adminTransaction>[0]) => authorize(adminTransaction(tx)),
      now: (tx: Parameters<typeof adminTransaction>[0]) => transactionTime(adminTransaction(tx)),
      validateBalance(item: DocumentData) {
        if (isStockedCategory(item.category) && !whole(item.stock)) {
          throw new StockAvailabilityError('Reconcile the existing stock to a whole quantity before dispensing.');
        }
      },
      createVisitCharge: (tx: Parameters<typeof adminTransaction>[0], id: string, data: DocumentData) => {
        adminTransaction(tx).create(clinic.collection('billingEntries').doc(id), data);
      },
      move: (tx: Parameters<typeof adminTransaction>[0], itemCode: string, item: DocumentData, delta: number, original?: LotMovement) =>
        move(adminTransaction(tx), itemCode, item, delta, original),
    },
  };
}
