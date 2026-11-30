import type { DocumentData } from 'firebase/firestore';
import type { Consultation, ConsultationChange, ConsultationDraft, InventoryItem, TreatmentLine } from '@/types';
import { initializeFirebase } from '@/lib/firebase';
import { ClinicalConflictError, prepareClinicalWrites, type ClinicalMutation } from '@/lib/clinical-mutations';
import { consultationFromDocument, inventoryFromDocument } from '@/lib/clinic-pages';
import { operationFingerprint } from '@/lib/billing';
import { ClinicVisitTimeError, consultationChangeError, consultationValidationError, isStockTreatment } from '@/lib/consultation-values';
import { canAutoPostVisitCharge, prepareVisitCharge, quoteVisitBilling } from '@/lib/visit-billing-values';
import type { LotMovement, PreparedLotMove, TrustedStock } from '@/lib/inventory-lot-contract';

type VisitActor = { clinicId: string; uid: string; assertWorkspace: () => void };
type VisitCommit = { consultation: Consultation; patient?: DocumentData; inventory: InventoryItem[] };
const operationIdPattern = /^[A-Za-z0-9-]{1,94}$/;

async function connectVisit(actor: VisitActor) {
  if (!actor.clinicId || actor.clinicId === 'demo-clinic' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    throw new Error('Connect to the clinic before saving a treatment. Clinical writes are not queued offline.');
  }
  actor.assertWorkspace();
  const connection = await initializeFirebase();
  const assertCurrent = () => {
    actor.assertWorkspace();
    if (connection.auth.currentUser?.uid !== actor.uid) throw new Error('The signed-in account changed. Reopen the visit.');
  };
  assertCurrent();
  return { ...connection, assertCurrent };
}

async function readClinicTime(connection: Awaited<ReturnType<typeof connectVisit>>, patientPath: string) {
  const { db, auth, assertCurrent } = connection;
  assertCurrent();
  // SDK snapshots don't expose Firestore's read time. Use an authenticated,
  // field-masked REST read against the same project (or local rules emulator).
  const { settings } = db.toJSON() as { settings: { host: string; ssl: boolean } };
  const { host, ssl } = settings;
  let readTime: string | undefined;
  try {
    const origin = ssl && host === 'firestore.googleapis.com' ? `https://${host}`
      : !ssl && /^(127\.0\.0\.1|localhost):\d+$/.test(host) ? `http://${host}` : null;
    if (!origin) throw new Error('Unsupported Firestore endpoint');
    const token = await auth.currentUser!.getIdToken();
    assertCurrent();
    const database = `projects/${db.app.options.projectId}/databases/(default)/documents`;
    const response = await fetch(`${origin}/v1/${database}:batchGet`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ documents: [`${database}/${patientPath}`], mask: { fieldPaths: ['__name__'] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const [result] = await response.json() as { readTime?: string }[];
      readTime = result?.readTime;
    }
  } catch {
    // A failed clock read is not evidence that the entered visit time is wrong.
  }
  assertCurrent();
  const now = Date.parse(readTime ?? '');
  return Number.isFinite(now) ? now : null;
}

/** One idempotent transaction for the visit, any dispense, and a ready ledger charge. */
export async function saveConsultation(input: VisitActor & { draft: ConsultationDraft }): Promise<VisitCommit> {
  const connection = await connectVisit(input);
  return saveConsultationWithConnection(input, connection, patientPath => readClinicTime(connection, patientPath));
}

type VisitConnection = Pick<Awaited<ReturnType<typeof connectVisit>>, 'db' | 'firestore' | 'assertCurrent'>;

export async function saveConsultationWithConnection(
  input: Pick<VisitActor, 'clinicId' | 'uid'> & { draft: ConsultationDraft },
  connection: VisitConnection, clock: (patientPath: string) => Promise<number | null>, trusted?: TrustedStock,
): Promise<VisitCommit> {
  const { clinicId, draft, uid } = input;
  const id = draft.operationId;
  if (!id || !operationIdPattern.test(id) || draft.staffUid !== uid) throw new Error('Open a new treatment form before saving.');
  const { db, firestore: fs, assertCurrent } = connection;
  const requestFingerprint = await operationFingerprint(draft);
  const visitRef = fs.doc(db, 'clinics', clinicId, 'consultations', id);
  const patientRef = fs.doc(db, 'clinics', clinicId, 'patients', draft.patientId);
  const invalid = consultationValidationError(draft, [], false, null);
  if (invalid) throw new Error(invalid);
  // Large visits keep their reviewed service prices while their stock and any
  // ledger mutation commit together. Reading each service in the same commit's
  // verification set would exceed Firestore's rules expression budget.
  const reviewedServices = !trusted && draft.treatments.length > 4
    ? new Map(await Promise.all(draft.treatments.filter(line => !isStockTreatment(line)).map(async line => [
      line.itemCode, (await fs.getDocFromServer(fs.doc(db, 'clinics', clinicId, 'inventory', line.itemCode))).data(),
    ] as const)))
    : null;

  return fs.runTransaction(db, async tx => {
    assertCurrent();
    await trusted?.authorize(tx);
    const previous = (await tx.get(visitRef)).data();
    if (previous) {
      if (previous.staffUid !== uid || previous.requestFingerprint !== requestFingerprint) {
        throw new Error('This form already saved a visit. Close it and check the dossier before recording another.');
      }
      return { consultation: consultationFromDocument(id, previous), inventory: [] };
    }
    const patient = (await tx.get(patientRef)).data();
    if (!patient) throw new Error('Patient not found in this clinic. Reload the dossier.');
    if (trusted && (typeof patient.name !== 'string' || !patient.name.length || patient.name.length > 150
      || (patient.ownerName !== undefined && (typeof patient.ownerName !== 'string' || patient.ownerName.length > 200)))) {
      throw new Error('Review the patient and client names before recording a visit.');
    }
    if (draft.appointmentId) {
      const appointment = (await tx.get(fs.doc(db, 'clinics', clinicId, 'appointments', draft.appointmentId))).data();
      if (appointment?.patientId !== draft.patientId || appointment?.status !== 'completed') {
        throw new Error('Only a completed appointment for this patient can be linked.');
      }
    }

    const treatments: TreatmentLine[] = [];
    const inventory: InventoryItem[] = [];
    const stockWrites: ClinicalMutation[] = [];
    const preparedLots: PreparedLotMove[] = [];
    const lotMovements: LotMovement[] = [];
    for (const line of draft.treatments) {
      const item = reviewedServices && !isStockTreatment(line) ? reviewedServices.get(line.itemCode)
        : (await tx.get(fs.doc(db, 'clinics', clinicId, 'inventory', line.itemCode))).data();
      if (!item || item.itemCode !== line.itemCode) throw new Error(`${line.itemName} is no longer in the catalog.`);
      if ((!line.noCharge && item.sellingPrice !== line.unitPrice) || item.category !== line.category || item.itemName !== line.itemName) {
        throw new Error(`The catalog changed for ${line.itemName}. Remove and add the line again to review the current item.`);
      }
      const current = inventoryFromDocument(line.itemCode, item);
      treatments.push({
        id: line.id, itemCode: line.itemCode, itemName: current.itemName, category: current.category,
        quantity: line.quantity, unitPrice: current.sellingPrice, dose: line.dose, notes: line.notes,
        ...(line.noCharge ? { noCharge: true } : {}),
      });
      if (isStockTreatment(current)) {
        trusted?.validateBalance(item);
        if (!Number.isSafeInteger(item.stock) || item.stock < line.quantity) {
          throw new Error(`Only ${current.stock} ${current.itemName} left in stock.`);
        }
        const stock = item.stock - line.quantity;
        const revision = item.revision ?? 0;
        const prepared = await trusted?.move(tx, line.itemCode, item, -line.quantity);
        if (prepared) {
          preparedLots.push(prepared);
          if (prepared.allocations.length) lotMovements.push({ itemCode: line.itemCode, allocations: prepared.allocations });
        }
        const data = prepared?.item ?? { ...item, stock };
        stockWrites.push({ clinicId, collection: 'inventory', id: line.itemCode, expectedRevision: revision, action: 'save', data });
        inventory.push(inventoryFromDocument(line.itemCode, { ...data, revision: revision + 1 }));
      }
    }

    const clinicTime = trusted ? trusted.now(tx) : await clock(patientRef.path);
    const useClinicTime = draft.useClinicTime && !draft.appointmentId;
    if (useClinicTime && clinicTime === null) {
      throw new Error('Could not confirm the clinic clock. Try saving again, or enter the Actual visit time. Your draft is still here.');
    }
    // Explicit times can still be saved if the probe is unavailable; Firestore
    // enforces the same upper bound during the commit.
    const occurredAtMs = useClinicTime && clinicTime !== null ? clinicTime : Date.parse(draft.occurredAt);
    if (clinicTime !== null && occurredAtMs > clinicTime) throw new ClinicVisitTimeError();
    const now = clinicTime ?? Date.now();
    const occurredAt = fs.Timestamp.fromMillis(occurredAtMs);
    const quote = quoteVisitBilling(treatments);
    const autoPost = quote && !draft.deferBilling && canAutoPostVisitCharge(patient.billing, patient.balance, occurredAt.toMillis(), quote.amountMinor, stockWrites.length);
    const recovery = autoPost && (await tx.get(fs.doc(db, 'clinics', clinicId, 'billingPaymentRecovery', uid, 'patients', draft.patientId))).exists();
    const charge = quote && autoPost && !recovery
      ? prepareVisitCharge(clinicId, draft.patientId, id, uid, quote, patient.billing, patient.balance, now)
      : null;
    if (charge && trusted && (await tx.get(fs.doc(db, 'clinics', clinicId, 'billingEntries', charge.id))).exists()) {
      throw new ClinicalConflictError();
    }
    const billingStatus = quote ? charge ? 'posted' : 'pending' : null;
    const billablePrices = new Map(quote?.lines.map(line => [line.itemCode, line.unitPriceMinor]));
    const savedLines = [...treatments.filter(isStockTreatment), ...treatments.filter(line => !isStockTreatment(line))]
      .map(({ itemCode, itemName, category, quantity }) => ({
        itemCode, itemName, category, quantity, unitPriceMinor: billablePrices.get(itemCode) ?? 0,
      }));
    const guardRef = fs.doc(db, 'clinics', clinicId, 'patientVisitBilling', draft.patientId);
    const addGuard = billingStatus === 'pending' && !patient.billing && (patient.balance ?? 0) === 0;
    const data = {
      date: occurredAt.toDate().toLocaleDateString(),
      client: typeof patient.ownerName === 'string' ? patient.ownerName : '',
      patient: typeof patient.name === 'string' ? patient.name : '',
      type: draft.type,
      status: 'Completed',
      notes: draft.notes,
      patientId: draft.patientId,
      appointmentId: draft.appointmentId || null,
      occurredAt,
      historySortAt: occurredAt,
      recordedAt: fs.serverTimestamp(),
      staffUid: uid,
      staffName: draft.staffName.trim(),
      treatments: savedLines,
      treatmentDetails: treatments.map(({ itemCode, id, unitPrice, dose, notes, noCharge = false }) =>
        ({ itemCode, id, unitPrice, dose, notes, noCharge })),
      stockMoves: treatments.filter(isStockTreatment).map(({ itemCode, quantity }) => ({ itemCode, quantity })),
      ...(lotMovements.length ? { lotMovements } : {}),
      requestFingerprint,
      ...(billingStatus ? { visitBilling: { status: billingStatus } } : {}),
    };
    const writes: ClinicalMutation[] = [{ clinicId, collection: 'consultations', id, expectedRevision: null, action: 'save', data }];
    const patientAfter = charge && { ...patient, billing: charge.state, revision: (patient.revision ?? 0) + 1 };
    if (patientAfter) writes.push({ clinicId, collection: 'patients', id: draft.patientId, expectedRevision: patient.revision ?? 0, action: 'save', data: patientAfter });
    const stage = await prepareClinicalWrites(db, fs, tx, [...writes, ...stockWrites]);
    assertCurrent();
    stage(uid);
    for (const prepared of preparedLots) prepared.stage();
    if (addGuard) tx.set(guardRef, { consultationId: id });
    if (charge) {
      const billingEntry = {
        ...charge.entry, lines: savedLines, requestFingerprint, recordedAt: fs.serverTimestamp(),
      };
      if (trusted) trusted.createVisitCharge(tx, charge.id, billingEntry);
      else tx.set(fs.doc(db, 'clinics', clinicId, 'billingEntries', charge.id), billingEntry);
    }
    return {
      consultation: consultationFromDocument(id, { ...data, revision: 1, recordedAt: new Date(now).toISOString() }),
      patient: patientAfter || undefined,
      inventory,
    };
  });
}

/** Review or correct a completed visit against its displayed revision. */
export async function changeConsultation(input: VisitActor & {
  patientId: string; id: string; expectedRevision: number; change: ConsultationChange;
}): Promise<VisitCommit> {
  const { clinicId, patientId, id, uid, expectedRevision, change } = input;
  const { db, firestore: fs, assertCurrent } = await connectVisit(input);
  const visitRef = fs.doc(db, 'clinics', clinicId, 'consultations', id);
  const patientRef = fs.doc(db, 'clinics', clinicId, 'patients', patientId);
  const correctionRef = fs.doc(fs.collection(db, 'clinics', clinicId, 'consultationCorrections'));

  return fs.runTransaction(db, async tx => {
    assertCurrent();
    const before = (await tx.get(visitRef)).data();
    if (!before || before.patientId !== patientId) throw new ClinicalConflictError();
    const visit = consultationFromDocument(id, before);
    if ((visit.revision ?? 0) !== expectedRevision) {
      if (change.kind === 'post-charge' && visit.visitBilling?.status === 'posted') {
        return { consultation: visit, patient: (await tx.get(patientRef)).data(), inventory: [] };
      }
      throw new ClinicalConflictError();
    }
    const invalid = consultationChangeError(visit, change);
    if (invalid) throw new Error(invalid);
    const now = Date.now();
    const data = { ...before };
    const writes: ClinicalMutation[] = [{ clinicId, collection: 'consultations', id, expectedRevision, action: 'save', data }];
    let patientAfter: DocumentData | undefined;
    let charge: ReturnType<typeof prepareVisitCharge> | undefined;
    if (change.kind === 'correct') {
      Object.assign(data, { type: change.type, notes: change.notes.trim(), modifiedAt: fs.serverTimestamp(),
        correctionReason: change.reason.trim(), lastCorrectionId: correctionRef.id });
    } else if (change.kind === 'waive-charge') {
      data.visitBilling = { ...before.visitBilling, status: 'waived', reason: change.reason.trim() };
    } else {
      const patient = (await tx.get(patientRef)).data();
      if (!patient || (patient.revision ?? 0) !== change.expectedPatientRevision) throw new ClinicalConflictError();
      if ((await tx.get(fs.doc(db, 'clinics', clinicId, 'billingPaymentRecovery', uid, 'patients', patientId))).exists()) {
        throw new Error('Retry the unconfirmed payment in Patient billing before posting this charge.');
      }
      charge = prepareVisitCharge(clinicId, patientId, id, uid, visit.visitBilling!, patient.billing, patient.balance, now);
      patientAfter = { ...patient, billing: charge.state, revision: change.expectedPatientRevision + 1 };
      writes.push({ clinicId, collection: 'patients', id: patientId, expectedRevision: change.expectedPatientRevision, action: 'save', data: patientAfter });
      data.visitBilling = { ...before.visitBilling, status: 'posted' };
    }
    const stage = await prepareClinicalWrites(db, fs, tx, writes);
    assertCurrent();
    stage(uid);
    if (charge) {
      tx.set(fs.doc(db, 'clinics', clinicId, 'billingEntries', charge.id), {
        ...charge.entry, lines: before.treatments, requestFingerprint: before.requestFingerprint, recordedAt: fs.serverTimestamp(),
      });
    }
    if (change.kind === 'correct') {
      tx.set(correctionRef, {
        consultationId: id, patientId, actorUid: uid, time: fs.serverTimestamp(), revision: expectedRevision + 1,
        previousType: before.type, previousNotes: before.notes, reason: data.correctionReason,
      });
    }
    return {
      consultation: consultationFromDocument(id, {
        ...data, revision: expectedRevision + 1, ...(change.kind === 'correct' ? { modifiedAt: new Date(now).toISOString() } : {}),
      }),
      patient: patientAfter,
      inventory: [],
    };
  });
}
