import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createServer, type IncomingMessage } from 'node:http';
import { commitBillingWithConnection, type BillingOperation } from '@/lib/billing';
import { saveConsultationWithConnection } from '@/lib/consultations';
import { MAX_TREATMENT_LINES } from '@/lib/consultation-values';
import type { InventoryLotChange } from '@/lib/inventory-lot-contract';
import type { ConsultationDraft, InventoryItem } from '@/types';
import { adminFirestore } from './inventory-lot-firestore';
import { lotTransactions, validSegment } from './inventory-lot-transactions';
import { commitPayroll } from './payroll-transactions';
import type { PayrollCommand } from '@/lib/payroll';

type RequestBody = { clinicId: string } & (
  | { action: 'stock'; change: InventoryLotChange }
  | { action: 'catalog-create'; item: InventoryItem; batchId?: string }
  | { action: 'billing'; operation: BillingOperation }
  | { action: 'billing-return'; patientId: string; originalEntryId: string; reason: string }
  | { action: 'visit'; draft: ConsultationDraft }
  | { action: 'visit-return'; patientId: string; visitId: string; expectedRevision: number }
);

function validVisitDraft(draft: ConsultationDraft) {
  return !!draft && validSegment(draft.patientId)
    && (draft.appointmentId == null || validSegment(draft.appointmentId))
    && typeof draft.staffUid === 'string' && typeof draft.staffName === 'string' && draft.staffName.trim().length <= 150
    && typeof draft.type === 'string' && typeof draft.notes === 'string' && typeof draft.occurredAt === 'string'
    && (draft.deferBilling === undefined || typeof draft.deferBilling === 'boolean')
    && (draft.useClinicTime === undefined || typeof draft.useClinicTime === 'boolean')
    && Array.isArray(draft.treatments) && draft.treatments.length <= MAX_TREATMENT_LINES
    && draft.treatments.every(line => line && validSegment(line.itemCode)
      && validSegment(line.id) && typeof line.itemName === 'string' && typeof line.notes === 'string' && typeof line.dose === 'string'
      && typeof line.category === 'string' && ['Medicine', 'Supplies', 'Service', 'Grooming'].includes(line.category)
      && Number.isSafeInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 10_000
      && typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) && line.unitPrice >= 0
      && (line.noCharge === undefined || typeof line.noCharge === 'boolean'));
}

async function readBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 64_000) throw new Error('The inventory request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function startInventoryLotService(projectId: string, allowedOrigin: string, port: number) {
  const app = initializeApp({ projectId }, 'inventory-lot-service');
  const auth = getAuth(app);
  const store = getFirestore(app);
  const adapter = adminFirestore(store);
  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    if (origin === allowedOrigin) {
      response.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    const payroll = request.url === '/payroll';
    if ((!payroll && request.url !== '/inventory-lots') || (origin && origin !== allowedOrigin)) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405).end();
      return;
    }
    let uid: string;
    try {
      const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (!token) throw new Error('Missing token.');
      uid = (await auth.verifyIdToken(token, true)).uid;
    } catch {
      response.writeHead(401).end(JSON.stringify({ message: 'Sign in again before making changes.' }));
      return;
    }
    try {
      if (payroll) {
        const { clinicId, command } = await readBody<{ clinicId: string; command: PayrollCommand }>(request);
        const result = await commitPayroll(store, clinicId, uid, command);
        response.end(JSON.stringify(result));
        return;
      }
      const body = await readBody<RequestBody>(request);
      const { clinicId } = body;
      const operations = lotTransactions(store, clinicId, uid);
      const assertCurrent = () => {}; // Identity and membership are checked in the transaction.
      let result;
      switch (body.action) {
        case 'stock':
          result = await operations.change(body.change);
          break;
        case 'catalog-create':
          result = await operations.createCatalogItem(body.item, body.batchId);
          break;
        case 'billing':
          if (body.operation.clinicId !== clinicId || !(body.operation.draft.kind === 'charge'
            || (body.operation.draft.kind === 'reversal' && body.operation.draft.returnStock === true))) throw new Error('Choose a stock billing operation.');
          result = await commitBillingWithConnection(body.operation, { ...adapter, uid, assertCurrent }, operations.trusted);
          break;
        case 'billing-return':
          result = await operations.returnBillingStock(body.patientId, body.originalEntryId, body.reason);
          break;
        case 'visit':
          if (!validVisitDraft(body.draft)) throw new Error('Review the treatment details.');
          result = await saveConsultationWithConnection({ clinicId, uid, draft: body.draft },
            { db: adapter.db, firestore: adapter.fs, assertCurrent }, async () => null, operations.trusted);
          break;
        case 'visit-return':
          result = await operations.returnVisit(body.patientId, body.visitId, body.expectedRevision);
          break;
        default:
          throw new Error('Unknown inventory operation.');
      }
      response.end(JSON.stringify(result, (_key, value) => value instanceof Timestamp
        ? { inventoryTimestamp: [value.seconds, value.nanoseconds] } : value));
    } catch (error) {
      if (error instanceof Error && ('code' in error || error instanceof TypeError)) {
        console.error(payroll ? 'Payroll operation failed' : 'Inventory lot operation failed', error);
        response.writeHead(500).end(JSON.stringify({ message: 'Could not confirm the operation. Retry the same review.' }));
      } else {
        const known = error instanceof Error && ['UnconfirmedPaymentError', 'StockAvailabilityError', 'InventoryAccessError'].includes(error.name)
          ? error.name : 'ClinicalConflictError';
        response.writeHead(409).end(JSON.stringify({ name: known, message: error instanceof Error ? error.message : 'Inventory could not be changed.' }));
      }
    }
  }).listen(port);
}
