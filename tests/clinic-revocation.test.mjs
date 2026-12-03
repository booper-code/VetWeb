import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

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
  const sandbox = { exports: {}, window: {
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
  page.clearClinicAccessRevoked('user-b', 'clinic-1');
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  page.clearClinicAccessRevoked('user-a', 'clinic-1');
  assert.equal(page.isClinicAccessRevoked('user-a', 'clinic-1'), false);
});

test('a revocation marker survives a reload and only clears for that clinic', () => {
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  openPage(localStorage, sessionStorage).markClinicAccessRevoked('user-a', 'clinic-1');
  const reloaded = openPage(localStorage, sessionStorage);
  assert.equal(reloaded.isClinicAccessRevoked('user-a', 'clinic-1'), true);
  reloaded.clearClinicAccessRevoked('user-a', 'clinic-1');
  assert.equal(openPage(localStorage, sessionStorage).isClinicAccessRevoked('user-a', 'clinic-1'), false);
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
    reloaded.clearClinicAccessRevoked('user-a', 'clinic-1');
    assert.equal(openPage(...stores).isClinicAccessRevoked('user-a', 'clinic-1'), false);
  }
});
