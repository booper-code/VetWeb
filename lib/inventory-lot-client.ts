import { initializeFirebase } from '@/lib/firebase';
import { confirmStartingLotExpiry, type InventoryLot } from '@/lib/inventory-lots';
import type { InventoryLotChange, LotCommit } from '@/lib/inventory-lot-contract';
import { operationFingerprint, type BillingCommit, type BillingOperation } from '@/lib/billing';
import type { Consultation, ConsultationDraft, InventoryItem } from '@/types';
import type { DocumentData } from 'firebase/firestore';

function configuredEndpoint() {
  try {
    return process.env.NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT;
  } catch {
    // The standalone browser test fixtures do not provide a process object.
    return undefined;
  }
}

const endpoint = configuredEndpoint();
type Actor = { uid: string; assertWorkspace(): void };

async function connect(actor: Actor) {
  actor.assertWorkspace();
  const connection = await initializeFirebase();
  const current = () => {
    actor.assertWorkspace();
    if (!connection.auth.currentUser || connection.auth.currentUser.uid !== actor.uid) throw new Error('Inventory access changed.');
    return connection.auth.currentUser;
  };
  current();
  return { ...connection, current };
}

export async function usesTrustedInventory(clinicId: string, actor: Actor): Promise<boolean> {
  if (!endpoint || clinicId === 'demo-clinic') return false;
  const { db, firestore: fs, current } = await connect(actor);
  const clinic = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId));
  current();
  return clinic.data()?.inventoryLotsEnabled === true;
}

export async function readInventoryLots(clinicId: string, itemCode: string, actor: Actor, positiveOnly = false): Promise<InventoryLot[]> {
  const { db, firestore: fs, current } = await connect(actor);
  const lots: InventoryLot[] = [];
  let after: import('firebase/firestore').QueryDocumentSnapshot | undefined;
  for (;;) {
    const query = fs.query(fs.collection(db, 'clinics', clinicId, 'inventory', itemCode, 'lots'),
      ...(positiveOnly ? [fs.where('remaining', '>', 0), fs.orderBy('remaining')] : [fs.orderBy(fs.documentId())]),
      ...(after ? [fs.startAfter(after)] : []), fs.limit(100));
    const result = await fs.getDocsFromServer(query);
    current();
    lots.push(...result.docs.map(row => ({ ...row.data(), id: row.id }) as InventoryLot));
    if (result.size < 100) break;
    after = result.docs.at(-1);
  }
  const opening = lots.findIndex(lot => lot.id === 'opening' && lot.expiry.kind === 'unknown' && lot.legacyExpiry);
  if (opening >= 0) {
    const catalog = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'inventoryLotOperations', `catalog:${itemCode}`));
    current();
    if (catalog.exists()) lots[opening] = confirmStartingLotExpiry(lots[opening]);
  }
  return lots;
}

async function send<T>(clinicId: string, actor: Actor, body: object): Promise<T> {
  if (!endpoint || clinicId === 'demo-clinic') throw new Error('Inventory lot service is unavailable.');
  const { firestore: fs, current } = await connect(actor);
  const token = await current().getIdToken();
  current();
  const response = await fetch(endpoint, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, clinicId }), redirect: 'error', signal: AbortSignal.timeout(25_000),
  });
  current();
  const result = JSON.parse(await response.text(), (_key, value) => Array.isArray(value?.inventoryTimestamp)
    ? new fs.Timestamp(...value.inventoryTimestamp as [number, number]) : value);
  if (!response.ok) {
    const error = new Error(result?.message ?? 'Could not confirm the inventory operation.');
    if (response.status === 409 && typeof result?.name === 'string') error.name = result.name;
    throw error;
  }
  return result;
}

export const changeInventoryLot = (clinicId: string, actor: Actor, change: InventoryLotChange) =>
  send<LotCommit>(clinicId, actor, { action: 'stock', change });

export async function readCommittedStockChange(clinicId: string, actor: Actor, change: InventoryLotChange): Promise<LotCommit | null> {
  const { db, firestore: fs, current } = await connect(actor);
  const operation = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'inventoryLotOperations', change.operationId));
  current();
  const recorded = operation.data();
  if (recorded?.uid !== actor.uid || recorded.fingerprint !== await operationFingerprint(change)) return null;

  const item = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'inventory', change.itemCode));
  current();
  if (!item.exists()) return null;
  const lots = await readInventoryLots(clinicId, change.itemCode, actor);
  current();
  return { item: item.data() as LotCommit['item'], lots };
}

export const createStockCatalogItem = (clinicId: string, actor: Actor, item: InventoryItem, batchId?: string) =>
  send<{ revision: number }>(clinicId, actor, { action: 'catalog-create', item, batchId });

export const commitStockBilling = (operation: BillingOperation, actor: Actor) =>
  send<BillingCommit>(operation.clinicId, actor, { action: 'billing', operation });

export const returnBilledStock = (clinicId: string, actor: Actor, patientId: string, originalEntryId: string, reason: string) =>
  send<{ returned: true }>(clinicId, actor, { action: 'billing-return', patientId, originalEntryId, reason });

export const saveStockVisit = (clinicId: string, actor: Actor, draft: ConsultationDraft) =>
  send<{ consultation: Consultation; patient?: DocumentData; inventory: InventoryItem[] }>(clinicId, actor, { action: 'visit', draft });

export const returnVisitStock = (clinicId: string, actor: Actor, patientId: string, visit: Consultation) =>
  send<Consultation>(clinicId, actor, {
    action: 'visit-return', patientId, visitId: visit.id, expectedRevision: visit.revision ?? 0,
  });
