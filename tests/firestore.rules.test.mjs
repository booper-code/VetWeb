/**
 * Firestore authorization tests for the multi-clinic model.
 *
 * Run with: npm run test:rules
 * Uses the emulator suite and a throwaway demo project, so it never touches
 * the real vetcloudpro data.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { initializeApp as initializeAdmin, deleteApp as deleteAdmin } from 'firebase-admin/app';
import { getFirestore as adminFirestore } from 'firebase-admin/firestore';
import { openInventoryLotService } from './helpers/inventory-lot-service.mjs';
import ts from 'typescript';
import * as firestoreModule from 'firebase/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  sendEmailVerification,
  applyActionCode,
  signOut
} from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch
} from 'firebase/firestore';

const projectId = 'demo-vetcloud-rules';
const password = 'VetDemoPass2026!';
const hash64 = 'a'.repeat(64);
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
for (const host of [authHost, firestoreHost]) {
  assert.match(host ?? '', /^(127\.0\.0\.1|localhost):\d+$/);
}
const [firestoreHostname, firestorePort] = firestoreHost.split(':');

const app = initializeApp({ apiKey: 'fake-api-key', authDomain: 'localhost', projectId }, `rules-${Date.now()}`);
const auth = getAuth(app);
connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
const db = getFirestore(app);
connectFirestoreEmulator(db, firestoreHostname, Number(firestorePort));

// Execute the real client functions against emulator handles, never production.
globalThis.__invitationTestHandles = { auth, db, firestore: firestoreModule };
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const handlesUrl = moduleUrl('export const initializeFirebase = async () => globalThis.__invitationTestHandles;');
async function loadClientModule(path, replacements) {
  let source = await readFile(new URL(path, import.meta.url), 'utf8');
  for (const [from, to] of Object.entries(replacements)) source = source.replaceAll(from, to);
  return moduleUrl(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
  }).outputText);
}
const verificationUrl = await loadClientModule('../lib/invitation-verification.ts', {
  '@/lib/firebase': handlesUrl,
  "'firebase/auth'": JSON.stringify(import.meta.resolve('firebase/auth'))
});
const clinicsUrl = await loadClientModule('../lib/clinics.ts', {
  '@/lib/firebase': handlesUrl,
  '@/lib/clinic-logo': await loadClientModule('../lib/clinic-logo.ts', {}),
  '@/lib/invitation-verification': verificationUrl,
  '@/lib/clinic-role': await loadClientModule('../lib/clinic-role.ts', {}),
  '@/lib/clinic-revocation': await loadClientModule('../lib/clinic-revocation.ts', {})
});
const { acceptClinicInvitation, createClinic: createClientClinic, createClinicInvitation, listUserClinics } = await import(clinicsUrl);
const { refreshInvitationVerification } = await import(verificationUrl);
const clinicalUrl = await loadClientModule('../lib/clinical-mutations.ts', {
  '@/lib/firebase': handlesUrl
});
const { mutateClinicalRecord, mutateClinicalRecords } = await import(clinicalUrl);
const { saveStaffMember, createPayrollPeriod, closePayrollPeriod, confirmPayrollPayoutLimit, appendPayrollEntry,
  sendPayroll, advanceBalanceForStaff, listPayrollEntries, listPayrollPeriods, getPayrollHead, verifyPayrollChain,
  payrollBalanceForPeriod, payrollCompensationFromData, loadPayrollCoverageConflicts } =
  await import(await loadClientModule('../lib/payroll.ts', {
  '@/lib/firebase': handlesUrl,
  '@/lib/clinical-mutations': clinicalUrl
}));

async function verifyCurrentEmail() {
  await sendEmailVerification(auth.currentUser);
  const response = await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/oobCodes`);
  assert.equal(response.ok, true);
  const { oobCodes } = await response.json();
  const code = oobCodes.filter(item => item.email === auth.currentUser.email && item.requestType === 'VERIFY_EMAIL').at(-1);
  assert.ok(code);
  await applyActionCode(auth, code.oobCode);
  assert.equal(await refreshInvitationVerification(auth.currentUser.uid), true);
}

// An unsigned JWT is accepted only by the Firestore emulator. This explicitly
// covers absent claims, which ordinary email/password Auth tokens always have.
async function adversarialClaim(clinicId, invitationRef, uid, email, verified) {
  const claims = {
    sub: uid, user_id: uid, email, aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { sign_in_provider: 'password' },
    ...(verified === undefined ? {} : { email_verified: verified })
  };
  const token = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`;
  const root = `projects/${projectId}/databases/(default)/documents`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const invitePath = `${root}/clinics/${clinicId}/invitations/${invitationRef.id}`;
  const read = await fetch(`http://${firestoreHost}/v1/${invitePath}`, { headers });
  assert.equal(read.status, 403, `invite get denied for email_verified=${verified}`);
  const fields = data => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, { stringValue: value }]));
  const response = await fetch(`http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
    method: 'POST', headers,
    body: JSON.stringify({ writes: [
       { update: { name: `${root}/clinics/${clinicId}/members/${uid}`, fields: fields({ uid, email, displayName: 'Adversary', role: 'member', invitationId: invitationRef.id }) },
        updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' }] },
       { update: { name: `${root}/users/${uid}/clinics/${clinicId}`, fields: fields({ clinicId, clinicName: 'Renamed Clinic', role: 'member', invitationId: invitationRef.id }) },
        updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' }] },
      { update: { name: invitePath, fields: fields({ status: 'accepted', acceptedBy: uid }) },
        updateMask: { fieldPaths: ['status', 'acceptedBy'] },
        updateTransforms: [{ fieldPath: 'acceptedAt', setToServerValue: 'REQUEST_TIME' }] }
    ] })
  });
  assert.equal(response.status, 403, `direct atomic claim denied for email_verified=${verified}`);
  pass(`invite get and direct claim reject email_verified=${verified}`);
}

const suffix = Date.now();
const emails = Object.fromEntries(
  ['owner', 'viewer', 'editor', 'outsider', 'revoked', 'expired']
    .map(role => [role, `${role}-${suffix}@example.com`])
);

const pass = label => console.log(`PASS ${label}`);

async function denied(label, operation) {
  let didDeny = false;
  try {
    await operation();
  } catch (error) {
    if (error?.code !== 'permission-denied') throw error;
    didDeny = true;
  }
  assert.equal(didDeny, true, `${label}: expected permission-denied`);
  pass(label);
}

async function signUp(email) {
  await signOut(auth).catch(() => {});
  await createUserWithEmailAndPassword(auth, email, password);
  return auth.currentUser;
}

async function invite(clinicId, clinicName, email, role) {
  const ref = doc(collection(db, 'clinics', clinicId, 'invitations'));
  await setDoc(ref, {
    clinicId,
    clinicName,
    email,
    role,
    status: 'pending',
    createdBy: auth.currentUser.uid,
    createdByEmail: auth.currentUser.email,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + 7 * 86400000))
  });
  return ref;
}

async function acceptInvite(clinicId, clinicName, invitationRef, role) {
  const uid = auth.currentUser.uid;
  const email = auth.currentUser.email;
  const displayName = email.split('@')[0];
  const memberRef = doc(db, 'clinics', clinicId, 'members', uid);
  const indexRef = doc(db, 'users', uid, 'clinics', clinicId);

  await runTransaction(db, async transaction => {
    const invitation = await transaction.get(invitationRef);
    const existingIndex = await transaction.get(indexRef);
    assert.equal(invitation.data().status, 'pending');
    assert.equal(existingIndex.exists(), false);

    transaction.set(memberRef, {
      uid,
      email,
      displayName,
      role,
      joinedAt: serverTimestamp(),
      invitationId: invitationRef.id
    });
    transaction.set(indexRef, {
      clinicId,
      clinicName,
      role,
      joinedAt: serverTimestamp(),
      invitationId: invitationRef.id
    });
    transaction.update(invitationRef, {
      status: 'accepted',
      acceptedBy: uid,
      acceptedAt: serverTimestamp()
    });
  });
}

async function createClinic(name) {
  const clinicRef = doc(collection(db, 'clinics'));
  const uid = auth.currentUser.uid;
  const batch = writeBatch(db);
  batch.set(clinicRef, { name, ownerId: uid, createdAt: serverTimestamp() });
  batch.set(doc(db, 'clinics', clinicRef.id, 'members', uid), {
    uid,
    email: auth.currentUser.email,
    displayName: 'Owner',
    role: 'owner',
    createdAt: serverTimestamp()
  });
  batch.set(doc(db, 'users', uid, 'clinics', clinicRef.id), {
    clinicId: clinicRef.id,
    clinicName: name,
    role: 'owner',
    joinedAt: serverTimestamp()
  });
  await batch.commit();
  return clinicRef;
}

async function changeRole(clinicId, memberUid, role) {
  const memberRef = doc(db, 'clinics', clinicId, 'members', memberUid);
  const indexRef = doc(db, 'users', memberUid, 'clinics', clinicId);
  await runTransaction(db, async transaction => {
    await transaction.get(memberRef);
    transaction.update(memberRef, { role });
    transaction.update(indexRef, { role });
  });
}

async function removeMember(clinicId, memberUid) {
  const memberRef = doc(db, 'clinics', clinicId, 'members', memberUid);
  const indexRef = doc(db, 'users', memberUid, 'clinics', clinicId);
  await runTransaction(db, async transaction => {
    await transaction.get(memberRef);
    transaction.delete(memberRef);
    transaction.delete(indexRef);
  });
}

async function transferOwnership(clinicId, fromUid, toUid) {
  const clinicRef = doc(db, 'clinics', clinicId);
  const fromMemberRef = doc(db, 'clinics', clinicId, 'members', fromUid);
  const toMemberRef = doc(db, 'clinics', clinicId, 'members', toUid);
  const fromIndexRef = doc(db, 'users', fromUid, 'clinics', clinicId);
  const toIndexRef = doc(db, 'users', toUid, 'clinics', clinicId);

  await runTransaction(db, async transaction => {
    await transaction.get(clinicRef);
    await transaction.get(fromMemberRef);
    await transaction.get(toMemberRef);
    transaction.update(clinicRef, { ownerId: toUid });
    transaction.update(fromMemberRef, { role: 'editor' });
    transaction.update(toMemberRef, { role: 'owner' });
    transaction.update(fromIndexRef, { role: 'editor' });
    transaction.update(toIndexRef, { role: 'owner' });
  });
}

async function seedLegacyInvite(clinicId, clinicName, email, role, owner, options = {}) {
  const { status = 'pending', expiresAt = new Date(Date.now() + 86400000) } = options;
  const ref = doc(collection(db, 'clinics', clinicId, 'invitations'));
  const fields = Object.fromEntries(Object.entries({
    clinicId, clinicName, email, role, status, createdBy: owner.uid, createdByEmail: owner.email
  }).map(([name, stringValue]) => [name, { stringValue }]));
  fields.expiresAt = { timestampValue: expiresAt.toISOString() };
  const response = await fetch(`http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/${ref.path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  assert.equal(response.status, 200, await response.text());
  return ref;
}

async function rejectIncompleteTransfers(clinicId, fromUid, toUid) {
  const writes = [
    ['clinic ownerId', doc(db, 'clinics', clinicId), { ownerId: toUid }],
    ['source membership', doc(db, 'clinics', clinicId, 'members', fromUid), { role: 'editor' }],
    ['destination membership', doc(db, 'clinics', clinicId, 'members', toUid), { role: 'owner' }],
    ['source index', doc(db, 'users', fromUid, 'clinics', clinicId), { role: 'editor' }],
    ['destination index', doc(db, 'users', toUid, 'clinics', clinicId), { role: 'owner' }]
  ];
  // Every nonempty proper subset must fail, including transfers that keep the
  // old owner privileged and transfers that leave either picker index stale.
  for (let mask = 1; mask < 31; mask++) {
    const selected = writes.filter((_, index) => mask & (1 << index));
    await denied(`incomplete transfer rejected: ${selected.map(([name]) => name).join(', ')}`, () => {
      const batch = writeBatch(db);
      for (const [, ref, data] of selected) batch.update(ref, data);
      return batch.commit();
    });
  }
  assert.equal((await getDoc(doc(db, 'clinics', clinicId))).data().ownerId, fromUid);
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', fromUid))).data().role, 'owner');
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', toUid))).data().role, 'member');
  assert.equal((await getDoc(doc(db, 'users', fromUid, 'clinics', clinicId))).data().role, 'owner');
}

async function appendLedgerEntry(clinicId, staff) {
  const ledgerRef = doc(collection(db, 'clinics', clinicId, 'payrollLedger'));
  await setDoc(ledgerRef, {
    seq: 1,
    type: 'advance',
    direction: 'out',
    staffId: staff.id,
    staffName: staff.name,
    amount: 500,
    periodId: '',
    note: 'Advance',
    createdBy: auth.currentUser.uid,
    prevHash: 'GENESIS',
    hash: hash64,
    createdAt: serverTimestamp()
  });
  return ledgerRef;
}

const staffPayload = {
  name: 'Dr. Test Vet',
  kind: 'veterinarian',
  position: 'Veterinarian',
  email: 'vet@example.com',
  phone: '0917',
  active: true,
  hiredAt: '2025-01-01',
  notes: ''
};

let payrollService;
let payrollAdmin;
try {
  // --- Unauthenticated ---
  await denied('unauthenticated user denied clinic data', () =>
    getDoc(doc(db, 'clinics', 'test-clinic', 'patients', 'test-patient'))
  );

  // --- Owner bootstrap ---
  const owner = await signUp(emails.owner);
  const clinicRef = await createClinic('Rules Test Clinic');
  const clinicId = clinicRef.id;
  pass('owner creates clinic with atomic owner membership/index');

  const patientRef = doc(db, 'clinics', clinicId, 'patients', 'PAT-TEST');
  await mutateClinicalRecord({ clinicId, collection: 'patients', id: patientRef.id, expectedRevision: null, action: 'save', data: { name: 'Test Patient' } });
  pass('owner reads and writes clinic data');

  await updateDoc(clinicRef, { name: 'Renamed Clinic' });
  pass('owner renames clinic');
  await updateDoc(clinicRef, { aiEnabled: true });
  assert.equal((await getDoc(clinicRef)).data().aiEnabled, true);
  await updateDoc(clinicRef, { aiEnabled: false });
  assert.equal((await getDoc(clinicRef)).data().aiEnabled, false);
  pass('owner can enable and disable AI');
  await updateDoc(clinicRef, { imageUploadsEnabled: false });
  await updateDoc(clinicRef, { imageUploadsEnabled: true });
  await denied('upload setting must be boolean', () => updateDoc(clinicRef, { imageUploadsEnabled: 'yes' }));
  await denied('AI setting must be boolean', () => updateDoc(clinicRef, { aiEnabled: 'yes' }));
  await denied('AI setting cannot change other clinic fields', () =>
    updateDoc(clinicRef, { aiEnabled: true, name: 'Unexpected' })
  );
  await denied('owner cannot change ownerId without a transfer', () =>
    updateDoc(clinicRef, { ownerId: 'someone-else' })
  );

  // --- Member invite ---
  const createdInvite = await createClinicInvitation({
    clinicId, clinicName: 'Renamed Clinic', email: emails.viewer, user: owner
  });
  assert.equal(createdInvite.role, 'member');
  const viewerInvite = doc(db, 'clinics', clinicId, 'invitations', createdInvite.id);
  const viewer = await signUp(emails.viewer);
  assert.equal(viewer.emailVerified, false);
  await denied('unverified signup cannot read invite', () => getDoc(viewerInvite));
  await adversarialClaim(clinicId, viewerInvite, viewer.uid, viewer.email, false);
  await adversarialClaim(clinicId, viewerInvite, viewer.uid, viewer.email, undefined);
  await adversarialClaim(clinicId, viewerInvite, viewer.uid, emails.outsider, true);
  assert.equal((await getDoc(doc(db, 'users', viewer.uid, 'clinics', clinicId))).exists(), false);
  await assert.rejects(() => acceptClinicInvitation(clinicId, viewerInvite.id, {
    uid: viewer.uid, email: viewer.email, displayName: 'Viewer'
  }), /Verify your email/);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  assert.equal(auth.currentUser.emailVerified, false);
  assert.equal((await getDoc(viewerInvite)).data().status, 'pending');
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', viewer.uid))).exists(), false);
  pass('unverified owner retains access; rejected claims leave no membership');
  await signInWithEmailAndPassword(auth, emails.viewer, password);
  await verifyCurrentEmail();
  await acceptClinicInvitation(clinicId, viewerInvite.id, {
    uid: viewer.uid, email: viewer.email, displayName: 'Viewer'
  });
  pass('verified recipient accepts Member invitation');
  await assert.rejects(() => acceptClinicInvitation(clinicId, viewerInvite.id, {
    uid: viewer.uid, email: viewer.email, displayName: 'Viewer'
  }), /already been used or revoked/);
  pass('already-used invitation cannot be accepted again');
  assert.equal((await getDoc(patientRef)).exists(), true);
  pass('member reads clinic data');
  assert.equal((await getDoc(clinicRef)).data().aiEnabled, false);
  await updateDoc(clinicRef, { aiEnabled: true });
  await updateDoc(clinicRef, { imageUploadsEnabled: false });
  pass('member manages clinic settings');
  await updateDoc(clinicRef, {
    address: '123 Synthetic Vet Ave, Manila',
    phone: '0917-555-0100',
    email: 'frontdesk@example.com'
  });
  const letterheadSnap = (await getDoc(clinicRef)).data();
  assert.equal(letterheadSnap.address, '123 Synthetic Vet Ave, Manila');
  assert.equal(letterheadSnap.phone, '0917-555-0100');
  assert.equal(letterheadSnap.email, 'frontdesk@example.com');
  await updateDoc(clinicRef, { phone: '0917-555-0199' });
  assert.equal((await getDoc(clinicRef)).data().phone, '0917-555-0199');
  pass('member updates clinic letterhead contact details');
  await denied('clinic letterhead rejects oversized address', () =>
    updateDoc(clinicRef, { address: 'a'.repeat(201) })
  );
  await denied('clinic letterhead rejects oversized phone', () =>
    updateDoc(clinicRef, { phone: '1'.repeat(121) })
  );
  await denied('clinic letterhead rejects oversized email', () =>
    updateDoc(clinicRef, { email: 'e'.repeat(121) })
  );
  await denied('clinic letterhead rejects non-string values', () =>
    updateDoc(clinicRef, { phone: 9175550100 })
  );
  await denied('clinic letterhead cannot modify ownerId', () =>
    updateDoc(clinicRef, { address: '123 Synthetic Vet Ave', ownerId: viewer.uid })
  );
  await denied('clinic letterhead cannot mix with other clinic settings', () =>
    updateDoc(clinicRef, { address: '123 Synthetic Vet Ave', name: 'Unexpected' })
  );
  await denied('member cannot bypass clinical audit', () =>
    setDoc(doc(db, 'clinics', clinicId, 'patients', 'VIEWER-WRITE'), { id: 'VIEWER-WRITE' })
  );

  // --- Role change ---
  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  await denied('role change requires matching index update', () =>
    updateDoc(doc(db, 'clinics', clinicId, 'members', viewer.uid), { role: 'editor' })
  );
  await denied('index cannot grant a role absent from membership', () =>
    updateDoc(doc(db, 'users', viewer.uid, 'clinics', clinicId), { role: 'editor' })
  );
  await denied('owner cannot reassign member roles', () => changeRole(clinicId, viewer.uid, 'editor'));

  await signInWithEmailAndPassword(auth, emails.viewer, password);
  const viewerIndex = await getDoc(doc(db, 'users', viewer.uid, 'clinics', clinicId));
  assert.equal(viewerIndex.data().role, 'member');
  pass('member index retains its role');

  await mutateClinicalRecord({ clinicId, collection: 'patients', id: 'EDITOR-WRITE', expectedRevision: null, action: 'save', data: {} });
  pass('member writes audited clinic data');

  // --- Structured clinical activity / treatment entry ---
  const consultPatientId = 'CONS-PAT';
  await mutateClinicalRecord({
    clinicId, collection: 'patients', id: consultPatientId, expectedRevision: null, action: 'save',
    data: { name: 'Consult Patient', ownerName: 'Consult Owner' }
  });
  const visitTime = Timestamp.fromDate(new Date(Date.now() - 3_600_000));
  const treatmentBase = {
    date: '11/17/2026', client: 'Consult Owner', patient: 'Consult Patient',
    type: 'Consultation', status: 'Completed', notes: 'Day-end treatment entry',
    patientId: consultPatientId, appointmentId: null,
    occurredAt: visitTime, historySortAt: visitTime,
    recordedAt: serverTimestamp(), staffUid: viewer.uid, staffName: 'Rules Editor',
    requestFingerprint: 'a'.repeat(64)
  };
  const appointmentBase = {
    patientId: consultPatientId, patientName: 'Consult Patient', ownerName: 'Consult Owner',
    ownerContact: '', ownerEmail: '', type: 'Checkup', durationMinutes: 30, notes: '',
    dueAt: Timestamp.fromDate(new Date(Date.now() - 7_200_000)),
    occurredAt: Timestamp.fromDate(new Date(Date.now() - 3_600_000)), status: 'completed',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    createdBy: viewer.uid, updatedBy: viewer.uid
  };
  await mutateClinicalRecord({
    clinicId, collection: 'appointments', id: 'CONS-APPT', expectedRevision: null, action: 'save',
    data: appointmentBase
  });
  await mutateClinicalRecord({
    clinicId, collection: 'consultations', id: 'CONS-APPT-LINK', expectedRevision: null, action: 'save',
    data: { ...treatmentBase, appointmentId: 'CONS-APPT', treatments: [], stockMoves: [] }
  });
  pass('a completed appointment can be linked to a treatment record');

  await mutateClinicalRecord({
    clinicId, collection: 'appointments', id: 'CONS-APPT-SCHEDULED', expectedRevision: null, action: 'save',
    data: {
      ...appointmentBase, status: 'scheduled', occurredAt: null,
      dueAt: Timestamp.fromDate(new Date(Date.now() + 3_600_000))
    }
  });
  await denied('an uncompleted appointment cannot be linked to a treatment record', () =>
    mutateClinicalRecord({
      clinicId, collection: 'consultations', id: 'CONS-APPT-PENDING', expectedRevision: null, action: 'save',
      data: { ...treatmentBase, appointmentId: 'CONS-APPT-SCHEDULED', treatments: [], stockMoves: [] }
    })
  );

  await mutateClinicalRecord({
    clinicId, collection: 'inventory', id: 'MED-CONS', expectedRevision: null, action: 'save',
    data: { itemName: 'Amoxicillin', category: 'Medicine', stock: 10, buyingPrice: 1, sellingPrice: 5, threshold: 1 }
  });
  await denied('a direct visit cannot dispense stock even in an audited transaction', () => mutateClinicalRecords([
    {
      clinicId, collection: 'consultations', id: 'CONS-STOCK', expectedRevision: null, action: 'save',
      data: {
        ...treatmentBase,
        treatments: [{
          id: 'TRT-MED', itemCode: 'MED-CONS', itemName: 'Amoxicillin', category: 'Medicine',
          quantity: 2, unitPrice: 5, noCharge: true, dose: '1 tablet', notes: ''
        }],
        stockMoves: [{ itemCode: 'MED-CONS', quantity: 2 }]
      }
    },
    {
      clinicId, collection: 'inventory', id: 'MED-CONS', expectedRevision: 1, action: 'save',
      data: { itemName: 'Amoxicillin', category: 'Medicine', stock: 8, buyingPrice: 1, sellingPrice: 5, threshold: 1 }
    }
  ]));
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'inventory', 'MED-CONS'))).data().stock, 10);
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'consultations', 'CONS-STOCK'))).exists(), false);

  await denied('a notes-only visit cannot declare a stock move', () =>
    mutateClinicalRecord({
      clinicId, collection: 'consultations', id: 'CONS-NO-STOCK', expectedRevision: null, action: 'save',
      data: {
        ...treatmentBase,
        treatments: [],
        stockMoves: [{ itemCode: 'MED-CONS', quantity: 1 }]
      }
    })
  );
  const futureVisitTime = Timestamp.fromDate(new Date(Date.now() + 3_600_000));
  await denied('future actual visit time is denied', () =>
    mutateClinicalRecord({
      clinicId, collection: 'consultations', id: 'CONS-FUTURE', expectedRevision: null, action: 'save',
      data: {
        ...treatmentBase,
        occurredAt: futureVisitTime, historySortAt: futureVisitTime,
        treatments: [], stockMoves: []
      }
    })
  );
  await denied('consultation hard delete is denied even for an editor', () =>
    deleteDoc(doc(db, 'clinics', clinicId, 'consultations', 'CONS-APPT-LINK'))
  );
  const notesVisit = (await getDoc(doc(db, 'clinics', clinicId, 'consultations', 'CONS-APPT-LINK'))).data();
  await denied('treatment lines cannot be added to a completed notes-only visit', () =>
    mutateClinicalRecord({
      clinicId, collection: 'consultations', id: 'CONS-APPT-LINK', expectedRevision: 1, action: 'save',
      data: {
        ...notesVisit,
        treatments: [{ itemCode: 'MED-CONS', quantity: 1 }]
      }
    })
  );
  pass('clinical-activity rules reject unsafe stock, time and edit transitions');
  await denied('member cannot manage the team', () =>
    updateDoc(doc(db, 'clinics', clinicId, 'members', viewer.uid), { role: 'viewer' })
  );

  // --- Removal ---
  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  await denied('member removal requires index deletion', () =>
    deleteDoc(doc(db, 'clinics', clinicId, 'members', viewer.uid))
  );
  await denied('index deletion requires member removal', () =>
    deleteDoc(doc(db, 'users', viewer.uid, 'clinics', clinicId))
  );
  await removeMember(clinicId, viewer.uid);
  pass('owner removes member');

  // The clinic index lives under the member's own user document, so it has to
  // be read while signed in as that member.
  await signInWithEmailAndPassword(auth, emails.viewer, password);
  const removedIndex = await getDoc(doc(db, 'users', viewer.uid, 'clinics', clinicId));
  assert.equal(removedIndex.exists(), false);
  pass('removal deletes the member clinic index');

  await denied('removed member loses clinic access', () => getDoc(patientRef));
  await denied('removed member cannot write clinic data', () =>
    setDoc(doc(db, 'clinics', clinicId, 'patients', 'REMOVED-WRITE'), { id: 'REMOVED-WRITE' })
  );

  // --- Member invitation and permanent ownership ---
  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  const rejoinInvite = await invite(clinicId, 'Renamed Clinic', emails.viewer, 'member');
  await signInWithEmailAndPassword(auth, emails.viewer, password);
  await acceptInvite(clinicId, 'Renamed Clinic', rejoinInvite, 'member');
  pass('removed member can accept a fresh invitation');
  await signInWithEmailAndPassword(auth, emails.owner, password);
  const editorInvite = await invite(clinicId, 'Renamed Clinic', emails.editor, 'member');
  const editor = await signUp(emails.editor);
  await verifyCurrentEmail();
  await acceptInvite(clinicId, 'Renamed Clinic', editorInvite, 'member');
  await denied('member cannot invite someone', () => invite(clinicId, 'Renamed Clinic', emails.outsider, 'member'));
  await denied('member cannot remove another member', () => removeMember(clinicId, viewer.uid));

  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  await rejectIncompleteTransfers(clinicId, owner.uid, editor.uid);
  await denied('owner cannot transfer ownership', () => transferOwnership(clinicId, owner.uid, editor.uid));
  assert.equal((await getDoc(clinicRef)).data().ownerId, owner.uid);
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', editor.uid))).data().role, 'member');
  const pending = await invite(clinicId, 'Renamed Clinic', emails.outsider, 'member');
  await signInWithEmailAndPassword(auth, emails.editor, password);
  const memberships = await listUserClinics(editor.uid);
  assert.equal(memberships.serverConfirmed, true);
  assert.equal(memberships.clinics[0].role, 'member');
  await denied('member cannot revoke a pending invite', () => updateDoc(pending, { status: 'revoked', revokedAt: serverTimestamp() }));
  await updateDoc(clinicRef, { name: 'Member Renamed Clinic' });

  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  const revokedInvite = await createClinicInvitation({
    clinicId, clinicName: 'Member Renamed Clinic', email: emails.revoked, user: auth.currentUser
  });
  const revokedInviteRef = doc(db, 'clinics', clinicId, 'invitations', revokedInvite.id);
  await updateDoc(revokedInviteRef, { status: 'revoked', revokedAt: serverTimestamp() });
  const revokedRecipient = await signUp(emails.revoked);
  await verifyCurrentEmail();
  await assert.rejects(() => acceptClinicInvitation(clinicId, revokedInvite.id, {
    uid: revokedRecipient.uid, email: revokedRecipient.email, displayName: 'Revoked Recipient'
  }), error => error.code === 'permission-denied');
  await signInWithEmailAndPassword(auth, emails.owner, password);
  assert.equal((await getDoc(revokedInviteRef)).data().status, 'revoked');
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', revokedRecipient.uid))).exists(), false);
  pass('revoked invitation cannot be accepted by its verified recipient');

  const expiredInvite = await seedLegacyInvite(
    clinicId, 'Member Renamed Clinic', emails.expired, 'member', owner,
    { expiresAt: new Date(Date.now() - 1000) }
  );
  const expiredRecipient = await signUp(emails.expired);
  await verifyCurrentEmail();
  await assert.rejects(() => acceptClinicInvitation(clinicId, expiredInvite.id, {
    uid: expiredRecipient.uid, email: expiredRecipient.email, displayName: 'Expired Recipient'
  }), error => error.code === 'permission-denied');
  await signInWithEmailAndPassword(auth, emails.owner, password);
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'members', expiredRecipient.uid))).exists(), false);
  pass('expired invitation cannot be accepted by its verified recipient');

  await signInWithEmailAndPassword(auth, emails.editor, password);

  // --- Staff & payroll ---
  // Pay rates and payroll administration are owner-only.
  await signInWithEmailAndPassword(auth, emails.owner, password);
  payrollService = await openInventoryLotService(projectId, 'http://localhost:3000');
  if (!payrollService.server.listening) await once(payrollService.server, 'listening');
  process.env.NEXT_PUBLIC_PAYROLL_ENDPOINT = `http://127.0.0.1:${payrollService.server.address().port}/payroll`;
  payrollAdmin = initializeAdmin({ projectId }, 'payroll-history-fixtures');
  const payrollActor = { uid: owner.uid, isCurrent: () => true };
  await denied('direct staff save requires an audit event', () =>
    setDoc(doc(db, 'clinics', clinicId, 'staff', 'unaudited'), staffPayload));
  const staff = await saveStaffMember(clinicId, staffPayload, { payBasis: 'daily', rate: 800 }, payrollActor);
  const staffRef = doc(db, 'clinics', clinicId, 'staff', staff.id);
  const profileRef = doc(db, 'clinics', clinicId, 'payProfiles', staff.id);
  await assert.rejects(saveStaffMember(clinicId, { ...staff, position: 'Draft from a previous account' }, undefined, {
    uid: editor.uid, isCurrent: () => true
  }), /account changed/i);
  await denied('pay rates cannot bypass the audit transaction', () => updateDoc(profileRef, { rate: 900 }));
  const editedStaff = await saveStaffMember(clinicId, { ...staff, position: 'Synthetic lead' }, {
    payBasis: 'monthly', rate: 14000, revision: 1
  }, payrollActor);
  await assert.rejects(saveStaffMember(clinicId, { ...editedStaff, position: 'Stale pay rate must roll back staff' }, {
    payBasis: 'daily', rate: 800, revision: 1
  }, payrollActor), { name: 'ClinicalConflictError' });
  assert.equal((await getDoc(staffRef)).data().position, 'Synthetic lead');
  assert.equal((await getDoc(profileRef)).data().rate, 14000);
  await denied('payroll period creation requires an audit event', () =>
    setDoc(doc(db, 'clinics', clinicId, 'payrollPeriods', 'unaudited'), {
      startDate: '2026-11-09', endDate: '2026-11-15', status: 'open', createdAt: serverTimestamp()
    }));
  const period = await createPayrollPeriod(clinicId, '2026-11-09', '2026-11-15', payrollActor);
  const periodRef = doc(db, 'clinics', clinicId, 'payrollPeriods', period.id);
  await denied('direct payroll close requires an audit event', () =>
    updateDoc(periodRef, { status: 'closed', closedAt: serverTimestamp() }));
  await closePayrollPeriod(clinicId, period.id, period.revision, payrollActor);
  assert.equal((await getDoc(periodRef)).data().status, 'closed');
  const payrollEvents = (await getDocs(collection(db, 'clinics', clinicId, 'auditEvents'))).docs
    .filter(row => ['staff', 'payProfiles', 'payrollPeriods'].includes(row.data().entityType));
  assert.deepEqual(payrollEvents.map(row => {
    const { action, entityType, seq, actorUid, ...fields } = row.data();
    assert.equal(actorUid, owner.uid);
    assert.deepEqual(Object.keys(fields).sort(), ['entityId', 'eventId', 'time']);
    return `${entityType}:${action}:${seq}`;
  }).sort(), ['payProfiles:create:1', 'payProfiles:update:2', 'payrollPeriods:create:1',
    'payrollPeriods:update:2', 'staff:create:1', 'staff:update:2']);
  await denied('Member cannot edit payroll audit events', () => updateDoc(payrollEvents[0].ref, { action: 'delete' }));

  const advance = await appendPayrollEntry({ clinicId, actor: payrollActor, staff, type: 'advance', direction: 'out', amount: 500 });
  const ledgerRef = doc(db, 'clinics', clinicId, 'payrollLedger', advance.id);
  await denied('a member must use the trusted service even for an advance', () =>
    appendLedgerEntry(clinicId, { id: staffRef.id, name: staffPayload.name }));
  await denied('ledger entries cannot be edited', () => updateDoc(ledgerRef, { amount: 9999 }));
  await denied('ledger entries cannot be deleted', () => deleteDoc(ledgerRef));
  await denied('ledger rejects negative amounts', () =>
    setDoc(doc(collection(db, 'clinics', clinicId, 'payrollLedger')), {
      seq: 2,
      type: 'adjustment',
      direction: 'in',
      staffId: staffRef.id,
      staffName: staffPayload.name,
      amount: -5,
      periodId: '',
      note: '',
      createdBy: auth.currentUser.uid,
      prevHash: hash64,
      hash: hash64,
      createdAt: serverTimestamp()
    })
  );

  await denied('clients cannot rewrite the ledger head', () => setDoc(
    doc(db, 'clinics', clinicId, 'payrollMeta', 'ledger'),
    { seq: 1, hash: hash64, updatedAt: serverTimestamp() },
    { merge: true }
  ));

  const payoutPeriod = await createPayrollPeriod(clinicId, '2026-11-16', '2026-11-22', payrollActor);
  const payoutPeriodRef = doc(db, 'clinics', clinicId, 'payrollPeriods', payoutPeriod.id);
  const payoutLimit = doc(db, 'clinics', clinicId, 'payrollPeriods', payoutPeriod.id, 'payoutLimits', staff.id);
  const ledgerHead = doc(db, 'clinics', clinicId, 'payrollMeta', 'ledger');
  const payoutData = (amount, seq) => ({
    seq, type: 'payout', direction: 'out', staffId: staff.id, staffName: staff.name,
    amount, periodId: payoutPeriod.id, note: '', createdBy: auth.currentUser.uid,
    prevHash: hash64, hash: hash64, createdAt: serverTimestamp()
  });
  const pay = (entry, amount, seq, paidMinor) => {
    const batch = writeBatch(db);
    batch.set(entry, payoutData(amount, seq));
    batch.set(ledgerHead, { seq, hash: hash64, updatedAt: serverTimestamp() });
    if (paidMinor !== undefined) batch.update(payoutLimit, { paidMinor, lastEntryId: entry.id });
    return batch.commit();
  };
  const payoutEntry = id => doc(db, 'clinics', clinicId, 'payrollLedger', id);
  await denied('an old app cannot post a payout without updating a confirmed limit', () =>
    pay(payoutEntry('old-client-payment'), 1000, 2));
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, payoutPeriod.id, staff.id, {
    approvedMinor: 333333, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 0, advanceDeductionMinor: 20000
  }, payrollActor), /payroll changed/i);
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, payoutPeriod.id, staff.id, {
    approvedMinor: 313333, paidMinor: 100, unassignedPaidMinor: 100, availableMinor: 0, advanceDeductionMinor: 20000
  }, payrollActor), /older unassigned payouts/i);
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, payoutPeriod.id, staff.id, {
    approvedMinor: 313333, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 100, advanceDeductionMinor: 20000
  }, payrollActor), /payroll changed/i);
  assert.equal((await getDoc(payoutLimit)).exists(), false);
  const review = { approvedMinor: 313333, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 0, advanceDeductionMinor: 20000 };
  const approvalId = crypto.randomUUID();
  await confirmPayrollPayoutLimit(clinicId, payoutPeriod.id, staff.id, review, payrollActor, approvalId);
  await confirmPayrollPayoutLimit(clinicId, payoutPeriod.id, staff.id, review, payrollActor, approvalId);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 500, 'approval only reserves the deduction');
  assert.equal((await getDoc(payoutLimit)).data().confirmedBy, owner.uid);
  const duplicatePeriod = await createPayrollPeriod(clinicId, '2026-11-16', '2026-11-22', payrollActor);
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, duplicatePeriod.id, staff.id, review, payrollActor), /overlap/i);
  await denied('an old app cannot bypass an existing payout limit', () =>
    pay(payoutEntry('old-client-confirmed-payment'), 1000, 2));
  await denied('a confirmed payout limit cannot be raised', () => updateDoc(payoutLimit, { approvedMinor: 200000 }));
  await denied('a limit cannot be changed outside its ledger write', () => updateDoc(payoutLimit, { paidMinor: 100 }));
  await denied('old clients cannot post even with a matching limit increment', () => pay(payoutEntry('old-split-payment'), 600.29, 2, 60029));
  const firstPayout = { clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 600.29,
    periodId: payoutPeriod.id, reviewedLimit: review, operationId: crypto.randomUUID() };
  const [firstSplit, replay] = await Promise.all([appendPayrollEntry(firstPayout), appendPayrollEntry(firstPayout)]);
  assert.equal(firstSplit.id, replay.id);
  assert.equal(firstSplit.advanceDeductionMinor, 20000);
  assert.deepEqual(firstSplit.advanceAllocations, [{ advanceId: advance.id, minor: 20000 }]);
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 60029);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 300);
  await assert.rejects(appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 100, periodId: payoutPeriod.id,
    reviewedLimit: review
  }), /payroll changed.*review/is, 'a still-affordable payout must reject a stale review');
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 60029);
  assert.equal((await getDoc(ledgerHead)).data().seq, 2);
  await assert.rejects(appendPayrollEntry({ ...firstPayout, amount: 2533.05,
    reviewedLimit: { approvedMinor: 313333, paidMinor: 60029 }, operationId: crypto.randomUUID() }), /exceeds/i);
  assert.equal((await getDoc(ledgerHead)).data().seq, 2, 'a rejected payout changes neither the ledger nor the advance');
  await denied('an over-limit split payout and its balance change are rejected atomically', () =>
    pay(payoutEntry('over-limit-payment'), 2233.05, 3, 283334));
  await denied('a payout cannot use an understated balance change', () =>
    pay(payoutEntry('understated-payment'), 2233.05, 3, 283333));
  await denied('the same payout cannot be counted again', () =>
    updateDoc(payoutLimit, { paidMinor: 70029, lastEntryId: 'first-split-payment' }));
  await assert.rejects(closePayrollPeriod(clinicId, payoutPeriod.id, payoutPeriod.revision, payrollActor), /finish confirmed payouts/i);
  await denied('a period with a confirmed unpaid balance cannot close even with an audit event', () => mutateClinicalRecord({
    clinicId, collection: 'payrollPeriods', id: payoutPeriod.id, expectedRevision: payoutPeriod.revision,
    expectedUid: owner.uid, action: 'save', data: { status: 'closed', closedAt: serverTimestamp() }
  }));
  const finalSplit = await appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 2533.04, periodId: payoutPeriod.id,
    reviewedLimit: { approvedMinor: 313333, paidMinor: 60029 }
  });
  assert.equal(finalSplit.advanceDeductionMinor, 0);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 300);
  await closePayrollPeriod(clinicId, payoutPeriod.id, payoutPeriod.revision, payrollActor);
  await assert.rejects(appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 1, periodId: payoutPeriod.id,
    reviewedLimit: { approvedMinor: 313333, paidMinor: 313333 }
  }), /period is closed/i);
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 313333);

  // A closed period can still reverse a mistaken installment. Only that
  // reversed cash amount (and its original deduction) may be corrected.
  const closedReverse = { action: 'reverse', entryId: firstSplit.id, note: 'Fictional cash recovered after close' };
  const [closedReversal, duplicateClosedReversal] = await Promise.all([
    sendPayroll(clinicId, payrollActor, closedReverse),
    sendPayroll(clinicId, payrollActor, closedReverse),
  ]);
  assert.equal(closedReversal.id, duplicateClosedReversal.id);
  assert.equal((await listPayrollEntries(clinicId)).filter(entry => entry.reversesEntryId === firstSplit.id).length, 1);
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 253304);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 500);
  const closedSummary = doc(db, 'clinics', clinicId, 'payrollPeriods', payoutPeriod.id, 'payoutState', 'summary');
  assert.equal((await getDoc(closedSummary)).data().unpaidCount, 1);
  const closedReview = { approvedMinor: 313333, paidMinor: 253304, advanceDeductionMinor: 20000, deductionPosted: false };
  await assert.rejects(appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 600.29,
    periodId: payoutPeriod.id, reviewedLimit: closedReview, note: '', operationId: crypto.randomUUID(),
  }), /reason/i);
  const correction = {
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 200.29,
    periodId: payoutPeriod.id, reviewedLimit: closedReview,
    note: 'Fictional closed-period correction after returned cash', operationId: crypto.randomUUID(),
  };
  const competingCorrection = { ...correction, operationId: crypto.randomUUID() };
  const headBeforeCorrection = await getPayrollHead(clinicId);
  const corrections = await Promise.allSettled([appendPayrollEntry(correction), appendPayrollEntry(competingCorrection)]);
  assert.equal(corrections.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(corrections.find(result => result.status === 'rejected').reason.message, /payroll changed.*review/is,
    'a still-affordable correction with a different operation ID must reject the stale review');
  const corrected = corrections.find(result => result.status === 'fulfilled').value;
  const recordedCorrection = { ...correction, operationId: corrected.id };
  const headAfterCorrection = await getPayrollHead(clinicId);
  assert.deepEqual(headAfterCorrection, { seq: headBeforeCorrection.seq + 1, hash: corrected.hash });
  assert.deepEqual(await appendPayrollEntry(recordedCorrection), corrected);
  await assert.rejects(appendPayrollEntry({ ...recordedCorrection, amount: 200.28 }), /operation was already recorded/i);
  await assert.rejects(sendPayroll(clinicId, payrollActor, { ...closedReverse, note: 'Changed reversal reason' }),
    /operation was already recorded/i);
  assert.deepEqual(await getPayrollHead(clinicId), headAfterCorrection);
  assert.equal(corrected.closedPeriodCorrection, true);
  assert.equal(corrected.advanceDeductionMinor, 20000);
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 273333);
  assert.equal((await getDoc(closedSummary)).data().unpaidCount, 1);
  const finalCorrection = await appendPayrollEntry({ ...correction, amount: 400, operationId: crypto.randomUUID(),
    reviewedLimit: { ...closedReview, paidMinor: 273333, deductionPosted: true } });
  assert.equal(finalCorrection.advanceDeductionMinor, 0);
  assert.equal((await getDoc(payoutLimit)).data().paidMinor, 313333);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 300);
  assert.equal((await getDoc(closedSummary)).data().unpaidCount, 0);
  assert.equal((await getDoc(payoutPeriodRef)).data().status, 'closed');
  await assert.rejects(appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff, amount: 1, periodId: payoutPeriod.id,
    reviewedLimit: { approvedMinor: 313333, paidMinor: 313333 }, note: 'Fictional repeat',
  }), /period is closed/i);

  const nextPeriod = await createPayrollPeriod(clinicId, '2026-11-23', '2026-11-29', payrollActor);
  const overlap = await createPayrollPeriod(clinicId, '2026-11-27', '2026-11-29', payrollActor);
  const nextReview = { ...review, advanceDeductionMinor: 30000, approvedMinor: 303333 };
  const overlapReview = { ...nextReview, approvedMinor: 36667 };
  const concurrent = await Promise.allSettled([
    confirmPayrollPayoutLimit(clinicId, nextPeriod.id, staff.id, nextReview, payrollActor),
    confirmPayrollPayoutLimit(clinicId, overlap.id, staff.id, overlapReview, payrollActor),
  ]);
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(concurrent.find(result => result.status === 'rejected').reason.message, /overlap/i);
  const winningPeriod = concurrent[0].status === 'fulfilled' ? nextPeriod : overlap;
  const winningReview = concurrent[0].status === 'fulfilled' ? nextReview : overlapReview;
  const afterBoth = await createPayrollPeriod(clinicId, '2026-12-07', '2026-12-13', payrollActor);
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, afterBoth.id, staff.id, { ...nextReview, approvedMinor: 274348 }, payrollActor), /reservation/i);
  const recovered = await appendPayrollEntry({ ...firstPayout, periodId: winningPeriod.id, amount: 100,
    reviewedLimit: winningReview, operationId: crypto.randomUUID() });
  assert.equal(recovered.advanceDeductionMinor, 30000);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 0);
  const reverse = { action: 'reverse', entryId: recovered.id, note: 'Fictional returned cash and reversed withholding' };
  const [reversedRecovered, duplicateReversedRecovered] = await Promise.all([
    sendPayroll(clinicId, payrollActor, reverse),
    sendPayroll(clinicId, payrollActor, reverse),
  ]);
  assert.equal(reversedRecovered.id, duplicateReversedRecovered.id);
  assert.equal((await listPayrollEntries(clinicId)).filter(entry => entry.reversesEntryId === recovered.id).length, 1);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), staff.id), 300);
  const voidApproval = { action: 'void', staffId: staff.id, periodId: winningPeriod.id, note: 'Fictional incorrect payroll coverage' };
  await sendPayroll(clinicId, payrollActor, voidApproval);
  await sendPayroll(clinicId, payrollActor, voidApproval);
  const admin = adminFirestore(payrollAdmin);
  const legacyLimit = admin.doc(`clinics/${clinicId}/payrollPeriods/${duplicatePeriod.id}/payoutLimits/${staff.id}`);
  const legacySummary = admin.doc(`clinics/${clinicId}/payrollPeriods/${duplicatePeriod.id}/payoutState/summary`);
  await legacyLimit.set({ approvedMinor: 313333, paidMinor: 0 });
  await legacySummary.set({ unpaidCount: 1, lastStaffId: staff.id });
  const conflicts = await loadPayrollCoverageConflicts(clinicId, payrollActor);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].staffId, staff.id);
  assert.deepEqual(new Set([conflicts[0].first.id, conflicts[0].second.id]), new Set([payoutPeriod.id, duplicatePeriod.id]));
  await assert.rejects(appendPayrollEntry({ ...firstPayout, periodId: duplicatePeriod.id, operationId: crypto.randomUUID() }), /overlap/i);
  await sendPayroll(clinicId, payrollActor, { ...voidApproval, periodId: duplicatePeriod.id });
  assert.equal((await legacyLimit.get()).get('voided'), true);
  assert.deepEqual(await loadPayrollCoverageConflicts(clinicId, payrollActor), []);
  await assert.rejects(confirmPayrollPayoutLimit(clinicId, duplicatePeriod.id, staff.id, review, payrollActor), /already exists/i);
  assert.deepEqual(await verifyPayrollChain(await listPayrollEntries(clinicId), await getPayrollHead(clinicId)), { ok: true, count: 8 });
  const otherStaff = await saveStaffMember(clinicId, { ...staffPayload, name: 'Fictional deduction-only employee' },
    { payBasis: 'daily', rate: 100 }, payrollActor);
  const otherAdvance = await appendPayrollEntry({ clinicId, actor: payrollActor, staff: otherStaff, type: 'advance', direction: 'out', amount: 500 });
  const deductionOnlyReview = { ...review, approvedMinor: 0, advanceDeductionMinor: 50000 };
  await confirmPayrollPayoutLimit(clinicId, afterBoth.id, otherStaff.id, deductionOnlyReview, payrollActor);
  await assert.rejects(closePayrollPeriod(clinicId, afterBoth.id, afterBoth.revision, payrollActor), /finish confirmed payouts/i);
  const deductionOnly = await appendPayrollEntry({ ...firstPayout, staff: otherStaff, periodId: afterBoth.id, amount: 0,
    reviewedLimit: deductionOnlyReview, operationId: crypto.randomUUID() });
  assert.deepEqual(deductionOnly.advanceAllocations, [{ advanceId: otherAdvance.id, minor: 50000 }]);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), otherStaff.id), 0);
  await closePayrollPeriod(clinicId, afterBoth.id, afterBoth.revision, payrollActor);
  const deductionLimit = doc(db, 'clinics', clinicId, 'payrollPeriods', afterBoth.id, 'payoutLimits', otherStaff.id);
  const deductionSummary = doc(db, 'clinics', clinicId, 'payrollPeriods', afterBoth.id, 'payoutState', 'summary');
  const deductionReservation = doc(db, 'clinics', clinicId, 'payrollReconciliations', otherStaff.id);
  const reverseDeductionOnly = await sendPayroll(clinicId, payrollActor, {
    action: 'reverse', entryId: deductionOnly.id, note: 'Fictional withholding reversed after close',
  });
  assert.equal(reverseDeductionOnly.amount, 0);
  assert.deepEqual(reverseDeductionOnly.advanceAllocations, [{ advanceId: otherAdvance.id, minor: -50000 }]);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), otherStaff.id), 500);
  assert.equal((await getDoc(deductionSummary)).data().unpaidCount, 1);
  assert.equal((await getDoc(deductionReservation)).data().reservedAdvanceMinor, 50000);
  const deductionCorrection = { ...firstPayout, staff: otherStaff, periodId: afterBoth.id, amount: 0,
    reviewedLimit: deductionOnlyReview, note: 'Fictional deduction-only correction', operationId: crypto.randomUUID() };
  const restoredDeduction = await appendPayrollEntry(deductionCorrection);
  assert.equal(restoredDeduction.amount, 0);
  assert.equal(restoredDeduction.closedPeriodCorrection, true);
  assert.equal(restoredDeduction.advanceDeductionMinor, 50000);
  assert.deepEqual(restoredDeduction.advanceAllocations, [{ advanceId: otherAdvance.id, minor: 50000 }]);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), otherStaff.id), 0);
  assert.equal((await getDoc(deductionLimit)).data().paidMinor, 0);
  assert.equal((await getDoc(deductionLimit)).data().deductionPosted, true);
  assert.equal((await getDoc(deductionSummary)).data().unpaidCount, 0);
  assert.equal((await getDoc(deductionReservation)).data().reservedAdvanceMinor, 0);
  const oldOtherLimit = admin.doc(`clinics/${clinicId}/payrollPeriods/${duplicatePeriod.id}/payoutLimits/${otherStaff.id}`);
  await oldOtherLimit.set({ approvedMinor: 50000, paidMinor: 0 });
  await legacySummary.set({ unpaidCount: 1, lastStaffId: otherStaff.id });
  await appendPayrollEntry({ clinicId, actor: payrollActor, staff: otherStaff, type: 'advance', direction: 'out', amount: 100 });
  const oldOtherPayout = { ...firstPayout, staff: otherStaff, periodId: duplicatePeriod.id, amount: 100,
    reviewedLimit: { approvedMinor: 50000, paidMinor: 0 }, operationId: crypto.randomUUID() };
  await assert.rejects(appendPayrollEntry(oldOtherPayout), /reconcile historical/i);
  const historicalReview = { action: 'reconcile-advances', staffId: otherStaff.id, amountMinor: 2000, note: 'Fictional historical payroll evidence' };
  const memberProfileRevision = (await getDoc(profileRef)).data().revision;
  const payoutCompensationRef = doc(db, 'clinics', clinicId, 'payrollPeriods', payoutPeriod.id,
    'compensations', staff.id);
  await signInWithEmailAndPassword(auth, emails.editor, password);
  const memberActor = { uid: editor.uid, isCurrent: () => true };

  // Members keep the staff roster and their ordinary audit access.
  assert.equal((await getDoc(staffRef)).data().name, staff.name);
  const memberRoster = await saveStaffMember(clinicId,
    { ...editedStaff, position: 'Member roster update' }, undefined, memberActor);
  assert.equal(memberRoster.position, 'Member roster update', 'members retain roster editing');
  const licensedVetData = {
    ...staffPayload,
    name: 'Dr. Licensed Vet',
    prcLicense: 'PRC-0012345',
    ptrNumber: 'PTR-9876543',
    tinNumber: '123-456-789-000',
    s2Number: 'S2-004567'
  };
  const licensedVet = await mutateClinicalRecord({
    clinicId, collection: 'staff', id: 'VET-LICENSED', expectedRevision: null, action: 'save',
    data: licensedVetData
  });
  const licensedVetRef = doc(db, 'clinics', clinicId, 'staff', licensedVet.id);
  const licensedVetSnap = (await getDoc(licensedVetRef)).data();
  assert.equal(licensedVetSnap.prcLicense, 'PRC-0012345');
  assert.equal(licensedVetSnap.ptrNumber, 'PTR-9876543');
  assert.equal(licensedVetSnap.tinNumber, '123-456-789-000');
  assert.equal(licensedVetSnap.s2Number, 'S2-004567');
  await mutateClinicalRecord({
    clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: licensedVet.revision, action: 'save',
    data: { ...licensedVetData, prcLicense: 'PRC-0099999' }
  });
  assert.equal((await getDoc(licensedVetRef)).data().prcLicense, 'PRC-0099999');
  pass('member creates and updates staff license credentials via auditedMutation');
  await denied('staff prcLicense rejects oversized string', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, prcLicense: 'L'.repeat(61) }
    })
  );
  await denied('staff prcLicense rejects non-string value', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, prcLicense: 123456 }
    })
  );
  await denied('staff ptrNumber rejects oversized string', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, ptrNumber: 'P'.repeat(61) }
    })
  );
  await denied('staff tinNumber rejects oversized string', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, tinNumber: 'T'.repeat(61) }
    })
  );
  await denied('staff s2Number rejects oversized string', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, s2Number: 'S'.repeat(61) }
    })
  );
  await denied('staff rejects unknown credential field', () =>
    mutateClinicalRecord({
      clinicId, collection: 'staff', id: licensedVet.id, expectedRevision: 2, action: 'save',
      data: { ...licensedVetData, unknownCredential: 'extra' }
    })
  );
  await denied('staff license credentials still require auditedMutation', () =>
    setDoc(doc(db, 'clinics', clinicId, 'staff', 'unaudited-licensed'), licensedVetData)
  );
  const memberAudit = await getDocs(collection(db, 'clinics', clinicId, 'auditEvents'));
  assert.ok(memberAudit.size > 0, 'members retain audit access');
  assert.equal(memberAudit.docs.some(row => ['rate', 'payBasis', 'amount', 'baseMinor']
    .some(field => field in row.data())), false, 'audit payloads never carry compensation values');

  // Pay rates, payroll periods, approvals, ledger, advances and corrections are
  // owner-only in Firestore itself, not just in the UI.
  await denied('a member cannot read pay rates', () => getDoc(profileRef));
  await denied('a member cannot list pay rates', () => getDocs(collection(db, 'clinics', clinicId, 'payProfiles')));
  await denied('a member cannot save pay rates', () => saveStaffMember(clinicId,
    { ...memberRoster, position: 'Member rate edit' },
    { payBasis: 'monthly', rate: 15000, revision: memberProfileRevision },
    memberActor));
  await denied('a member cannot read a payroll period', () => getDoc(periodRef));
  await denied('a member cannot list payroll periods', () =>
    getDocs(collection(db, 'clinics', clinicId, 'payrollPeriods')));
  await denied('a member cannot read a payout limit', () => getDoc(payoutLimit));
  await denied('a member cannot read the payroll ledger', () =>
    getDocs(collection(db, 'clinics', clinicId, 'payrollLedger')));
  await denied('a member cannot read the payroll ledger head', () => getDoc(ledgerHead));
  await denied('a member cannot read payroll reservations', () =>
    getDoc(doc(db, 'clinics', clinicId, 'payrollReconciliations', staff.id)));
  await denied('a member cannot read gross compensation', () => getDoc(payoutCompensationRef));
  await denied('a member cannot read the period-close summary', () =>
    getDoc(doc(db, 'clinics', clinicId, 'payrollPeriods', payoutPeriod.id, 'payoutState', 'summary')));

  // Direct client writes are denied even when a member bypasses the UI.
  await denied('a member cannot create a payroll period', () =>
    createPayrollPeriod(clinicId, '2027-01-04', '2027-01-10', memberActor));
  await denied('a member cannot close a payroll period', () =>
    closePayrollPeriod(clinicId, duplicatePeriod.id, duplicatePeriod.revision, memberActor));
  await denied('a member cannot write a payout limit', () =>
    setDoc(payoutLimit, { approvedMinor: 1, paidMinor: 0 }));
  await denied('a member cannot write a payroll ledger entry', () =>
    setDoc(doc(collection(db, 'clinics', clinicId, 'payrollLedger')), {
      seq: 99, type: 'adjustment', direction: 'in', staffId: staff.id, staffName: staff.name,
      amount: 1, periodId: '', note: '', createdBy: editor.uid, prevHash: hash64, hash: hash64,
      createdAt: serverTimestamp()
    }));
  await denied('a member cannot write gross compensation', () =>
    setDoc(payoutCompensationRef, { baseMinor: 250000, rate: 500, payBasis: 'daily' }));

  // The trusted service rejects direct member commands for every payroll action.
  const memberCommands = [
    { action: 'approve', staffId: staff.id, periodId: duplicatePeriod.id, operationId: crypto.randomUUID(),
      reviewed: { approvedMinor: 1, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 0, advanceDeductionMinor: 0 } },
    { action: 'payout', staffId: staff.id, periodId: duplicatePeriod.id, operationId: crypto.randomUUID(),
      amountMinor: 100, reviewed: { approvedMinor: 1, paidMinor: 0 }, note: 'Fictional member attempt' },
    { action: 'entry', staffId: staff.id, periodId: duplicatePeriod.id, operationId: crypto.randomUUID(),
      type: 'advance', direction: 'out', amountMinor: 100, note: 'Fictional member attempt' },
    { action: 'reverse', entryId: advance.id, note: 'Fictional member attempt' },
    { action: 'void', staffId: staff.id, periodId: duplicatePeriod.id, note: 'Fictional member attempt' },
    historicalReview,
  ];
  for (const command of memberCommands) {
    await assert.rejects(sendPayroll(clinicId, memberActor, command), /payroll access/i);
  }
  pass('direct member payroll commands are denied by the trusted service');
  await signInWithEmailAndPassword(auth, emails.owner, password);

  // Closing and a reversal race without stranding money. The reversal remains
  // valid after closure; if closure wins, only a reasoned correction can settle it.
  const racePeriod = await createPayrollPeriod(clinicId, '2026-12-14', '2026-12-20', payrollActor);
  const raceReview = { approvedMinor: 50000, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 0, advanceDeductionMinor: 0 };
  await confirmPayrollPayoutLimit(clinicId, racePeriod.id, otherStaff.id, raceReview, payrollActor);
  const racePayout = await appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff: otherStaff, amount: 500, periodId: racePeriod.id,
    reviewedLimit: { approvedMinor: 50000, paidMinor: 0 }, operationId: crypto.randomUUID(),
  });
  const raceReverse = { action: 'reverse', entryId: racePayout.id, note: 'Fictional closure race reversal' };
  const [closeRace, reverseRace] = await Promise.allSettled([
    closePayrollPeriod(clinicId, racePeriod.id, racePeriod.revision, payrollActor),
    sendPayroll(clinicId, payrollActor, raceReverse),
  ]);
  assert.equal(reverseRace.status, 'fulfilled', 'a reversal after closure remains settleable');
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'payrollPeriods', racePeriod.id))).data().status,
    closeRace.status === 'fulfilled' ? 'closed' : 'open');
  const raceLimit = doc(db, 'clinics', clinicId, 'payrollPeriods', racePeriod.id, 'payoutLimits', otherStaff.id);
  const raceSummary = doc(db, 'clinics', clinicId, 'payrollPeriods', racePeriod.id, 'payoutState', 'summary');
  assert.equal((await getDoc(raceLimit)).data().paidMinor, 0);
  await appendPayrollEntry({
    clinicId, actor: payrollActor, type: 'payout', direction: 'out', staff: otherStaff, amount: 500, periodId: racePeriod.id,
    reviewedLimit: { approvedMinor: 50000, paidMinor: 0 }, note: 'Fictional race settlement', operationId: crypto.randomUUID(),
  });
  assert.equal((await getDoc(raceLimit)).data().paidMinor, 50000);
  assert.equal((await getDoc(raceSummary)).data().unpaidCount, 0);
  const raceSettlements = (await listPayrollEntries(clinicId))
    .filter(entry => entry.periodId === racePeriod.id && entry.type === 'payout')
    .sort((a, b) => a.seq - b.seq);
  assert.equal(raceSettlements.at(-1).closedPeriodCorrection, closeRace.status === 'fulfilled');
  assert.equal((await verifyPayrollChain(await listPayrollEntries(clinicId), await getPayrollHead(clinicId))).ok, true);

  // A member cannot replay or inspect the owner's payroll operation.
  const headBeforeActorReplay = await getPayrollHead(clinicId);
  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails.editor, password);
  const editorActor = { uid: editor.uid, isCurrent: () => true };
  await assert.rejects(appendPayrollEntry({ ...recordedCorrection, actor: editorActor }), /payroll access/i);
  await assert.rejects(sendPayroll(clinicId, editorActor, closedReverse), /payroll access/i);
  await signInWithEmailAndPassword(auth, emails.owner, password);
  assert.deepEqual(await getPayrollHead(clinicId), headBeforeActorReplay);
  const ownerActor = { uid: owner.uid, isCurrent: () => true };
  const reconciliation = await sendPayroll(clinicId, ownerActor, historicalReview);
  assert.equal((await sendPayroll(clinicId, ownerActor, historicalReview)).id, reconciliation.id);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), otherStaff.id), 80);
  await appendPayrollEntry({ ...oldOtherPayout, actor: ownerActor });
  assert.equal((await oldOtherLimit.get()).get('approvedMinor'), 50000);
  assert.equal((await oldOtherLimit.get()).get('paidMinor'), 10000);

  const voidDeductionApproval = { action: 'void', staffId: otherStaff.id, periodId: afterBoth.id,
    note: 'Fictional incorrect closed-period approval' };
  await assert.rejects(sendPayroll(clinicId, ownerActor, voidDeductionApproval), /reverse recorded payouts and deductions/i);
  await sendPayroll(clinicId, ownerActor, {
    action: 'reverse', entryId: restoredDeduction.id, note: 'Fictional second withholding reversal',
  });
  const racingCorrection = { ...deductionCorrection, actor: ownerActor, operationId: crypto.randomUUID() };
  const headBeforeVoidRace = await getPayrollHead(clinicId);
  const [correctionRace, voidRace] = await Promise.allSettled([
    appendPayrollEntry(racingCorrection), sendPayroll(clinicId, ownerActor, voidDeductionApproval),
  ]);
  assert.equal([correctionRace, voidRace].filter(result => result.status === 'fulfilled').length, 1);
  const voidWon = voidRace.status === 'fulfilled';
  if (voidWon) {
    assert.match(correctionRace.reason.message, /active payout limit/i);
    assert.deepEqual(await getPayrollHead(clinicId), headBeforeVoidRace);
  } else {
    assert.match(voidRace.reason.message, /reverse recorded payouts and deductions/i);
    assert.deepEqual(await getPayrollHead(clinicId), { seq: headBeforeVoidRace.seq + 1, hash: correctionRace.value.hash });
  }
  const settledLimit = (await getDoc(deductionLimit)).data();
  assert.equal(!!settledLimit.voided, voidWon);
  assert.equal(settledLimit.deductionPosted, !voidWon);
  assert.equal(settledLimit.paidMinor, 0);
  assert.equal(advanceBalanceForStaff(await listPayrollEntries(clinicId), otherStaff.id), voidWon ? 580 : 80);
  assert.equal((await getDoc(deductionSummary)).data().unpaidCount, 0);
  assert.equal((await getDoc(deductionReservation)).data().reservedAdvanceMinor, 0);
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'payrollPeriods', afterBoth.id))).data().status, 'closed');
  if (!voidWon) {
    await sendPayroll(clinicId, ownerActor, {
      action: 'reverse', entryId: correctionRace.value.id, note: 'Fictional correction reversed before void',
    });
    await sendPayroll(clinicId, ownerActor, voidDeductionApproval);
  }
  await assert.rejects(appendPayrollEntry({ ...racingCorrection, operationId: crypto.randomUUID() }), /active payout limit/i);
  assert.equal((await verifyPayrollChain(await listPayrollEntries(clinicId), await getPayrollHead(clinicId))).ok, true);
  assert.equal((await getDocs(collection(db, 'clinics', clinicId, 'payrollPeriods'))).size, 7);
  assert.equal((await getDoc(payoutLimit)).data().approvedMinor, 313333);
  assert.equal((await getDoc(profileRef)).data().rate, 14000);
  await denied('Owner cannot delete payroll audit events', () => deleteDoc(payrollEvents[0].ref));

  // Approval freezes PHP 500/day gross, the PHP 400 deduction, and the PHP
  // 2,100 cash limit. Closure must keep those values after later rate changes.
  const historyStaff = await saveStaffMember(clinicId,
    { ...staffPayload, name: 'Fictional historical employee' },
    { payBasis: 'daily', rate: 500 }, ownerActor);
  const historyPeriod = await createPayrollPeriod(clinicId, '2026-12-21', '2026-12-25', ownerActor);
  const historyProfileRef = doc(db, 'clinics', clinicId, 'payProfiles', historyStaff.id);
  const historyLimitRef = doc(db, 'clinics', clinicId, 'payrollPeriods', historyPeriod.id, 'payoutLimits', historyStaff.id);
  const historyCompensationRef = doc(db, 'clinics', clinicId, 'payrollPeriods', historyPeriod.id, 'compensations', historyStaff.id);
  await appendPayrollEntry({ clinicId, actor: ownerActor, staff: historyStaff, type: 'advance', direction: 'out', amount: 400 });
  const historyReview = { approvedMinor: 210000, paidMinor: 0, unassignedPaidMinor: 0, availableMinor: 0,
    advanceDeductionMinor: 40000 };
  await confirmPayrollPayoutLimit(clinicId, historyPeriod.id, historyStaff.id, historyReview, ownerActor);
  const frozen = payrollCompensationFromData((await getDoc(historyCompensationRef)).data());
  assert.equal(frozen.baseMinor, 250000, 'approved PHP 2,500 gross is frozen');
  assert.equal(frozen.payBasis, 'daily');
  assert.equal(frozen.rate, 500);
  assert.equal(frozen.approvedMinor, 210000);
  assert.equal(frozen.advanceDeductionMinor, 40000);
  assert.equal((await getDoc(historyLimitRef)).data().baseMinor, undefined,
    'the member-readable payout limit does not expose the gross');
  await appendPayrollEntry({
    clinicId, actor: ownerActor, type: 'payout', direction: 'out', staff: historyStaff, amount: 2100,
    periodId: historyPeriod.id, operationId: crypto.randomUUID(),
    reviewedLimit: { approvedMinor: 210000, paidMinor: 0, advanceDeductionMinor: 40000, deductionPosted: false },
  });
  const historyProfile = (await getDoc(historyProfileRef)).data();
  const changedHistoryStaff = await saveStaffMember(clinicId, historyStaff,
    { payBasis: 'daily', rate: 600, revision: historyProfile.revision }, ownerActor);
  await closePayrollPeriod(clinicId, historyPeriod.id, historyPeriod.revision, ownerActor);
  const closedHistory = (await listPayrollPeriods(clinicId)).find(row => row.id === historyPeriod.id);
  const historyEntries = await listPayrollEntries(clinicId);
  const closedFrozen = payrollCompensationFromData((await getDoc(historyCompensationRef)).data());
  const historyBalance = payrollBalanceForPeriod({ payBasis: 'daily', rate: 600 }, closedHistory,
    historyEntries, historyStaff.id, 40000, closedFrozen);
  assert.equal(historyBalance.base, 2500, 'the closed five-day gross stays PHP 2,500');
  assert.equal(historyBalance.approvedMinor, 210000);
  assert.equal(historyBalance.remaining, 0);
  const afterCloseProfile = (await getDoc(historyProfileRef)).data();
  const deactivatedHistoryStaff = await saveStaffMember(clinicId, { ...changedHistoryStaff, active: false },
    { payBasis: 'daily', rate: 700, revision: afterCloseProfile.revision }, ownerActor);
  assert.equal(deactivatedHistoryStaff.active, false);
  const afterCloseFrozen = payrollCompensationFromData((await getDoc(historyCompensationRef)).data());
  assert.equal(payrollBalanceForPeriod({ payBasis: 'daily', rate: 700 }, closedHistory,
    historyEntries, historyStaff.id, 40000, afterCloseFrozen).base, 2500);

  await signInWithEmailAndPassword(auth, emails.editor, password);
  await denied('a member cannot read a confidential compensation snapshot', () => getDoc(historyCompensationRef));
  await denied('a member cannot list confidential compensation snapshots', () =>
    getDocs(collection(db, 'clinics', clinicId, 'payrollPeriods', historyPeriod.id, 'compensations')));
  await denied('a member cannot read the historical payout limit', () => getDoc(historyLimitRef));
  await denied('a member cannot read the historical payroll period', () =>
    getDoc(doc(db, 'clinics', clinicId, 'payrollPeriods', historyPeriod.id)));
  assert.equal((await getDoc(doc(db, 'clinics', clinicId, 'staff', historyStaff.id))).exists(), true,
    'members retain staff roster access after payroll closes');
  await signInWithEmailAndPassword(auth, emails.owner, password);

  const legacyClosed = (await listPayrollPeriods(clinicId)).find(row => row.id === period.id);
  const legacyBalance = payrollBalanceForPeriod({ payBasis: 'monthly', rate: 14000 }, legacyClosed,
    await listPayrollEntries(clinicId), staff.id);
  assert.equal(legacyBalance.baseRecorded, false, 'legacy closed periods never borrow the current rate');
  assert.equal(legacyBalance.base, null);
  assert.equal(legacyBalance.remaining, null);

  // --- Outsider ---
  await signUp(emails.outsider);
  await denied('outsider cannot read clinic data', () => getDoc(patientRef));
  await denied('outsider cannot change AI setting', () => updateDoc(clinicRef, { aiEnabled: true }));
  await denied('outsider cannot update clinic letterhead', () => updateDoc(clinicRef, { address: 'Unauthorized Rd' }));
  await denied('outsider cannot read staff', () => getDocs(collection(db, 'clinics', clinicId, 'staff')));
  await denied('outsider cannot append ledger entries', () =>
    appendLedgerEntry(clinicId, { id: staffRef.id, name: staffPayload.name })
  );
  await assert.rejects(sendPayroll(clinicId, { uid: auth.currentUser.uid, isCurrent: () => true }, reverse), /payroll access/i);

  await verifyCurrentEmail();
  const legacyViewer = await seedLegacyInvite(clinicId, 'Member Renamed Clinic', emails.outsider, 'viewer', owner);
  const legacyEditor = await seedLegacyInvite(clinicId, 'Member Renamed Clinic', emails.outsider, 'editor', owner);
  await assert.rejects(() => acceptClinicInvitation(clinicId, legacyViewer.id, {
    uid: auth.currentUser.uid, email: emails.outsider, displayName: 'Legacy invitee'
  }), /new Member invitation/);
  await denied('legacy Viewer invitation requires reissue in the rules', () =>
    acceptInvite(clinicId, 'Member Renamed Clinic', legacyViewer, 'member')
  );
  const legacyMembership = await acceptClinicInvitation(clinicId, legacyEditor.id, {
    uid: auth.currentUser.uid, email: emails.outsider, displayName: 'Legacy invitee'
  });
  assert.equal(legacyMembership.role, 'member');
  pass('legacy Editor invitation creates a Member');

  await signInWithEmailAndPassword(auth, emails.editor, password);
  assert.equal((await getDoc(clinicRef)).data().ownerId, owner.uid);
  await denied('a member cannot read the payroll ledger after rejoining', () => getDoc(ledgerRef));
  assert.equal((await getDoc(staffRef)).exists(), true, 'a rejoined member retains roster access');

  const newClinic = await createClientClinic({ uid: editor.uid, email: editor.email, displayName: 'Fictional creator' }, 'Empty chronology clinic');
  const historyMarker = doc(db, 'clinics', newClinic.clinicId, 'workspaceConfig', 'consultationHistory');
  assert.equal((await getDoc(historyMarker)).data()?.state, 'ready');
  await denied('new Owner cannot rewrite the consultation readiness marker', () => updateDoc(historyMarker, { state: 'preparing' }));
  await denied('an existing clinic Owner cannot bypass consultation history migration', async () => {
    await signInWithEmailAndPassword(auth, emails.owner, password);
    return setDoc(doc(db, 'clinics', clinicId, 'workspaceConfig', 'consultationHistory'), { state: 'ready' });
  });

  // --- Private user e-signature & personal profile (/users/{uid}/profile/account) ---
  const validSig = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ownerProfileRef = doc(db, 'users', owner.uid, 'profile', 'account');
  await setDoc(ownerProfileRef, { signatureDataUrl: validSig, updatedAt: serverTimestamp() });
  assert.equal((await getDoc(ownerProfileRef)).data()?.signatureDataUrl, validSig);
  await setDoc(ownerProfileRef, {
    displayName: 'Dr. Owner, DVM',
    prcLicense: 'PRC-001122',
    ptrNumber: 'PTR-998877',
    tinNumber: '123-456-789',
    s2Number: 'S2-001',
    signatureDataUrl: validSig,
    updatedAt: serverTimestamp(),
  });
  assert.equal((await getDoc(ownerProfileRef)).data()?.prcLicense, 'PRC-001122');
  await setDoc(ownerProfileRef, {
    displayName: 'Dr. Owner, DVM',
    prcLicense: 'PRC-001122',
    updatedAt: serverTimestamp(),
  });
  pass('user can create, read, and update their own personal profile & e-signature');

  // --- Clinic logo in letterhead ---
  await updateDoc(clinicRef, { logoDataUrl: validSig });
  assert.equal((await getDoc(clinicRef)).data()?.logoDataUrl, validSig);
  await updateDoc(clinicRef, { logoDataUrl: '' });
  assert.equal((await getDoc(clinicRef)).data()?.logoDataUrl, '');
  await denied('clinic letterhead rejects SVG logo', () =>
    updateDoc(clinicRef, { logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })
  );
  pass('clinic letterhead accepts bounded PNG logo and clears cleanly');

  await denied('user cannot write oversized personal PRC license', () =>
    setDoc(ownerProfileRef, { prcLicense: 'X'.repeat(61), updatedAt: serverTimestamp() })
  );

  await denied('user cannot list their profile subcollection', () =>
    getDocs(collection(db, 'users', owner.uid, 'profile'))
  );
  await denied('user cannot write a non-account profile document', () =>
    setDoc(doc(db, 'users', owner.uid, 'profile', 'other'), { signatureDataUrl: validSig, updatedAt: serverTimestamp() })
  );
  await denied('user cannot write a non-PNG signature', () =>
    setDoc(ownerProfileRef, { signatureDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', updatedAt: serverTimestamp() })
  );
  await denied('user cannot write an oversized signature', () =>
    setDoc(ownerProfileRef, { signatureDataUrl: 'data:image/png;base64,' + 'A'.repeat(150001), updatedAt: serverTimestamp() })
  );
  await denied('user cannot write extra fields to their account profile', () =>
    setDoc(ownerProfileRef, { signatureDataUrl: validSig, updatedAt: serverTimestamp(), role: 'admin' })
  );

  await signInWithEmailAndPassword(auth, emails.editor, password);
  await denied('another user cannot read another user e-signature', () => getDoc(ownerProfileRef));
  await denied('another user cannot overwrite another user e-signature', () =>
    setDoc(ownerProfileRef, { signatureDataUrl: validSig, updatedAt: serverTimestamp() })
  );
  await denied('another user cannot delete another user e-signature', () => deleteDoc(ownerProfileRef));

  await signInWithEmailAndPassword(auth, emails.owner, password);
  await deleteDoc(ownerProfileRef);
  assert.equal((await getDoc(ownerProfileRef)).exists(), false);
  pass('user can delete their own e-signature profile');

  console.log('\nAll Firestore rule scenarios passed.');
} finally {
  await payrollService?.close();
  if (payrollAdmin) await deleteAdmin(payrollAdmin);
  await signOut(auth).catch(() => {});
  await deleteApp(app);
}
