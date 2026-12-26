import type { DocumentData, Firestore, Transaction, TransactionOptions } from 'firebase/firestore';
import { initializeFirebase } from '@/lib/firebase';

const payrollCollections = ['staff', 'payProfiles', 'payrollPeriods'] as const;
type PayrollCollection = typeof payrollCollections[number];
export type ClinicalCollection = 'patients' | 'inventory' | 'consultations' | 'appointments' | PayrollCollection;
const clinicalCollections: ClinicalCollection[] = ['patients', 'inventory', 'consultations', 'appointments', ...payrollCollections];
const isPayrollCollection = (collection: ClinicalCollection) => payrollCollections.some(value => collection === value);
export class ClinicalConflictError extends Error {
  constructor() {
    super('This record changed or was deleted. Reload it before saving again.');
    this.name = 'ClinicalConflictError';
  }
}

/**
 * expectedRevision=null means create; missing revisions on existing records are 0.
 * Callers must retain the revision from when editing began, not a fresh list row.
 * Transactions deliberately fail offline; never queue a clinical overwrite.
 */
export type ClinicalMutation = {
  clinicId: string;
  collection: ClinicalCollection;
  id?: string;
  expectedRevision: number | null;
  expectedUid?: string;
  data?: DocumentData;
  action: 'save' | 'delete';
  preservePatientBilling?: boolean;
  consultationStatusOnly?: boolean;
  billingStockEntryId?: string;
  inventoryImportBatchId?: string;
  restoreRetiredInventory?: true;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
};

/** Recursively strip `undefined` own properties from plain objects/arrays while preserving Firestore sentinels and class instances. */
export function stripUndefinedFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter(item => item !== undefined)
      .map(item => stripUndefinedFields(item)) as unknown as T;
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = stripUndefinedFields(entry);
      }
    }
    return out as T;
  }
  return value;
}

export async function mutateClinicalRecord(input: ClinicalMutation, options?: TransactionOptions): Promise<{ id: string; revision: number }> {
  return (await mutateClinicalRecords([input], options))[0];
}

/** Bounded multi-record commit: stock and patient billing cannot partially save. */
export async function mutateClinicalRecords(inputs: ClinicalMutation[], options?: TransactionOptions): Promise<{ id: string; revision: number }[]> {
  const { db: initializedDb, firestore: initializedModule, auth } = await initializeFirebase();
  const db = initializedDb as Firestore | null;
  const fs = initializedModule as typeof import('firebase/firestore') | null;
  const uid = auth?.currentUser?.uid;
  if (!db || !fs || !uid) throw new Error('Sign in and connect before saving.');
  if (inputs.some(input => input.expectedUid !== undefined && input.expectedUid !== uid)) {
    throw new Error('The signed-in account changed. Reopen the record before saving.');
  }
  const stableInputs = inputs.map(input =>
    !input.id && input.expectedRevision === null && input.action === 'save' && input.clinicId
      ? { ...input, id: fs.doc(fs.collection(db, 'clinics', input.clinicId, input.collection)).id }
      : input
  );
  return fs.runTransaction(db, async tx => {
    const stage = await prepareClinicalWrites(db, fs, tx, stableInputs);
    if (inputs.some(input => input.expectedUid !== undefined) && auth.currentUser?.uid !== uid) {
      throw new Error('The signed-in account changed. Reopen the record before saving.');
    }
    return stage(uid);
  }, options);
}

/** Read and validate before staging writes in the caller's transaction. */
export async function prepareClinicalWrites(db: Firestore, fs: typeof import('firebase/firestore'), tx: Transaction, inputs: ClinicalMutation[]) {
  if (!inputs.length || inputs.length > 3 || inputs.some(input => input.clinicId !== inputs[0].clinicId)) {
    throw new Error('Save one clinic and at most three related records per operation.');
  }
  for (const input of inputs) if (!clinicalCollections.includes(input.collection)
    || !['save', 'delete'].includes(input.action)
    || typeof input.clinicId !== 'string' || !input.clinicId
    || (input.expectedRevision !== null && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0))
    || (input.action === 'delete' && input.expectedRevision === null)
    || (input.expectedRevision !== null && !input.id)
    || (input.consultationStatusOnly && (input.collection !== 'consultations' || input.expectedRevision === null
      || input.action !== 'save' || !['Draft', 'Completed'].includes(input.data?.status)))
    || (input.inventoryImportBatchId !== undefined &&
      (input.collection !== 'inventory' || input.expectedRevision !== null || input.action !== 'save'))
    || (input.restoreRetiredInventory && (input.collection !== 'inventory' || input.expectedRevision !== null
      || input.action !== 'save' || input.data?.inventoryRetired !== true))
    || (input.action === 'save' && !input.data)) throw new Error('Invalid clinical mutation.');
  const entries = inputs.map(input => {
    const entity = input.id
      ? fs.doc(db, 'clinics', input.clinicId, input.collection, input.id)
      : fs.doc(fs.collection(db, 'clinics', input.clinicId, input.collection));
    return { input, entity,
      head: fs.doc(db, 'clinics', input.clinicId, 'auditHeads', `${input.collection}_${entity.id}`),
      event: fs.doc(fs.collection(db, 'clinics', input.clinicId, 'auditEvents')) };
  });
  if (new Set(entries.map(entry => entry.entity.path)).size !== entries.length) throw new Error('Duplicate mutation target.');
  const prepared: ((typeof entries)[number] & { revision: number | null; seq: number; data: DocumentData })[] = [];
  for (const entry of entries) {
    const current = await tx.get(entry.entity);
    const previous = await tx.get(entry.head);
    const revision = current.exists() ? (current.data().revision ?? 0) : null;
    const restoring = entry.input.restoreRetiredInventory && revision === null && previous.data()?.action === 'delete'
      && previous.data()?.entityType === 'inventory' && previous.data()?.entityId === entry.entity.id
      && Number.isSafeInteger(previous.data()?.seq) && previous.data()!.seq >= 1;
    if (revision !== entry.input.expectedRevision
      || (revision === null && previous.exists() && !restoring)
      || (revision !== null && (previous.data()?.seq ?? 0) !== revision)) throw new ClinicalConflictError();
    const stored = current.data();
    const data = { ...entry.input.data };
    if (entry.input.consultationStatusOnly) {
      Object.assign(data, stored, { status: data.status });
    }
    if (entry.input.collection === 'payrollPeriods' && stored) {
      for (const field of ['startDate', 'endDate', 'createdAt']) data[field] = stored[field];
    }
    if (entry.input.preservePatientBilling && entry.input.collection === 'patients') {
      delete data.legacyBillingBalance;
      for (const field of ['balance', 'billableItems', 'billing']) {
        if (stored && field in stored) data[field] = stored[field];
        else delete data[field];
      }
    }
    if (entry.input.collection === 'inventory') {
      const reference = entry.input.billingStockEntryId ?? stored?.billingStockEntryId;
      if (reference === undefined) delete data.billingStockEntryId;
      else data.billingStockEntryId = reference;
    }
    prepared.push({ ...entry, revision, seq: (restoring ? previous.data()!.seq : revision ?? 0) + 1, data });
  }
  return (uid: string) => prepared.map(({ input, entity, head, event, revision, seq, data }) => {
    const metadata = {
      actorUid: uid,
      action: input.action === 'delete' ? 'delete' : revision === null ? 'create' : 'update',
      entityType: input.collection,
      entityId: entity.id,
      time: fs.serverTimestamp(),
      seq,
      eventId: event.id
    };
    if (input.action === 'delete') tx.delete(entity);
    else tx.set(entity, stripUndefinedFields({ ...data, ...(isPayrollCollection(input.collection) ? {} : { id: entity.id }), revision: seq }));
    tx.set(event, metadata);
    tx.set(head, metadata);
    if (input.inventoryImportBatchId !== undefined) {
      const receipt = fs.doc(db, 'clinics', input.clinicId, 'inventoryImportReceipts', entity.id);
      tx.set(receipt, { batchId: input.inventoryImportBatchId, at: fs.serverTimestamp() });
    }
    return { id: entity.id, revision: seq };
  });
}
