import { initializeFirebase } from '@/lib/firebase';
import type { ClinicRole } from '@/types';

const CLINIC_COLLECTIONS = [
  'patients',
  'inventory',
  'consultations',
  'appointments',
  'billingEntries',
  'consultationCorrections',
  'staff',
  'payProfiles',
  'payrollPeriods',
  'payrollLedger',
  'payrollMeta',
  'auditHeads',
  'auditEvents'
] as const;

const OWNER_ONLY_COLLECTIONS = ['payProfiles', 'payrollPeriods', 'payrollLedger', 'payrollMeta'] as const;

/** Members keep a clinic export for ordinary records, but pay rates and payroll
 *  administration stay in the owner-only export. */
export const backupCollectionsFor = (role: ClinicRole | null) =>
  CLINIC_COLLECTIONS.filter(name => role === 'owner'
    || !(OWNER_ONLY_COLLECTIONS as readonly string[]).includes(name));

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'clinic';

/**
 * Downloads selected clinic records. Pages are read from the server, but
 * the export is not a transaction or a point-in-time recovery artifact.
 */
export const exportClinicBackup = async ({
  clinicId,
  clinicName,
  role
}: {
  clinicId: string;
  clinicName: string;
  role: ClinicRole | null;
}): Promise<{ collectionCount: number; documentCount: number }> => {
  const { db, firestore: fs } = await initializeFirebase();
  if (!db || !fs) throw new Error('Firebase is not available.');

  const requireServerData = ({ fromCache, hasPendingWrites }: import('firebase/firestore').SnapshotMetadata) => {
    if (fromCache || hasPendingWrites) throw new Error('Export stopped: reconnect and let local changes sync before trying again.');
  };

  const readAll = async (path: string[]) => {
    const records: Record<string, unknown>[] = [];
    let cursor: import('firebase/firestore').QueryDocumentSnapshot | undefined;
    for (;;) {
      const constraints: import('firebase/firestore').QueryConstraint[] = [fs.orderBy(fs.documentId()), fs.limit(200)];
      if (cursor) constraints.push(fs.startAfter(cursor));
      const snapshot = await fs.getDocsFromServer(fs.query(fs.collection(db, path[0], ...path.slice(1)), ...constraints));
      requireServerData(snapshot.metadata);
      records.push(...snapshot.docs.map(document => ({ ...document.data(), id: document.id })));
      if (snapshot.size < 200) return records;
      cursor = snapshot.docs.at(-1);
    }
  };

  const clinicSnapshot = await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId));
  requireServerData(clinicSnapshot.metadata);
  if (!clinicSnapshot.exists()) throw new Error('Export stopped: the clinic could not be found.');
  const members = await readAll(['clinics', clinicId, 'members']);
  const invitations = await readAll(['clinics', clinicId, 'invitations']);

  const collections: Record<string, unknown[]> = {};
  for (const name of backupCollectionsFor(role)) collections[name] = await readAll(['clinics', clinicId, name]);
  const tracked = (collections.inventory as { id: string; inventoryLotVersion?: number }[])
    .filter(item => item.inventoryLotVersion === 1);
  if (tracked.length || clinicSnapshot.data().inventoryLotsEnabled === true) {
    collections.inventoryLots = [];
    for (const item of tracked) {
      const lots = await readAll(['clinics', clinicId, 'inventory', item.id, 'lots']);
      collections.inventoryLots.push(...lots.map(lot => ({ ...lot, itemCode: item.id })));
    }
    collections.inventoryLotOperations = await readAll(['clinics', clinicId, 'inventoryLotOperations']);
    collections.billingStockReturns = await readAll(['clinics', clinicId, 'billingStockReturns']);
  }

  const backup = {
    format: 'vetcloudpro-clinic-backup',
    version: collections.inventoryLots ? 2 : 1,
    exportedAt: new Date().toISOString(),
    clinicId,
    clinicName,
    clinic: { ...clinicSnapshot.data(), id: clinicSnapshot.id },
    members,
    invitations,
    collections
  };

  const documentCount = Object.values(collections).reduce((total, items) => total + items.length, 0);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slugify(clinicName)}-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  return { collectionCount: Object.keys(collections).length, documentCount };
};
