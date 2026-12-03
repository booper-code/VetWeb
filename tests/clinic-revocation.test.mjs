import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { loadSource } from './helpers/tsx-harness.mjs';

const source = ts.transpileModule(
  readFileSync(new URL('../lib/clinic-revocation.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

function openPage(localStorage = memoryStorage(), sessionStorage = memoryStorage()) {
  const sandbox = { exports: {}, crypto, window: {
    get localStorage() { return typeof localStorage === 'function' ? localStorage() : localStorage; },
    get sessionStorage() { return typeof sessionStorage === 'function' ? sessionStorage() : sessionStorage; },
  } };
  vm.runInNewContext(source, sandbox);
  return sandbox.exports;
}

test('revocation markers are scoped to the authenticated user and clinic', () => {
  const page = openPage();
  page.markClinicAccessRevoked('user-a', 'clinic-1');
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  assert.equal(page.isClinicAccessRevoked('user-b', 'clinic-1'), false);
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-2'), false);
  page.captureClinicRevocation('user-b', 'clinic-1').clearConfirmed();
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  page.captureClinicRevocation('user-a', 'clinic-1').clearConfirmed();
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), false);
});

test('a revocation marker survives a reload and only clears for that clinic', () => {
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  openPage(localStorage, sessionStorage).markClinicAccessRevoked('user-a', 'clinic-1');
  const reloaded = openPage(localStorage, sessionStorage);
  assert.equal(reloaded.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  reloaded.captureClinicRevocation('user-a', 'clinic-1').clearConfirmed();
  assert.equal(openPage(localStorage, sessionStorage).isClinicAccessRevoked('user-a', 'clinic-1'), false);
});

test('a legacy marker remains readable and clearing a newer marker retains its ordering evidence', () => {
  const localStorage = memoryStorage();
  localStorage.setItem('vetcloud.clinic-revocations.v1', JSON.stringify([JSON.stringify(['user-a', 'clinic-1'])]));
  const page = openPage(localStorage);
  const peer = openPage(localStorage);
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  const olderConfirmation = page.captureClinicRevocation('user-a', 'clinic-1');
  peer.markClinicAccessRevoked('user-a', 'clinic-1');
  const freshConfirmation = page.captureClinicRevocation('user-a', 'clinic-1');
  assert.equal(freshConfirmation.clearConfirmed(), true);
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), false);
  assert.equal(olderConfirmation.clearConfirmed(), false);
  assert.equal(freshConfirmation.isCurrent(), true);
});

test('only a server-confirmed missing membership is a revocation', () => {
  const page = openPage();
  assert.equal(page.isConfirmedMembershipRevocation({ fromCache: false, exists: false }), true);
  assert.equal(page.isConfirmedMembershipRevocation({ fromCache: true, exists: false }), false);
  assert.equal(page.isConfirmedMembershipRevocation({ fromCache: false, exists: true }), false);
  assert.equal(page.isConfirmedMembershipRevocation({ fromCache: true, exists: true }), false);
});

test('a throwing storage getter leaves the other store available for marker reads, writes and clears', () => {
  const blocked = () => { throw new Error('Storage access denied'); };
  for (const stores of [[blocked, memoryStorage()], [memoryStorage(), blocked]]) {
    const page = openPage(...stores);
    page.markClinicAccessRevoked('user-a', 'clinic-1');
    const reloaded = openPage(...stores);
    assert.equal(reloaded.isClinicAccessRevoked('user-a', 'clinic-1'), true);
    assert.deepEqual([...reloaded.revokedClinicIds('user-a')], ['clinic-1']);
    reloaded.captureClinicRevocation('user-a', 'clinic-1').clearConfirmed();
    assert.equal(openPage(...stores).isClinicAccessRevoked('user-a', 'clinic-1'), false);
  }
});

test('a connected picker checks canonical membership even when its index was cached without a marker', async () => {
  const revocations = openPage();
  const canonical = {
    'available-clinic': { role: 'member' },
  };
  const fs = {
    collection: (_db, ...path) => path,
    doc: (_db, ...path) => path,
    getDocs: async () => ({
      metadata: { fromCache: true, hasPendingWrites: false },
      docs: ['revoked-clinic', 'available-clinic'].map(id => ({
        id, data: () => ({ clinicName: id, role: 'owner' }),
      })),
    }),
    getDoc: async () => ({ exists: () => false }),
    getDocFromServer: async path => {
      const data = canonical[path[1]];
      if (!data) throw Object.assign(new Error('Permission denied'), { code: 'permission-denied' });
      return { exists: () => true, metadata: { hasPendingWrites: false }, data: () => data };
    },
  };
  const clinics = loadSource('../../lib/clinics.ts', {
    '@/lib/firebase': { initializeFirebase: async () => ({ db: {}, auth: { currentUser: { uid: 'user-a' } }, firestore: fs }) },
    '@/lib/clinic-role': loadSource('../../lib/clinic-role.ts'),
    '@/lib/clinic-revocation': revocations,
  }, { navigator: { onLine: true } });
  const result = await clinics.listUserClinics('user-a');
  assert.deepEqual(Array.from(result.clinics, entry => [entry.clinicId, entry.role]), [['available-clinic', 'member']]);
  assert.equal(await clinics.confirmClinicMembership('different-user', 'available-clinic'), null);
});
