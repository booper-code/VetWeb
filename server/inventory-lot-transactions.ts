import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { ClinicalConflictError, prepareClinicalWrites, type ClinicalMutation } from '@/lib/clinical-mutations';
import { operationFingerprint } from '@/lib/billing';
import type { BillingStockMove } from '@/lib/billing-values';
import { consultationFromDocument } from '@/lib/clinic-pages';
import { inventoryValidationError } from '@/lib/record-validation';
import { isStockedCategory, manilaStockDay } from '@/lib/stock-alert-values';
import { allocateLots, confirmStartingLotExpiry, legacyOpeningLot, lotDate, StockAvailabilityError, summarizeLots, type InventoryLot, type LotAllocation, type LotExpiry } from '@/lib/inventory-lots';
import type { InventoryLotChange, LotCommit, LotMovement, PreparedLotMove, PreparedStockReturn } from '@/lib/inventory-lot-contract';
import type { InventoryItem } from '@/types';
import { adminFirestore, adminTransaction, browserTransaction } from './inventory-lot-firestore';

export const validSegment = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && !value.includes('/') && value !== '.' && value !== '..';

const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
const roles = ['owner', 'editor', 'member', 'viewer'];
const operationPattern = /^[A-Za-z0-9-]{1,100}$/;

class InventoryAccessError extends Error {
  name = 'InventoryAccessError';
}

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
      throw new InventoryAccessError('Inventory lot operations are unavailable in this clinic.');
    }
    readTimes.set(tx, settings.readTime.toMillis());
  }

  async function listed(tx: Transaction, itemCode: string, item: DocumentData, checkBalance: boolean, dispensing = false) {
    const collection = itemRef(itemCode).collection('lots');
    // Depleted lots cannot affect allocation or totals. Retain nonzero invalid
    // balances in the query so the usual reconciliation check can reject them.
    const snapshot = await tx.get(dispensing ? collection.where('remaining', '!=', 0) : collection);
    const lots = snapshot.docs.map(row => ({ ...row.data(), id: row.id }) as InventoryLot);
    if (checkBalance && summarizeLots(lots).stock !== item.stock) throw new Error('The inventory total needs reconciliation.');
    // The first trusted catalog writer stored explicit starting expiry as a legacy warning.
    const opening = lots.findIndex(lot => lot.id === 'opening' && lot.expiry.kind === 'unknown' && lotDate(lot.legacyExpiry));
    if (opening >= 0 && (await tx.get(clinic.collection('inventoryLotOperations').doc(`catalog:${itemCode}`))).exists) {
      lots[opening] = confirmStartingLotExpiry(lots[opening]);
    }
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
    if (delta < 0 && item.inventoryRetired === true) throw new StockAvailabilityError('This item is retired and cannot be dispensed.');
    const day = today(tx);
    const opening = item.inventoryLotVersion === 1 ? [] : [legacyOpeningLot({ stock: item.stock, expiryDate: item.expiryDate }, day)];
    const certificate = delta < 0 && !opening.length ? clinic.collection('inventoryLotOperations').doc(`balance-checked:${itemCode}`) : null;
    // Existing lots must pass a full validation once. Only trusted writers can
    // change balances thereafter; all write paths validate the resulting totals.
    const validated = certificate !== null && (await tx.get(certificate)).exists;
    const lots = opening.length ? [...opening] : await listed(tx, itemCode, item, true, validated);
    const changed = [...opening];
    let allocations: LotAllocation[];
    if (delta < 0) {
      allocations = allocateLots(lots, -delta, day);
    } else if (item.inventoryRetired !== true && original?.allocations.length) {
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
      delete lot.deletable;
      if (delta > 0 && ((lot.expiry.kind === 'dated' && lot.expiry.date < day) || (lot.legacyExpiry && lot.legacyExpiry < day))) {
        lot.held = true;
      }
      changed.push(lot);
    }
    const updated = prepare(tx, itemCode, item, lots, changed);
    return { ...updated, allocations, stage() {
      updated.stage();
      if (certificate && !validated) {
        tx.create(certificate, { kind: 'lot-balance-validated', itemCode, uid, recordedAt: FieldValue.serverTimestamp() });
      }
    } };
  }

  async function change(input: InventoryLotChange): Promise<LotCommit> {
    if (!validSegment(input.itemCode) || !operationPattern.test(input.operationId)
      || !whole(input.expectedRevision)) throw new Error('Review the stock change and try again.');
    if (input.kind !== 'receive' && input.kind !== 'reconcile' && input.kind !== 'delete') throw new Error('Unknown inventory operation.');
    if (input.kind !== 'delete' && !whole(input.quantity)) throw new Error('Review the stock change and try again.');
    if (input.kind !== 'receive' && (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500)) {
      throw new Error('Enter a reason of up to 500 characters.');
    }
    const fingerprint = await operationFingerprint(input);
    return db.runTransaction(async tx => {
      await authorize(tx);
      const operation = clinic.collection('inventoryLotOperations').doc(input.operationId);
      const [previous, snapshot] = await tx.getAll(operation, itemRef(input.itemCode));
      const item = snapshot.data();
      if (!item || !isStockedCategory(item.category)) throw new Error('Choose a stocked item.');
      if (previous.exists) {
        if (previous.get('uid') !== uid || previous.get('fingerprint') !== fingerprint) throw new ClinicalConflictError();
        return { item, lots: await listed(tx, input.itemCode, item, false) };
      }
      const revision = item.revision ?? 0;
      if (revision !== input.expectedRevision) throw new ClinicalConflictError();
      const migrated = item.inventoryLotVersion === 1;
      const fractionalCorrection = !migrated && !whole(item.stock) && input.kind === 'reconcile' && input.lotId === 'opening';
      const lots = migrated ? await listed(tx, input.itemCode, item, input.kind !== 'reconcile')
        : [legacyOpeningLot({ stock: fractionalCorrection ? input.quantity : item.stock, expiryDate: item.expiryDate }, today(tx))];
      const changed = migrated ? [] : [...lots];
      let previousLot: InventoryLot | undefined;
      if (input.kind === 'receive') {
        if (item.inventoryRetired === true) throw new Error('Retired items cannot receive ordinary stock.');
        if (!input.quantity || (input.purchasedOn !== undefined && !lotDate(input.purchasedOn))) throw new Error('Enter a positive quantity and a valid purchase date.');
        const lot: InventoryLot = { id: `receipt-${input.operationId}`, received: input.quantity, remaining: input.quantity,
          receivedAtMs: transactionTime(tx), expiry: readExpiry(input.expiry), deletable: true,
          ...(input.purchasedOn ? { purchasedOn: input.purchasedOn } : {}) };
        changed.push(lot);
        lots.push(lot);
      } else {
        const index = lots.findIndex(row => row.id === input.lotId);
        const lot = lots[index];
        if (!lot) throw new ClinicalConflictError();
        if (!fractionalCorrection) previousLot = { ...lot };
        if (input.kind === 'delete') {
          if (!migrated || item.inventoryRetired === true || !lot.id.startsWith('receipt-') || lot.deletable !== true) {
            throw new Error('This batch cannot be deleted. Record a counted adjustment to preserve its history.');
          }
          lots.splice(index, 1);
        } else {
          if (typeof input.held !== 'boolean') throw new Error('Review the batch hold status.');
          if (item.inventoryRetired === true && !input.held) throw new Error('Retired stock must remain on hold.');
          if (input.name !== undefined && (typeof input.name !== 'string' || input.name.trim().length > 100)) {
            throw new Error('Enter a batch name of up to 100 characters.');
          }
          if (input.purchasedOn !== undefined && input.purchasedOn !== null && !lotDate(input.purchasedOn)) {
            throw new Error('Enter a valid purchase date.');
          }
          if (input.name !== undefined) {
            const name = input.name.trim();
            if (name) lot.name = name;
            else delete lot.name;
          }
          if (input.purchasedOn === null) delete lot.purchasedOn;
          else if (input.purchasedOn !== undefined) lot.purchasedOn = input.purchasedOn;
          lot.remaining = input.quantity;
          lot.expiry = readExpiry(input.expiry);
          lot.held = input.held;
          // Keep an unresolved legacy warning during metadata edits; older reconciliation
          // requests retain their original semantics.
          if (lot.expiry.kind !== 'unknown' || (input.name === undefined && input.purchasedOn === undefined)) delete lot.legacyExpiry;
          changed.push(lot);
        }
      }
      const updated = prepare(tx, input.itemCode, item, lots, changed);
      const adapter = adminFirestore(db);
      const stage = await prepareClinicalWrites(adapter.db, adapter.fs, browserTransaction(tx), [
        { clinicId, collection: 'inventory', id: input.itemCode, expectedRevision: revision, action: 'save', data: updated.item },
      ]);
      stage(uid);
      updated.stage();
      if (input.kind === 'delete') tx.delete(itemRef(input.itemCode).collection('lots').doc(input.lotId));
      tx.create(operation, { uid, fingerprint, input, previousStock: item.stock ?? null,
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
      const opening: InventoryLot = {
        id: 'opening', received: stock, remaining: stock, receivedAtMs: transactionTime(tx),
        expiry: expiryDate ? { kind: 'dated', date: expiryDate } : { kind: 'unknown' },
      };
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

  async function prepareReturnItem(tx: Transaction, itemCode: string, quantity: number,
    original: LotMovement | undefined, lines: DocumentData[] | undefined, reviewedRevisions?: Record<string, unknown>) {
    if (!validSegment(itemCode) || !whole(quantity) || quantity === 0) throw new ClinicalConflictError();
    const stored = (await tx.get(itemRef(itemCode))).data();
    if (reviewedRevisions) {
      const expected = reviewedRevisions[itemCode];
      if (!Object.hasOwn(reviewedRevisions, itemCode)
        || (stored ? !Number.isSafeInteger(expected) || expected !== (stored.revision ?? 0) : expected !== null)) {
        throw new ClinicalConflictError();
      }
    }
    const historic = !stored && Array.isArray(lines) ? lines.find(line => line?.itemCode === itemCode) : undefined;
    const item = stored ?? {
      itemCode, itemName: typeof historic?.itemName === 'string' && historic.itemName.trim() ? historic.itemName.slice(0, 200) : itemCode,
      category: historic?.category === 'Supplies' ? 'Supplies' : 'Medicine',
      stock: 0, buyingPrice: 0, sellingPrice: 0, threshold: 0,
      inventoryRetired: true, inventoryLotVersion: 1,
    };
    const returned = await move(tx, itemCode, item, quantity, original);
    const write: ClinicalMutation = {
      clinicId, collection: 'inventory', id: itemCode, action: 'save', data: returned.item,
      expectedRevision: stored ? stored.revision ?? 0 : null,
      ...(!stored ? { restoreRetiredInventory: true } : {}),
    };
    return { returned, write };
  }

  async function prepareBillingReturn(tx: Transaction, patientId: string, originalEntryId: string, original: DocumentData,
    reason: string, review?: { revisions: unknown }): Promise<PreparedStockReturn | null> {
    if (original.kind !== 'charge' || original.patientId !== patientId || original.clinicId !== clinicId
      || !Array.isArray(original.stockMoves) || original.stockMoves.length < 1 || original.stockMoves.length > 2) {
      throw new Error('Choose a charge that dispensed stock for this patient.');
    }
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('Enter a reason of up to 500 characters.');
    const marker = clinic.collection('billingStockReturns').doc(originalEntryId);
    const reversal = clinic.collection('billingEntries').doc(`reverse_${originalEntryId}`);
    const [previous, reversed] = await tx.getAll(marker, reversal);
    if (previous.exists || (reversed.get('kind') === 'reversal' && reversed.get('originalEntryId') === originalEntryId
      && reversed.get('patientId') === patientId && reversed.get('returnStock') === true)) return null;
    const revisions = review?.revisions;
    if (review && (!revisions || typeof revisions !== 'object' || Array.isArray(revisions))) throw new ClinicalConflictError();

    const writes: ClinicalMutation[] = [];
    const prepared: PreparedLotMove[] = [];
    const movements: LotMovement[] = [];
    for (const { itemCode, quantityDelta } of original.stockMoves as BillingStockMove[]) {
      if (!Number.isSafeInteger(quantityDelta) || quantityDelta >= 0) throw new ClinicalConflictError();
      const originalMovement = (original.lotMovements as LotMovement[] | undefined)?.find(row => row.itemCode === itemCode);
      const { returned, write } = await prepareReturnItem(tx, itemCode, -quantityDelta, originalMovement, original.lines,
        revisions as Record<string, unknown> | undefined);
      writes.push(write);
      prepared.push(returned);
      movements.push({ itemCode, allocations: returned.allocations });
    }
    return { writes, movements, stage() {
      for (const returned of prepared) returned.stage();
      tx.create(marker, { patientId, originalEntryId, reason: reason.trim(), actorUid: uid,
        lotMovements: movements, recordedAt: FieldValue.serverTimestamp() });
    } };
  }

  async function returnBillingStock(patientId: string, originalEntryId: string, reason: string) {
    if (!validSegment(patientId) || typeof originalEntryId !== 'string' || !operationPattern.test(originalEntryId)) {
      throw new Error('Choose a charge to return.');
    }
    return db.runTransaction(async tx => {
      await authorize(tx);
      const original = (await tx.get(clinic.collection('billingEntries').doc(originalEntryId))).data();
      if (!original) throw new ClinicalConflictError();
      const prepared = await prepareBillingReturn(tx, patientId, originalEntryId, original, reason);
      if (prepared) {
        const adapter = adminFirestore(db);
        const stage = await prepareClinicalWrites(adapter.db, adapter.fs, browserTransaction(tx), prepared.writes);
        stage(uid);
        prepared.stage();
      }
      return { returned: true as const };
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
      const writes: ClinicalMutation[] = [];
      const stockReturnLotMovements: LotMovement[] = [];
      const prepared = [];
      for (const { itemCode, quantity } of visit.stockMoves) {
        const original = (visit.lotMovements as LotMovement[] | undefined)?.find(entry => entry.itemCode === itemCode);
        const { returned, write } = await prepareReturnItem(tx, itemCode, quantity, original, visit.treatments);
        prepared.push(returned);
        stockReturnLotMovements.push({ itemCode, allocations: returned.allocations });
        writes.push(write);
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
    change, createCatalogItem, returnVisit, returnBillingStock,
    trusted: {
      authorize: (tx: Parameters<typeof adminTransaction>[0]) => authorize(adminTransaction(tx)),
      now: (tx: Parameters<typeof adminTransaction>[0]) => transactionTime(adminTransaction(tx)),
      validateBalance(item: DocumentData) {
        if (item.inventoryRetired === true) throw new StockAvailabilityError('This item is retired and cannot be dispensed.');
        if (isStockedCategory(item.category) && !whole(item.stock)) {
          throw new StockAvailabilityError('Reconcile the existing stock to a whole quantity before dispensing.');
        }
      },
      createVisitCharge: (tx: Parameters<typeof adminTransaction>[0], id: string, data: DocumentData) => {
        adminTransaction(tx).create(clinic.collection('billingEntries').doc(id), data);
      },
      move: (tx: Parameters<typeof adminTransaction>[0], itemCode: string, item: DocumentData, delta: number, original?: LotMovement) =>
        move(adminTransaction(tx), itemCode, item, delta, original),
      prepareBillingReturn: (tx: Parameters<typeof adminTransaction>[0], patientId: string, originalEntryId: string, original: DocumentData,
        reason: string, expectedStockRevisions: unknown) =>
        prepareBillingReturn(adminTransaction(tx), patientId, originalEntryId, original, reason, { revisions: expectedStockRevisions }),
    },
  };
}
