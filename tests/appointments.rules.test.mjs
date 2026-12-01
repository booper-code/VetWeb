import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth';
import * as fs from 'firebase/firestore';

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) throw new Error('Local emulators are required.');
const projectId = 'demo-vetcloud-rules';
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compile = async (file, replacements = {}) => {
  let source = await readFile(new URL(`../lib/${file}`, import.meta.url), 'utf8');
  for (const [from, to] of Object.entries(replacements)) source = source.replaceAll(from, to);
  return url(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText);
};
const handles = url('export const initializeFirebase = async () => globalThis.__appointmentHandles;');
const mutationUrl = await compile('clinical-mutations.ts', { '@/lib/firebase': handles });
const valuesUrl = await compile('appointment-values.ts');
const clinicPagesUrl = await compile('clinic-pages.ts', {
  '@/lib/firebase': handles, '@/lib/stock-alert-values': await compile('stock-alert-values.ts'),
});
const appointmentUrl = await compile('appointments.ts', {
  '@/lib/firebase': handles, '@/lib/clinical-mutations': mutationUrl, '@/lib/appointment-values': valuesUrl,
  '@/lib/clinic-pages': clinicPagesUrl,
});
const { saveAppointment, loadAppointmentsPage } = await import(appointmentUrl);
const { mutateClinicalRecord } = await import(mutationUrl);
const { defaultAppointmentWindow, appointmentWindowBounds } = await import(valuesUrl);

test('appointments are bounded, clinic-scoped, audited and role-protected', async t => {
  const clients = {};
  const clinicId = `appointments-${Date.now()}`;
  const ref = (client, collection, id, clinic = clinicId) => fs.doc(client.db, 'clinics', clinic, collection, id);
  const denied = operation => assert.rejects(operation, error => error.code === 'permission-denied');
  const select = role => { const client = clients[role]; globalThis.__appointmentHandles = { ...client, firestore: fs }; return client; };
  const draft = { patientId: 'patient', type: 'Vaccination', status: 'scheduled',
    dueAt: new Date(Date.now() + 3600000).toISOString(), durationMinutes: 30, notes: 'Synthetic appointment', occurredAt: null };
  try {
    for (const role of ['owner', 'editor', 'viewer', 'outsider']) {
      const app = initializeApp({ apiKey: 'fake-key', projectId }, `${clinicId}-${role}`);
      const auth = getAuth(app); connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const db = fs.getFirestore(app); const [hostname, port] = host.split(':');
      fs.connectFirestoreEmulator(db, hostname, Number(port));
      await createUserWithEmailAndPassword(auth, `${clinicId}-${role}@example.com`, 'AppointmentFixture123!');
      clients[role] = { app, auth, db };
    }
    const owner = select('owner'), uid = owner.auth.currentUser.uid;
    const bootstrap = fs.writeBatch(owner.db);
    bootstrap.set(fs.doc(owner.db, 'clinics', clinicId), { name: 'Synthetic appointments', ownerId: uid, createdAt: fs.serverTimestamp() });
    bootstrap.set(ref(owner, 'members', uid), { uid, email: owner.auth.currentUser.email, displayName: 'Fixture', role: 'owner', createdAt: fs.serverTimestamp() });
    bootstrap.set(fs.doc(owner.db, 'users', uid, 'clinics', clinicId), { clinicId, clinicName: 'Synthetic appointments', role: 'owner', joinedAt: fs.serverTimestamp() });
    await bootstrap.commit();
    const writes = ['editor', 'viewer'].map(role => ({
      update: { name: `projects/${projectId}/databases/(default)/documents/clinics/${clinicId}/members/${clients[role].auth.currentUser.uid}`, fields: { role: { stringValue: role } } },
    }));
    const patient = { name: 'Synthetic patient', ownerName: 'Fixture', ownerContact: '+639123456789', ownerEmail: 'fixture@example.com' };
    writes.push({ update: {
      name: `projects/${projectId}/databases/(default)/documents/clinics/${clinicId}/patients/patient`,
      fields: Object.fromEntries(Object.entries(patient).map(([key, value]) => [key, { stringValue: value }])),
    } });
    const seeded = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
      method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }),
    });
    assert.equal(seeded.status, 200);
    const save = (id, expectedRevision = null, patch = {}) => saveAppointment({ clinicId, id, expectedRevision, draft: { ...draft, ...patch } });
    await t.test('owner creates an appointment with canonical patient details and a server audit', async () => {
      const saved = await save('visit');
      assert.equal(saved.patientName, patient.name);
      assert.equal(saved.revision, 1);
      const stored = (await fs.getDoc(ref(owner, 'appointments', 'visit'))).data();
      assert.equal(stored.createdBy, uid);
      assert.equal(stored.updatedBy, uid);
      assert.ok(stored.createdAt.toMillis() > 0);
      assert.equal((await fs.getDoc(ref(owner, 'auditHeads', 'appointments_visit'))).data().seq, 1);
    });
    await t.test('editor and viewer can read; outsiders and other-clinic paths are denied', async () => {
      for (const role of ['editor', 'viewer']) assert.equal((await fs.getDoc(ref(clients[role], 'appointments', 'visit'))).exists(), true);
      await denied(() => fs.getDoc(ref(clients.outsider, 'appointments', 'visit')));
      await denied(() => fs.getDoc(ref(owner, 'appointments', 'visit', `${clinicId}-foreign`)));
    });
    await t.test('outsiders cannot save an appointment', async () => {
      select('outsider'); await denied(() => save('outsider-denied')); select('owner');
    });
    await t.test('legacy viewer reschedules as a Member; stale edits are rejected', async () => {
      select('viewer');
      const saved = await save('visit', 1, { type: 'Follow-up' });
      assert.equal(saved.revision, 2);
      await assert.rejects(save('visit', 1), error => error.name === 'ClinicalConflictError');
      select('owner');
    });
    await t.test('same revision concurrent saves cannot both succeed', async () => {
      const attempts = await Promise.allSettled([save('visit', 2, { notes: 'First' }), save('visit', 2, { notes: 'Second' })]);
      assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal((await fs.getDoc(ref(owner, 'appointments', 'visit'))).data().revision, 3);
    });
    await t.test('backdated actual visits retain a separate current recorded timestamp', async () => {
      const occurredAt = new Date(Date.now() - 8 * 3600000).toISOString();
      const saved = await save('completed', null, { status: 'completed', occurredAt });
      assert.equal(saved.occurredAt, occurredAt);
      assert.ok(new Date(saved.createdAt) > new Date(saved.occurredAt));
    });
    const valid = (await fs.getDoc(ref(owner, 'appointments', 'visit'))).data();
    const direct = patch => mutateClinicalRecord({
      clinicId, collection: 'appointments', id: 'visit', expectedRevision: 3, action: 'save',
      data: { ...valid, ...patch, updatedAt: fs.serverTimestamp(), updatedBy: uid },
    });
    for (const [label, patch] of [
      ['malformed due date', { dueAt: 'tomorrow' }], ['negative duration', { durationMinutes: -1 }],
      ['fractional duration', { durationMinutes: 30.5 }], ['oversized notes', { notes: 'x'.repeat(2001) }],
      ['unknown field', { arbitraryToolData: 'denied' }], ['forged creation actor', { createdBy: clients.editor.auth.currentUser.uid }],
      ['forged creation time', { createdAt: fs.Timestamp.fromMillis(1) }], ['patient identity substitution', { patientId: 'foreign-patient' }],
      ['patient snapshot forgery', { patientName: 'Wrong patient' }],
      ['future actual visit', { status: 'completed', occurredAt: fs.Timestamp.fromMillis(Date.now() + 86400000) }],
      ['actual time on scheduled appointment', { occurredAt: fs.Timestamp.now() }],
    ]) await t.test(`rules reject direct audited write: ${label}`, () => denied(() => direct(patch)));

    await t.test('clinic-wide follow-up pages and audited contact leave the visit scheduled', async () => {
      const billingValues = await compile('billing-values.ts');
      const followValues = await compile('follow-up-values.ts', { '@/lib/billing-values': billingValues });
      const followUrl = await compile('follow-up.ts', { '@/lib/firebase': handles, '@/lib/appointments': appointmentUrl, '@/lib/clinic-pages': clinicPagesUrl,
        '@/lib/clinical-mutations': mutationUrl, '@/lib/follow-up-values': followValues });
      const { loadFollowUpPage, recordFollowUpContact } = await import(followUrl);
      const { followUpDayEndMs, currentFollowUpContact } = await import(followValues);
      const endMs = followUpDayEndMs(Date.now());
      const dueAt = new Date(endMs - 90 * 86400000).toISOString();
      const input = { clinicId, uid, endMs };
      const eligible = await save('follow-old', null, { dueAt, type: 'Follow-up' });
      const missed = await save('follow-missed', null, { dueAt, type: 'Follow-up', status: 'no-show' });
      const future = await save('follow-future', null, { dueAt: new Date(endMs).toISOString(), type: 'Follow-up' });
      const fixture = { patientName: 'Queue paging fixture', status: 'scheduled', type: 'Follow-up' };
      const listed = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
        method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes: Array.from({ length: 25 }, (_, index) => ({ update: {
          name: `projects/${projectId}/databases/(default)/documents/clinics/${clinicId}/appointments/follow-page-${String(index).padStart(2, '0')}`,
          fields: { ...Object.fromEntries(Object.entries(fixture).map(([k, v]) => [k, { stringValue: v }])),
            dueAt: { timestampValue: dueAt }, revision: { integerValue: '1' } },
        } })) }),
      });
      assert.equal(listed.status, 200);
      const first = await loadFollowUpPage(input);
      assert.equal(first.rows.length, 25);
      assert.ok(first.next);
      const second = await loadFollowUpPage({ ...input, after: first.next });
      const old = [...first.rows, ...second.rows].filter(row => row.id === 'follow-old' || row.id.startsWith('follow-page-'));
      assert.equal(old.length, 26);
      assert.equal(new Set(old.map(row => row.id)).size, 26);
      assert.ok([...first.rows, ...second.rows].every(row => row.id !== missed.id && row.id !== future.id && row.type === 'Follow-up'));
      const changeContact = patch => mutateClinicalRecord({ clinicId, collection: 'appointments', id: eligible.id,
        expectedRevision: eligible.revision, action: 'save', data: patch });
      const original = (await fs.getDoc(ref(owner, 'appointments', eligible.id))).data();
      const forged = { ...original, updatedAt: fs.serverTimestamp(), updatedBy: uid,
        followUpContact: { dueAt: original.dueAt, contactedAt: fs.serverTimestamp(), contactedBy: 'different-account' } };
      await denied(() => changeContact(forged));
      await denied(() => changeContact({ ...forged, notes: 'Different appointment details',
        followUpContact: { ...forged.followUpContact, contactedBy: uid } }));
      await assert.rejects(() => recordFollowUpContact({ ...input, row: missed }), /due follow-up/i);
      await assert.rejects(() => recordFollowUpContact({ ...input, row: future }), /due follow-up/i);
      const viewer = select('viewer');
      assert.equal((await loadFollowUpPage({ ...input, uid: viewer.auth.currentUser.uid })).rows.length, 25);
      const outsider = select('outsider');
      await denied(() => loadFollowUpPage({ ...input, uid: outsider.auth.currentUser.uid }));
      await denied(() => recordFollowUpContact({ ...input, uid: outsider.auth.currentUser.uid, row: eligible }));
      const editor = select('editor');
      const editorUid = editor.auth.currentUser.uid;
      const contacted = await recordFollowUpContact({ ...input, uid: editorUid, row: eligible });
      assert.equal(contacted.status, 'scheduled');
      assert.equal(currentFollowUpContact(contacted).contactedBy, editorUid);
      await assert.rejects(() => recordFollowUpContact({ ...input, uid: editorUid, row: eligible }), /changed/i);
      await assert.rejects(() => recordFollowUpContact({ ...input, uid: editorUid, row: contacted }), /already/i);
      select('owner');
      assert.equal((await fs.getDoc(ref(owner, 'auditHeads', `appointments_${eligible.id}`))).data().seq, 2);
      const note = await save(eligible.id, contacted.revision, { dueAt, type: 'Follow-up', notes: 'Retained on edit' });
      assert.deepEqual(note.followUpContact, contacted.followUpContact);
      const moved = await save(eligible.id, note.revision, { dueAt: new Date(endMs - 3600000).toISOString(), type: 'Follow-up' });
      assert.equal(currentFollowUpContact(moved), null);
      const recordedAgain = await recordFollowUpContact({ ...input, row: moved });
      assert.equal(currentFollowUpContact(recordedAgain).dueAt, moved.dueAt);
      select('viewer');
      const cleared = await recordFollowUpContact({ ...input, uid: viewer.auth.currentUser.uid, row: recordedAgain, contacted: false });
      select('owner');
      assert.equal(currentFollowUpContact(cleared), null);
      assert.equal(cleared.status, 'scheduled');
      assert.equal(cleared.dueAt, moved.dueAt);
      assert.equal((await fs.getDoc(ref(owner, 'auditHeads', `appointments_${eligible.id}`))).data().seq, cleared.revision);
    });
    await t.test('unaudited writes and all hard deletes are denied', async () => {
      await denied(() => fs.updateDoc(ref(owner, 'appointments', 'visit'), { notes: 'No audit' }));
      await denied(() => fs.deleteDoc(ref(owner, 'appointments', 'visit')));
      await denied(() => mutateClinicalRecord({ clinicId, collection: 'appointments', id: 'visit', expectedRevision: 3, action: 'delete' }));
    });
    await t.test('missing or cross-clinic patients cannot create appointments', async () => {
      await assert.rejects(save('missing-patient', null, { patientId: 'foreign-patient' }), /Patient not found/);
    });
    await t.test('an appointment prevents patient hard deletion and can still be cancelled after discharge', async () => {
      const record = { clinicId, collection: 'patients', id: 'patient', expectedRevision: 0 };
      await denied(() => mutateClinicalRecord({ ...record, action: 'delete' }));
      await mutateClinicalRecord({ ...record, action: 'save', data: { ...patient, status: 'Discharged' } });
      const saved = await save('visit', 3, { status: 'cancelled' });
      assert.equal(saved.status, 'cancelled');
      assert.equal(saved.patientId, 'patient');
      assert.equal(saved.patientName, patient.name);
      assert.equal(saved.revision, 4);
      assert.equal((await fs.getDoc(ref(owner, 'patients', 'patient'))).data().status, 'Discharged');
    });
    await t.test('an appointment created concurrently with a delete attempt retains its patient', async () => {
      const record = { clinicId, collection: 'patients', id: 'concurrent-patient' };
      await mutateClinicalRecord({ ...record, expectedRevision: null, action: 'save', data: patient });
      const [deletion, booking] = await Promise.allSettled([
        mutateClinicalRecord({ ...record, expectedRevision: 1, action: 'delete' }),
        save('concurrent-visit', null, { patientId: record.id }),
      ]);
      assert.equal(deletion.status, 'rejected');
      assert.equal(deletion.reason.code, 'permission-denied');
      assert.equal(booking.status, 'fulfilled', String(booking.reason));
      assert.equal(booking.value.patientId, record.id);
      assert.equal((await fs.getDoc(ref(owner, 'patients', record.id))).data().revision, 1);
    });
    await t.test('a legacy appointment whose patient is missing can still be cancelled', async () => {
      const patientId = 'legacy-deleted-patient';
      await mutateClinicalRecord({ clinicId, collection: 'patients', id: patientId, expectedRevision: null,
        action: 'save', data: patient });
      const scheduled = await save('legacy-orphan', null, { patientId });
      // Reproduce historical data using the emulator-only fixture credentials.
      const seededOrphan = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
        method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes: [{
          delete: `projects/${projectId}/databases/(default)/documents/clinics/${clinicId}/patients/${patientId}`,
        }] }),
      });
      assert.equal(seededOrphan.status, 200);
      const cancelled = await save(scheduled.id, scheduled.revision, { patientId, status: 'cancelled' });
      assert.equal(cancelled.status, 'cancelled');
      assert.equal(cancelled.patientId, patientId);
      assert.equal(cancelled.patientName, patient.name);
    });
    await t.test('bounded range pages handle equal timestamps without omissions or duplicates', async () => {
      const range = defaultAppointmentWindow(), bounds = appointmentWindowBounds(range);
      const due = new Date(new Date(bounds.start).getTime() + 12 * 3600000);
      // Seed only the local emulator, not the app protocol, to keep the test quick.
      const pagingWrites = [];
      for (let index = 0; index < 55; index++) pagingWrites.push({ update: {
        name: `projects/${projectId}/databases/(default)/documents/clinics/${clinicId}/appointments/page-${String(index).padStart(3, '0')}`,
        fields: { ...Object.fromEntries(Object.entries({ patientName: 'Paging fixture', status: 'scheduled', type: 'Checkup', id: 'incorrect-stored-id' }).map(([k, v]) => [k, { stringValue: v }])),
          dueAt: { timestampValue: due.toISOString() }, revision: { integerValue: '1' } },
      } });
      const response = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
        method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: pagingWrites }),
      });
      assert.equal(response.status, 200);
      const first = await loadAppointmentsPage(clinicId, range);
      assert.equal(first.records.length, 50); assert.equal(first.hasMore, true);
      const second = await loadAppointmentsPage(clinicId, range, first.cursor);
      assert.equal(second.hasMore, false);
      const all = [...first.records, ...second.records];
      assert.equal(new Set(all.map(row => row.id)).size, all.length);
      assert.equal(all.filter(row => row.id.startsWith('page-')).length, 55);
      assert.ok(all.every(row => row.id !== 'incorrect-stored-id'));
      const none = await loadAppointmentsPage(clinicId, { from: '2001-01-01', through: '2001-01-02' });
      assert.equal(none.records.length, 0);
      await denied(() => loadAppointmentsPage(`${clinicId}-foreign`, range));
    });
    await t.test('offline reads use the cached range; offline saves never queue', async () => {
      const range = defaultAppointmentWindow();
      await loadAppointmentsPage(clinicId, range);
      const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
      Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
      await fs.disableNetwork(owner.db);
      try {
        const cached = await loadAppointmentsPage(clinicId, range);
        assert.equal(cached.fromCache, true);
        assert.ok(cached.records.length > 0);
        await assert.rejects(save('offline-no-queue'), /not queued offline/);
      } finally {
        if (descriptor) Object.defineProperty(globalThis.navigator, 'onLine', descriptor);
        else delete globalThis.navigator.onLine;
        await fs.enableNetwork(owner.db);
      }
      assert.equal((await fs.getDoc(ref(owner, 'appointments', 'offline-no-queue'))).exists(), false);
    });
  } finally {
    delete globalThis.__appointmentHandles;
    await Promise.all(Object.values(clients).map(client => deleteApp(client.app)));
  }
});
