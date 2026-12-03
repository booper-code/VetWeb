import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { openInventoryLotService } from './helpers/inventory-lot-service.mjs';
import { openAppointments } from './helpers/static-demo-browser.mjs';

const openDossierView = (page, name) => page.getByRole('navigation', { name: 'Patient dossier views' })
  .getByRole('button', { name, exact: true }).click();

const host = process.env.FIRESTORE_EMULATOR_HOST;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (![host, authHost].every(value => /^(127\.0\.0\.1|localhost):\d+$/.test(value ?? ''))) {
  throw new Error('Local Firestore and Auth emulators are required.');
}
const projectId = 'demo-vetcloud-rules';
const sdk = name => JSON.stringify(resolve(`node_modules/firebase/${name}/dist/esm/index.esm.js`));
const fixture = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import * as firebase from './lib/firebase';
  import * as device from './lib/offline-device';
  import Settings from './components/OfflineDeviceSettings';
  import {createUserWithEmailAndPassword, onAuthStateChanged} from 'firebase/auth';
  import {doc, getDoc} from 'firebase/firestore';
  let root = createRoot(document.getElementById('root'));
  let connection;
  function Screen({signedIn}) {
    return <><div id="records">{signedIn ? 'Synthetic cached record' : ''}</div>
      <Settings key={signedIn ? 'session' : 'login'} beforeClear={() => render(false)} /></>;
  }
  function render(signedIn = false) { root.render(<Screen signedIn={signedIn} />); }
  render();
  window.fixture = {
    ...firebase, ...device,
    async start() {
      connection = await firebase.initializeFirebase();
      const credential = await createUserWithEmailAndPassword(connection.auth, crypto.randomUUID() + '@example.com', 'OfflineFixture123!');
      onAuthStateChanged(connection.auth, user => render(Boolean(user)));
      return credential.user.uid;
    },
    async read(uid) {
      return (await getDoc(doc(connection.db, 'clinics', 'browser-' + uid, 'patients', 'synthetic'))).data();
    },
    async remount() { root.unmount(); root = createRoot(document.getElementById('root')); render(); },
    holdAuth() { window.authGate = new Promise(resolve => { window.releaseAuth = resolve; }); },
    async holdDatabase(name) {
      window.blocker = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      window.blocker.onversionchange = () => {};
    },
    closeDatabase() { window.blocker?.close(); },
    uid() { return connection?.auth.currentUser?.uid ?? null; },
  };
`;

const inventoryFixture = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {applyActionCode, signOut as firebaseSignOut} from 'firebase/auth';
  import {doc, getDocFromServer, updateDoc} from 'firebase/firestore';
  import * as firebase from './lib/firebase';
  import {isClinicAccessRevoked} from './lib/clinic-revocation';
  import App from './app/page';
  import OfflineStatus from './components/OfflineStatus';
  createRoot(document.getElementById('root')).render(<><OfflineStatus staticShell={false} /><App /></>);
  window.fixture = {
    ready: true,
    losePaymentResponse() { window.losePaymentResponse = true; },
    loseAcknowledgementResponse() { window.loseAckResponse = true; window.checkoutTransactions = 0; },
    loseInventoryImportResponse(id) {
      window.loseInventoryImportResponse = id;
      window.importResponseGate = new Promise(resolve => { window.releaseImportResponse = resolve; });
    },
    async verifyEmail(code) {
      const { auth } = await firebase.initializeFirebase();
      await applyActionCode(auth, code);
    },
    async signOut() {
      const { auth } = await firebase.initializeFirebase();
      await firebaseSignOut(auth);
    },
    async currentUserUid() {
      const { auth } = await firebase.initializeFirebase();
      return auth.currentUser?.uid ?? null;
    },
    async probeClinicAccess(clinicId) {
      const { db } = await firebase.initializeFirebase();
      let read, write;
      try {
        await getDocFromServer(doc(db, 'clinics', clinicId, 'patients', 'live-schedule-patient'));
        read = 'allowed';
      } catch (error) {
        read = error.code;
      }
      try {
        await updateDoc(doc(db, 'clinics', clinicId), { name: 'Fictional CSV release clinic' });
        write = 'allowed';
      } catch (error) {
        write = error.code;
      }
      return { read, write };
    },
    async isClinicRevoked(clinicId) {
      const { auth } = await firebase.initializeFirebase();
      return isClinicAccessRevoked(auth.currentUser.uid, clinicId);
    },
    async probeInventoryWrite(clinicId, itemCode) {
      const { db, firestore: fs } = await firebase.initializeFirebase();
      try {
        await fs.setDoc(fs.doc(db, 'clinics', clinicId, 'inventory', itemCode), {
          itemCode, itemName: 'Denied by rules', category: 'Supplies', stock: 1,
        });
        return 'allowed';
      } catch (error) {
        return error.code;
      }
    },
  };
`;
const gatewayOrigin = 'http://127.0.0.1:8787';

async function startFixture(contents = fixture, handleTools, inventoryLots = false, trustedPayroll = false) {
  const output = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'esm',
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_FIREBASE_STAGING_CONFIG': 'undefined',
      'process.env.NEXT_PUBLIC_IMAGE_WORKER_URL': 'undefined',
      'process.env.NEXT_PUBLIC_ASSISTANT_TOOLS_URL': handleTools ? JSON.stringify(gatewayOrigin) : 'undefined',
      'process.env.NEXT_PUBLIC_VETCLOUD_AI_DISABLED': 'undefined',
      'process.env.NEXT_PUBLIC_CSV_IMPORT_RECEIPTS': contents === inventoryFixture ? '"1"' : 'undefined',
      'process.env.NEXT_PUBLIC_VETCLOUD_SCHEDULING_DISABLED': 'undefined',
      'process.env.NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT': inventoryLots ? '"/inventory-lots"' : 'undefined',
      'process.env.NEXT_PUBLIC_PAYROLL_ENDPOINT': trustedPayroll ? '"/payroll"' : 'undefined',
    },
    plugins: [{
      name: 'emulator-only-sdk',
      setup(build) {
        build.onResolve({ filter: /^firebase\/(app|auth|firestore|firestore\/lite)$/ }, args => ({
          path: args.path.slice('firebase/'.length), namespace: 'emulator-sdk',
        }));
        build.onLoad({ filter: /.*/, namespace: 'emulator-sdk' }, args => {
          const original = sdk(args.path);
          const wrappers = {
            app: `export function initializeApp(config) { return real.initializeApp({...config, apiKey:'fake-key', projectId:'${projectId}'}); }`,
            auth: `const connected = new WeakSet();
              export function getAuth(app) {
                const auth = real.getAuth(app);
                if (!connected.has(auth)) {
                  real.connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings:true});
                  const ready = auth.authStateReady.bind(auth);
                  auth.authStateReady = async () => { await window.authGate; return ready(); };
                  connected.add(auth);
                }
                return auth;
              }`,
             'firestore/lite': `const connected = new WeakSet();
               export function getFirestore(app) {
                 const db = real.getFirestore(app);
                 if (!connected.has(db)) {
                   real.connectFirestoreEmulator(db, '${host.split(':')[0]}', ${Number(host.split(':')[1])});
                   connected.add(db);
                 }
                 return db;
               }`,
             firestore: `const connected = new WeakSet();
              export async function runTransaction(db, update, options) {
                window.checkoutTransactions = (window.checkoutTransactions ?? 0) + 1;
                const number = window.checkoutTransactions;
                const result = await real.runTransaction(db, update, options);
                // The second transaction after arming is the payment
                // acknowledgement. Lose its response only after it committed.
                if (number === 2 && window.loseAckResponse) {
                  window.loseAckResponse = false;
                  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
                  throw new Error('Connection lost after acknowledgement');
                }
                if (window.loseInventoryImportResponse && result?.[0]?.id === window.loseInventoryImportResponse) {
                  window.loseInventoryImportResponse = null;
                  window.inventoryImportMaxAttempts = options?.maxAttempts;
                  window.importResponseHeld = true;
                  await window.importResponseGate;
                  throw new Error('Connection lost after the inventory item committed');
                }
                return result;
              }
              export async function getDocFromServer(ref) {
                const snapshot = await real.getDocFromServer(ref);
                if (ref.path === window.expectedReinviteMembership && snapshot.exists()) {
                  window.reinviteMembershipConfirmed = true;
                }
                if (window.losePaymentResponse && ref.parent.id === 'billingEntries' && snapshot.data()?.kind === 'payment') {
                  window.losePaymentResponse = false;
                  throw new Error('Payment response lost after commit');
                }
                return snapshot;
              }
              export function getFirestore(app) {
                const db = real.getFirestore(app);
                if (!connected.has(db)) {
                  real.connectFirestoreEmulator(db, '${host.split(':')[0]}', ${Number(host.split(':')[1])});
                  connected.add(db);
                }
                return db;
              }`,
          };
          return { contents: `import * as real from ${original}; export * from ${original}; ${wrappers[args.path]}`,
            loader: 'js', resolveDir: process.cwd() };
        });
      },
    }],
  });
  const script = output.outputFiles[0].text;
  let lotService;
  const server = createServer((request, response) => {
    if (lotService && (request.url === '/inventory-lots' || request.url === '/payroll')) {
      lotService.server.emit('request', request, response);
    } else if (request.url === '/fixture.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }); response.end(script);
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<div id="root"></div><script type="module" src="/fixture.js"></script>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  if (inventoryLots || trustedPayroll) lotService = await openInventoryLotService(projectId, origin);
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const newContext = async () => {
    const context = await browser.newContext();
    // Fail closed: this fixture cannot send requests to a live Firebase backend.
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort();
    });
    if (handleTools) await context.route(`${gatewayOrigin}/**`, async route => {
      const browserRequest = route.request();
      const headers = await browserRequest.allHeaders();
      const original = headers.authorization;
      if (original?.endsWith('.')) headers.authorization = `${original}emulator`;
      const originHeader = headers.origin ?? origin;
      const result = await handleTools(new Request(browserRequest.url(), {
        method: browserRequest.method(), headers: { ...headers, origin: originHeader },
        body: browserRequest.postData() ?? undefined,
      }), { FIREBASE_PROJECT_ID: projectId, ALLOWED_ORIGINS: origin },
      (url, options) => fetch(url.replace('https://firestore.googleapis.com', `http://${host}`), {
        ...options, headers: { ...options.headers, Authorization: original },
      }));
      await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
    });
    return context;
  };
  const open = async (context, errors = [], url = origin) => {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(20000);
    await page.goto(url);
    try {
      await page.waitForFunction(() => Boolean(window.fixture));
    } catch (error) {
      if (errors.length) throw new Error(`Browser fixture failed: ${errors.join('; ')}`, { cause: error });
      throw error;
    }
    return page;
  };
  const seedAndRead = async page => {
    const uid = await page.evaluate(() => window.fixture.start());
    const root = `projects/${projectId}/databases/(default)/documents/clinics/browser-${uid}`;
    const response = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents:commit`, {
      method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [
        { update: { name: `${root}/members/${uid}`, fields: { role: { stringValue: 'owner' } } } },
        { update: { name: `${root}/patients/synthetic`, fields: { name: { stringValue: 'Synthetic cached record' } } } },
      ] }),
    });
    assert.equal(response.status, 200);
    assert.equal((await page.evaluate(uid => window.fixture.read(uid), uid)).name, 'Synthetic cached record');
    await page.locator('#records').getByText('Synthetic cached record').waitFor();
  };
  return { newContext, open, seedAndRead, async close() {
    await browser.close(); await new Promise(resolve => server.close(resolve));
    await lotService?.close();
  } };
}

async function financeFixture(inventoryLots = false, trustedPayroll = false, catalog = []) {
  const id = `finance-${Date.now()}`;
  const password = 'FinanceFixture123!';
  const accounts = {};
  for (const role of ['owner', 'member']) {
    const email = `${id}-${role}@example.com`;
    const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    const account = await response.json();
    assert.equal(response.status, 200, account.error?.message);
    accounts[role] = { uid: account.localId, email };
  }
  const documents = `projects/${projectId}/databases/(default)/documents`;
  const clinics = { first: [id, 'Fictional Finance Clinic'], second: [`${id}-other`, 'Fictional Other Clinic'] };
  const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
  const write = (path, data) => ({
    update: {
      name: `${documents}/${path}`,
      fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [
        key, typeof value === 'number' ? { integerValue: String(value) } : { stringValue: value },
      ])),
    },
  });
  const staffId = 'fictional-staff';
  const periodId = 'fictional-period';
  const pastStaffId = 'existing-payout-staff';
  const firstClinic = `clinics/${id}`;
  const clinicDoc = ([clinicId, clinicName]) => {
    const doc = write(`clinics/${clinicId}`, { name: clinicName, ownerId: accounts.owner.uid });
    if (inventoryLots && clinicId === id) doc.update.fields.inventoryLotsEnabled = { booleanValue: true };
    return doc;
  };
  const periodWrite = write(`${firstClinic}/payrollPeriods/${periodId}`, {
    status: 'open', startDate: '2026-11-23', endDate: '2026-11-27'
  });
  periodWrite.update.fields.createdAt = { timestampValue: '2026-11-23T00:00:00Z' };
  const ledgerEntry = (seq, type, staff, amount, prevHash, entryPeriodId = periodId) => {
    const staffName = staff === staffId ? 'Fictional Staff' : 'Fictional Earlier Staff';
    const actor = accounts.member.uid;
    const hash = createHash('sha256').update(JSON.stringify([
      seq, type, 'out', staff, staffName, amount, entryPeriodId, '', actor, prevHash,
    ])).digest('hex');
    return { seq, type, direction: 'out', staffId: staff, staffName, amount,
      periodId: entryPeriodId, note: '', createdBy: actor, prevHash, hash };
  };
  const advance = ledgerEntry(1, 'advance', staffId, 400, 'GENESIS');
  const priorPayout = ledgerEntry(2, 'payout', pastStaffId, 300, advance.hash);
  const unassignedPayout = ledgerEntry(3, 'payout', pastStaffId, 100, priorPayout.hash, '');
  const seed = await fetch(`http://${host}/v1/${documents}:commit`, {
    method: 'POST', headers: admin,
    body: JSON.stringify({ writes: [
      ...Object.values(clinics).flatMap(([clinicId, clinicName]) => [
        clinicDoc([clinicId, clinicName]),
        write(`clinics/${clinicId}/patients/fictional-patient`, { name: 'Fictional Patient', balance: inventoryLots ? 0 : 1500, status: 'Waiting' }),
        ...Object.entries(accounts).flatMap(([role, { uid, email }]) => [
          write(`clinics/${clinicId}/members/${uid}`, { uid, email, role }),
          write(`users/${uid}/clinics/${clinicId}`, { clinicId, clinicName, role }),
        ]),
      ]),
      ...[[staffId, 'Fictional Staff'], [pastStaffId, 'Fictional Earlier Staff']].flatMap(([staff, name]) => [
        write(`${firstClinic}/staff/${staff}`, { name, kind: 'employee', position: 'Assistant' }),
        write(`${firstClinic}/payProfiles/${staff}`, { payBasis: 'daily', rate: 500 }),
      ]),
      periodWrite,
      write(`${firstClinic}/payrollLedger/old-advance`, advance),
      write(`${firstClinic}/payrollLedger/old-payout`, priorPayout),
      write(`${firstClinic}/payrollLedger/unassigned-payout`, unassignedPayout),
      write(`${firstClinic}/payrollMeta/ledger`, { seq: unassignedPayout.seq, hash: unassignedPayout.hash }),
      ...(inventoryLots ? [write(`${firstClinic}/inventory/fixture-stock`, {
        id: 'fixture-stock', itemCode: 'fixture-stock', itemName: 'Fictional stock', category: 'Medicine',
         stock: 1, buyingPrice: 5, sellingPrice: 10, threshold: 7, expiryDate: '2000-01-01',
      })] : []),
      ...catalog.map(item => write(`${firstClinic}/inventory/${item.itemCode}`, item)),
    ] }),
  });
  assert.equal(seed.status, 200, await seed.text());
  const rows = async (collection, clinic = 'first') => {
    const result = await fetch(`http://${host}/v1/${documents}/clinics/${clinics[clinic][0]}/${collection}`, { headers: admin });
    assert.equal(result.status, 200);
    return (await result.json()).documents ?? [];
  };
  const app = await startFixture(inventoryFixture, undefined, inventoryLots, trustedPayroll);
  const choose = (page, clinic) => page.getByRole('button', { name: new RegExp(clinics[clinic][1]) }).click();
  const signIn = async (page, role, clinic = 'first') => {
    await page.getByPlaceholder('you@example.com').fill(accounts[role].email);
    await page.getByPlaceholder('Enter your password').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await choose(page, clinic);
  };
  return { ...app, rows, choose, signIn, staffId, pastStaffId, periodId, accounts, clinics };
}

test('visit and checkout drafts survive real catalog pagination across 51 fictional records', { timeout: 90_000 }, async () => {
  const catalog = Array.from({ length: 51 }, (_, index) => {
    const number = String(index + 1).padStart(2, '0');
    return { itemCode: `catalog-${number}`, itemName: `Fictional service ${number}`, category: 'Service',
      stock: 0, buyingPrice: 0, sellingPrice: 10, threshold: 0 };
  });
  const app = await financeFixture(true, false, catalog);
  const errors = [];
  const openPatient = async () => {
    const page = await app.open(await app.newContext(), errors);
    await app.signIn(page, 'member');
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
    return page;
  };
  try {
    const visit = await openPatient();
    await openDossierView(visit, 'History');
    await visit.getByRole('button', { name: 'Record visit for this patient' }).click();
    const notes = visit.getByLabel('Clinical notes');
    const picker = visit.getByRole('combobox', { name: 'Add item or service' });
    await notes.fill('Fictional draft across catalog pages');
    await picker.selectOption('catalog-01');
    const quantity = visit.getByLabel('Quantity for Fictional service 01');
    await quantity.fill('2');
    assert.equal(await picker.locator('option[value="catalog-51"]').count(), 0);
    await visit.getByRole('button', { name: 'Load more catalog items' }).click();
    await picker.selectOption('catalog-51');
    assert.equal(await notes.inputValue(), 'Fictional draft across catalog pages');
    assert.equal(await quantity.inputValue(), '2');
    await visit.getByRole('checkbox', { name: 'Review billing later' }).check();
    await visit.getByRole('button', { name: 'Save visit', exact: true }).click();
    await visit.locator('article').filter({ hasText: 'Fictional draft across catalog pages' }).waitFor();
    await visit.getByRole('button', { name: 'Close dossier' }).click();
    await visit.getByRole('button', { name: 'Overview', exact: true }).click();
    await visit.getByRole('button', { name: 'End-of-day report', exact: true }).click();
    await visit.getByRole('region', { name: 'Saved clinical visits' }).getByText('Fictional Patient · Walk-in').waitFor();
    const pending = visit.getByRole('region', { name: 'Pending visit charges' });
    await pending.getByText('PHP 30.00 pending', { exact: true }).waitFor();
    await pending.getByRole('button', { name: 'Review billing' }).click();
    await visit.getByRole('dialog', { name: 'Patient Clinical Dossier' })
      .getByRole('region', { name: 'Pending visit charges' })
      .getByRole('button', { name: 'Review billing' }).waitFor();

    const checkout = await openPatient();
    await openDossierView(checkout, 'Billing');
    await checkout.getByRole('button', { name: 'Add charges' }).click();
    const first = checkout.getByRole('checkbox', { name: /Fictional service 01/ });
    const last = checkout.getByRole('checkbox', { name: /Fictional service 51/ });
    await first.check();
    assert.equal(await last.count(), 0);
    await checkout.getByRole('button', { name: 'Load more catalog items' }).click();
    await last.check();
    assert.equal(await first.isChecked(), true);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('staff can receive, dispense, bill and physically return persistent lots', { timeout: 90_000 }, async () => {
  const app = await financeFixture(true);
  const errors = [];
  try {
    const dashboardPage = await app.open(await app.newContext(), errors);
    await app.signIn(dashboardPage, 'member');
    await dashboardPage.getByText('1 unit · expired 2000-01-01', { exact: true }).waitFor();
    await dashboardPage.getByRole('button', { name: 'View stock', exact: true }).first().click();
    await dashboardPage.getByRole('region', { name: 'Stock batches' }).getByRole('button', { name: 'Receive stock', exact: true }).waitFor();
    await dashboardPage.close();
    const openStock = async () => {
      const page = await app.open(await app.newContext(), errors);
      await app.signIn(page, 'member');
      await page.getByRole('button', { name: 'Inventory', exact: true }).click();
      await page.getByRole('button', { name: 'Fictional stock', exact: true }).click();
      const drawer = page.getByRole('dialog').getByRole('region', { name: 'Stock batches' });
      await drawer.getByRole('button', { name: 'Receive stock', exact: true }).waitFor();
      return { page, drawer };
    };
    const { drawer } = await openStock();
    assert.equal(await drawer.getByLabel('Counted quantity').isVisible(), false);
    const receive = async (panel, quantity, expiryDate) => {
      await panel.getByRole('button', { name: 'Receive stock', exact: true }).click();
      const form = panel.getByRole('form', { name: 'Receive stock' });
      await form.getByLabel('Quantity').fill(String(quantity));
      if (expiryDate) await form.getByLabel('Expiry date', { exact: true }).fill(expiryDate);
      else await form.getByLabel('This stock does not expire').check();
      await form.getByRole('button', { name: 'Save receipt', exact: true }).click();
      await form.waitFor({ state: 'hidden' });
    };
    await receive(drawer, 2, '2090-01-01');
    await drawer.getByText('On hand: 3 units', { exact: true }).waitFor();
    await receive(drawer, 4);
    await drawer.getByText('On hand: 7 units', { exact: true }).waitFor();
    const { page, drawer: reloaded } = await openStock();
    await reloaded.getByText('On hand: 7 units', { exact: true }).waitFor();
    await reloaded.locator('time[datetime="2090-01-01"]').waitFor();
    const batches = reloaded.getByRole('list');
    await batches.getByText('Does not expire', { exact: true }).waitFor();
    await batches.getByText('Unknown (legacy warning: 2000-01-01)', { exact: true }).waitFor();
    assert.equal((await app.rows('inventory/fixture-stock/lots')).length, 3);
    assert.equal(await drawer.getByText('Adjust or reconcile stock', { exact: true }).count(), 0);
    await drawer.getByRole('button', { name: /^Edit Existing stock/ }).click();
    assert.equal(await drawer.getByRole('form', { name: 'Edit stock batch' }).count(), 1);
    await drawer.getByLabel('Counted quantity').fill('2');
    await drawer.getByLabel('Reason').fill('Review before concurrent receipt');
    await page.route('**/inventory-lots', route => route.abort(), { times: 1 });
    const retryReceipt = reloaded.getByRole('button', { name: 'Retry the same stock change' });
    await reloaded.getByRole('button', { name: 'Receive stock', exact: true }).click();
    await reloaded.getByLabel('Quantity').fill('1');
    await reloaded.getByLabel('This stock does not expire').check();
    await reloaded.getByRole('button', { name: 'Save receipt', exact: true }).click();
    await retryReceipt.waitFor();
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('vetcloud:pending-stock:'))), false,
      'shared-device receipt recovery must not persist clinic data');
    assert.equal(await reloaded.getByRole('button', { name: /^Edit Delivery/ }).first().isDisabled(), true);
    assert.equal((await app.rows('inventory/fixture-stock/lots')).length, 3);
    await page.context().setOffline(true);
    await reloaded.waitFor({ state: 'hidden' });
    await page.context().setOffline(false);
    await retryReceipt.waitFor({ timeout: 5000 });
    await retryReceipt.click();
    await retryReceipt.waitFor({ state: 'hidden' });
    // The retry control hides when saving starts; wait for the receipt to be
    // confirmed before the Escape below tears down the drawer.
    const receiveAgain = reloaded.getByRole('button', { name: 'Receive stock', exact: true });
    await receiveAgain.waitFor();
    await page.waitForFunction(button => !button.disabled, await receiveAgain.elementHandle());
    assert.equal((await app.rows('inventory/fixture-stock/lots')).length, 4);
    await drawer.getByRole('alert').getByText('The stock changed.', { exact: false }).waitFor();
    assert.equal(await drawer.getByRole('button', { name: 'Save adjustment' }).isDisabled(), true);

    await page.keyboard.press('Escape');
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Stock alerts').click();
    await button('Check stock alerts').click();
    const alert = page.getByRole('listitem').filter({ hasText: 'fixture-stock' });
    await alert.getByText('Reorder', { exact: true }).waitFor();
    await alert.getByText(/8 on hand · 7 dispensable/).waitFor();
    await button('Show affected lots').click();
    await page.getByText('1 unit · Existing stock warning 2000-01-01', { exact: true }).waitFor();
    await button('Patients').click();
    await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
    await openDossierView(page, 'History');
    await button('Record visit for this patient').click();
    await page.getByLabel('Clinical notes').fill('Lot-backed dispense');
    await page.getByRole('combobox', { name: 'Add item or service' }).selectOption('fixture-stock');
    await page.getByRole('checkbox', { name: 'Review billing later' }).check();
    await button('Save visit').click();
    const recorded = page.locator('article').filter({ hasText: 'Lot-backed dispense' });
    await recorded.getByRole('button', { name: 'Review billing' }).waitFor();
    const stock = async () => Number((await app.rows('inventory'))[0].fields.stock.integerValue);
    assert.equal(await stock(), 7);
    await recorded.getByRole('button', { name: 'Review billing' }).click();
    const pending = page.getByRole('region', { name: 'Pending visit charges' });
    await pending.getByRole('button', { name: 'Review billing' }).click();
    await pending.getByRole('button', { name: /^Post .* charge$/ }).click();
    await pending.getByText('No pending visit charges', { exact: false }).waitFor();
    assert.equal(await stock(), 7);
    const [charge] = await app.rows('billingEntries');
    assert.deepEqual(charge.fields.stockMoves.arrayValue.values ?? [], []);

    await openDossierView(page, 'History');
    await recorded.getByRole('button', { name: 'Return visit stock' }).click();
    await recorded.getByRole('button', { name: 'Confirm physical return' }).click();
    await recorded.getByText('Physical stock return recorded.').waitFor();
    assert.equal(await stock(), 8);
    assert.equal((await app.rows('billingEntries')).length, 1);

    await openDossierView(page, 'Billing');
    await button('Add charges').click();
    await page.getByRole('checkbox', { name: /Fictional stock/ }).check();
    await button('Review update').click();
    await button('Confirm charges').click();
    const directReturn = button('Return stock');
    await directReturn.waitFor();
    assert.equal(await stock(), 7);
    await directReturn.click();
    await page.getByLabel('Reason for stock return').fill('Returned unused from direct sale');
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm physical return', exact: true }).click();
    await page.getByText('Physical stock returned', { exact: true }).waitFor();
    assert.equal(await stock(), 8);
    assert.equal((await app.rows('billingEntries')).length, 2);
    assert.equal((await app.rows('billingStockReturns')).length, 1);

    await page.keyboard.press('Escape');
    await button('Inventory').click();
    await button('Fictional stock').click();
    const editorDrawer = page.getByRole('dialog').getByRole('region', { name: 'Stock batches' });
    await page.route('**/inventory-lots', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort();
    }, { times: 1 });
    await receive(editorDrawer, 2, '2091-01-01');
    assert.equal(await stock(), 10);
    assert.equal((await app.rows('inventory/fixture-stock/lots')).length, 5);
    const lotsBeforeEdit = await app.rows('inventory/fixture-stock/lots');
    const originalBatch = lotsBeforeEdit.find(row => row.fields.expiry.mapValue.fields.date?.stringValue === '2091-01-01');
    const originalRow = editorDrawer.getByRole('listitem').filter({ has: page.locator('time[datetime="2091-01-01"]') });
    await originalRow.getByRole('button', { name: /^Edit / }).click();
    const editor = editorDrawer.getByRole('form', { name: 'Edit stock batch' });
    await editor.getByLabel('Batch name').fill('Correction test delivery');
    await editor.getByLabel('Counted quantity').fill('3');
    await editor.getByLabel('Purchase date').fill('2026-11-25');
    await editor.getByLabel('Expiry date').fill('2001-01-01');
    await editor.getByLabel('Keep on hold').check();
    await editor.getByLabel('Reason').fill('Add delivery details');
    await editor.getByRole('button', { name: 'Save adjustment' }).click();
    await editor.waitFor({ state: 'hidden' });
    const newBatch = editorDrawer.getByRole('listitem').filter({ hasText: 'Correction test delivery' });
    await newBatch.getByText('On hold', { exact: true }).waitFor();
    assert.equal(await stock(), 11);
    assert.deepEqual((await app.rows('inventory/fixture-stock/lots')).filter(row => row.name !== originalBatch.name),
      lotsBeforeEdit.filter(row => row.name !== originalBatch.name));

    await page.keyboard.press('Escape');
    await button('Overview').click();
    await page.getByText('3 units · expired 2001-01-01', { exact: true }).waitFor();
    await button('Inventory').click();
    await button('Fictional stock').click();
    await newBatch.getByRole('button', { name: 'Edit Correction test delivery' }).click();
    await editor.getByLabel('Reason').fill('Entered in error');
    const remove = editor.getByRole('button', { name: 'Delete batch' });
    page.once('dialog', dialog => dialog.dismiss());
    await remove.click();
    assert.equal(await stock(), 11);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await newBatch.waitFor({ state: 'hidden' });
    assert.equal(await stock(), 8);
    await page.keyboard.press('Escape');
    await button('Overview').click();
    await page.getByText('1 unit · expired 2000-01-01', { exact: true }).waitFor();
    assert.equal(await page.getByText('3 units · expired 2001-01-01', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});

test('an ahead-of-clinic device can save a default visit and correct an explicit future time', { timeout: 90000 }, async () => {
  const app = await financeFixture();
  try {
    const page = await app.open(await app.newContext());
    await app.signIn(page, 'owner');
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
    await openDossierView(page, 'History');
    const button = name => page.getByRole('button', { name, exact: true });
    const notes = page.getByLabel('Clinical notes');
    const time = page.getByLabel('Actual visit time');
    const localTime = offset => page.evaluate(ms => {
      const date = new Date(ms);
      return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    }, Date.now() + offset);
    await page.clock.setFixedTime(new Date(Date.now() + 180_000));
    await button('Record visit for this patient').click();
    await notes.fill('Default clinic timestamp');
    await button('Save visit').click();
    await page.locator('article').filter({ hasText: 'Default clinic timestamp' }).waitFor();
    const [saved] = await app.rows('consultations');
    assert.ok(Date.parse(saved.fields.occurredAt.timestampValue) <= Date.now());

    await button('Record visit for this patient').click();
    await button('Edit visit details').click();
    await time.fill(await localTime(120_000));
    await notes.fill('Preserved historical notes');
    await button('Hide visit details').click();
    await button('Save visit').click();
    await page.getByRole('alert').filter({ hasText: /clinic clock.*Actual visit time/i }).waitFor();
    assert.equal(await notes.inputValue(), 'Preserved historical notes');
    assert.equal((await app.rows('consultations')).length, 1);
    // Only the field-masked clock probe fails; the regular transaction still works.
    await page.route('**/*:batchGet*', route => route.request().postDataJSON()?.mask
      ? route.fulfill({ status: 503, body: 'Clock read unavailable' })
      : route.fallback());
    await time.fill(await localTime(-86_400_000));
    await button('Save visit').click();
    await page.locator('article').filter({ hasText: 'Preserved historical notes' }).waitFor();
    assert.equal((await app.rows('consultations')).length, 2);
  } finally {
    await app.close();
  }
});

test('an open dossier confirms upcoming bookings only in the selected clinic', { timeout: 90000 }, async () => {
  const app = await financeFixture();
  const seedBooking = async (clinic, notes) => {
    const dueAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
    const response = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents/clinics/${clinic}/appointments/future-checkup`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: {
        patientId: { stringValue: 'fictional-patient' }, patientName: { stringValue: 'Fictional Patient' },
        status: { stringValue: 'scheduled' }, type: { stringValue: 'Checkup' },
        dueAt: { timestampValue: dueAt }, durationMinutes: { integerValue: '30' }, notes: { stringValue: notes },
      } }),
    });
    assert.equal(response.status, 200, await response.text());
  };
  try {
    await seedBooking(app.clinics.second[0], 'Booking in a different clinic');
    const page = await app.open(await app.newContext());
    await app.signIn(page, 'member');
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
    const overview = page.getByRole('region', { name: 'Overview', exact: true });
    await overview.getByText('No upcoming appointments booked.').waitFor();
    await seedBooking(app.clinics.first[0], 'Current clinic booking details');
    await overview.getByText('Open appointment details', { exact: true }).click();
    await overview.getByText('Current clinic booking details').waitFor();
    assert.equal(await overview.getByText('Booking in a different clinic').count(), 0);
  } finally {
    await app.close();
  }
});

test('patient billing finds an older pending charge outside the loaded consultation history', { timeout: 90000 }, async () => {
  const app = await financeFixture();
  const documents = `projects/${projectId}/databases/(default)/documents`;
  const clinic = `clinics/${app.clinics.first[0]}`;
  const write = (path, fields) => ({ update: { name: `${documents}/${clinic}/${path}`, fields } });
  const text = stringValue => ({ stringValue });
  const integer = value => ({ integerValue: String(value) });
  const commit = async writes => {
    const seed = await fetch(`http://${host}/v1/${documents}:commit`, {
      method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes }),
    });
    assert.equal(seed.status, 200, await seed.text());
  };
  const visit = (id, patientId, day, notes) => ({
    id: text(id), ...(patientId ? { patientId: text(patientId) } : {}),
    patient: text('Fictional Milo'), notes: text(notes),
    status: text('Completed'), type: text('Consultation'), revision: integer(1),
    historySortAt: { timestampValue: day }, occurredAt: { timestampValue: day },
  });
  const pending = (id, patientId, notes) => write(`consultations/${id}`, {
    ...visit(id, patientId, '2024-01-01T00:00:00Z', notes),
    visitBilling: { mapValue: { fields: { status: text('pending') } } },
    treatments: { arrayValue: { values: [{ mapValue: { fields: {
      itemCode: text(id), itemName: text(notes), category: text('Service'), quantity: integer(2), unitPriceMinor: integer(37550),
    } } }] } },
    treatmentDetails: { arrayValue: { values: [{ mapValue: { fields: {
      itemCode: text(id), id: text(id), unitPrice: { doubleValue: 375.5 },
    } } }] } },
  });
  const audit = {
    seq: integer(1), entityType: text('consultations'), entityId: text('old-pending'),
    eventId: text('old-pending-created'), action: text('create'), actorUid: text(app.accounts.owner.uid),
    time: { timestampValue: '2024-01-01T00:00:00Z' },
  };
  try {
    await commit([
      { ...write('patients/fictional-patient', { name: text('Fictional Milo') }), updateMask: { fieldPaths: ['name'] } },
      write('workspaceConfig/consultationHistory', { state: text('ready') }),
      ...Array.from({ length: 51 }, (_, index) => {
        const id = `recent-${String(index).padStart(2, '0')}`;
        return write(`consultations/${id}`, visit(id, 'fictional-patient', '2025-01-01T00:00:00Z', `Newer visit ${id}`));
      }),
      write('consultations/legacy-milo', visit('legacy-milo', null, '2026-01-01T00:00:00Z', 'Fictional Milo’s unlinked legacy note')),
      pending('old-pending', 'fictional-patient', 'Older pending service'),
      pending('other-pending', 'other-patient', 'Another patient’s pending service'),
      write('auditHeads/consultations_old-pending', audit),
      write('auditEvents/old-pending-created', audit),
    ]);
    const page = await app.open(await app.newContext());
    await app.signIn(page, 'member');
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByRole('row').filter({ hasText: 'Fictional Milo' }).click();
    const overview = page.getByRole('region', { name: 'Overview', exact: true });
    const billing = page.getByRole('region', { name: 'Billing', exact: true });
    const history = page.getByRole('region', { name: 'History', exact: true });
    await overview.getByText(/Unlinked legacy notes are available/).waitFor();
    assert.equal(await overview.getByText('Fictional Milo’s unlinked legacy note', { exact: true }).count(), 0);
    await overview.getByRole('button', { name: /Older pending service.*PHP 751\.00 pending/ }).click({ timeout: 6000 });
    const charge = billing.getByRole('group', { name: 'Older pending service' });
    await charge.getByText('Billing pending · PHP 751.00').waitFor();
    assert.equal(await billing.getByText('Another patient’s pending service').count(), 0);
    await charge.getByRole('button', { name: 'Open visit' }).click();
    await history.getByRole('heading', { name: 'Older pending service' }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'dossier-visit-old-pending');
    assert.equal(await history.locator('article').last().getAttribute('id'), 'dossier-visit-old-pending');
    await history.getByRole('button', { name: 'Load more visits' }).click();
    await history.getByText('Newer visit recent-00', { exact: true }).waitFor();
    assert.equal(await history.getByRole('heading', { name: 'Older pending service' }).count(), 1);
    await openDossierView(page, 'Billing');
    await charge.getByRole('button', { name: 'Review billing' }).click();
    await charge.getByText('PHP 751.00 at the saved visit prices').waitFor();
    await charge.getByRole('button', { name: 'Close without charging' }).click();
    await charge.getByLabel('Reason for closing without a charge').fill('Already included in verified records');
    await charge.getByRole('button', { name: 'Confirm no charge' }).click();
    await billing.getByText('No pending visit charges.', { exact: true }).waitFor({ timeout: 6000 })
      .catch(async error => { throw new Error(`${error.message}\n${await billing.innerText()}`); });
    await openDossierView(page, 'History');
    await history.getByText('Closed without charging · Already included in verified records').waitFor();
    assert.equal((await app.rows('billingEntries')).length, 0);

    await history.getByText(/Unlinked legacy notes are available/).waitFor();
    assert.equal(await history.getByText('Fictional Milo’s unlinked legacy note', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Close dossier', exact: true }).click();
    await page.getByRole('navigation', { name: 'Everyday work' }).getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByText('Consultation history', { exact: true }).click();
    const legacy = page.getByRole('listitem').filter({ hasText: 'legacy-milo' });
    await legacy.getByText('View unlinked note', { exact: true }).click();
    await legacy.getByText('Fictional Milo’s unlinked legacy note', { exact: true }).waitFor();
  } finally {
    await app.close();
  }
});

test('a disconnect after acknowledgement keeps a posted payment confirmed and recoverable', { timeout: 120000 }, async () => {
  const app = await financeFixture();
  try {
    const page = await app.open(await app.newContext());
    const dossier = async () => {
      await page.getByRole('button', { name: 'Patients', exact: true }).click();
      await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
      await openDossierView(page, 'Billing');
      return page.getByRole('region', { name: 'Patient billing' });
    };
    const date = offset => new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Manila', dateStyle: 'short', timeStyle: 'short',
    }).format(Date.now() - offset * 60_000).replace(' ', 'T');
    const payments = async () => (await app.rows('billingEntries')).filter(row => row.fields.kind.stringValue === 'payment');
    await app.signIn(page, 'member');
    let billing = await dossier();
    await billing.getByRole('button', { name: 'Verify opening balance' }).click();
    const opening = page.getByRole('dialog', { name: 'Verify opening balance' });
    await opening.getByLabel('Checked against').selectOption('Paper ledger');
    await opening.getByLabel('Balance as of (Asia/Manila)').fill(date(120));
    await opening.getByRole('button', { name: 'Review update' }).click();
    await opening.getByRole('button', { name: 'Confirm PHP 1,500.00' }).click();
    await opening.waitFor({ state: 'hidden' });
    await billing.getByRole('button', { name: 'Record payment', exact: true }).click();
    const payment = page.getByRole('dialog', { name: 'Record payment' });
    await payment.getByLabel('Amount received (PHP)').fill('500');
    await payment.getByLabel('Received at (Asia/Manila)').fill(date(60));
    await payment.getByRole('button', { name: 'Review update' }).click();
    await page.evaluate(() => window.fixture.loseAcknowledgementResponse());
    await payment.getByRole('button', { name: 'Confirm payment' }).click();
    // The result is accepted before acknowledgement; a lost acknowledgement
    // response must not leave an uncertain checkout or duplicate the payment.
    await payment.waitFor({ state: 'hidden' });
    const finish = billing.getByRole('button', { name: 'Finish payment confirmation' });
    await finish.waitFor();
    assert.equal(await billing.getByRole('button', { name: 'Retry unconfirmed save' }).count(), 0);
    assert.equal((await payments()).length, 1);
    await page.evaluate(() => {
      delete navigator.onLine;
      window.dispatchEvent(new Event('online'));
    });
    await finish.waitFor({ state: 'hidden' });

    await page.reload();
    await app.signIn(page, 'member');
    billing = await dossier();
    await billing.getByText('PHP 1,000.00', { exact: true }).waitFor();
    assert.equal(await billing.getByRole('button', { name: 'Retry unconfirmed save' }).count(), 0);
    assert.equal((await payments()).length, 1);

    // A separate later payment is still a legitimate new entry.
    await billing.getByRole('button', { name: 'Record payment', exact: true }).click();
    const later = page.getByRole('dialog', { name: 'Record payment' });
    await later.getByLabel('Amount received (PHP)').fill('250');
    await later.getByLabel('Received at (Asia/Manila)').fill(date(30));
    await later.getByRole('button', { name: 'Review update' }).click();
    await later.getByRole('button', { name: 'Confirm payment' }).click();
    await later.waitFor({ state: 'hidden' });
    assert.equal((await payments()).length, 2);
    assert.equal(await billing.getByRole('button', { name: 'Retry unconfirmed save' }).count(), 0);
  } finally { await app.close(); }
});

test('payroll enforces the same remaining balance for calculated and manual payouts', { timeout: 90000 }, async () => {
  const app = await financeFixture(false, true);
  try {
    const [secondOwner, firstOwner] = await Promise.all(['owner', 'owner'].map(async role => {
      const page = await app.open(await app.newContext());
      await app.signIn(page, role);
      await page.getByRole('button', { name: 'Staff & Payroll' }).click();
      return page;
    }));
    const memberPage = await app.open(await app.newContext());
    await app.signIn(memberPage, 'member');
    await memberPage.getByRole('button', { name: 'Staff', exact: true }).click();
    await memberPage.getByText('Payroll administration is owner-only.', { exact: true }).waitFor();
    assert.equal(await memberPage.getByRole('button', { name: 'New period', exact: true }).count(), 0,
      'members do not see payroll period controls');
    assert.equal(await memberPage.getByRole('button', { name: 'Review payout limit' }).count(), 0,
      'members do not see payout approvals');
    await memberPage.getByRole('button', { name: 'Edit Fictional Earlier Staff' }).waitFor();
    const payrollRow = (page, name) => page.getByRole('table')
      .filter({ has: page.getByRole('columnheader', { name: 'Remaining payable' }) })
      .getByRole('row', { name: new RegExp(name) });
    const payout = (page, name) => payrollRow(page, name).getByRole('button', { name: 'Review payout', exact: true });
    const limitAction = (page, name) => payrollRow(page, name).getByRole('button', { name: 'Review payout limit' });
    const payoutReview = page => page.getByRole('dialog', { name: 'Review salary payout' });
    const limitReview = page => page.getByRole('dialog', { name: 'Review payout limit' });
    const confirmPayout = page => payoutReview(page).getByRole('button', { name: 'Confirm payout', exact: true }).click();
    const waitForSavedPayout = async page => {
      const dialog = payoutReview(page);
      await dialog.waitFor({ state: 'hidden' }).catch(async error => {
        throw new Error(`Payout review did not close: ${(await dialog.getByRole('alert').allTextContents()).join(' ')}`, { cause: error });
      });
    };
    const prepareManual = async (page, staffId, amount) => {
      const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Cash in / out' }) });
      await form.getByLabel('Staff').selectOption(staffId);
      await form.getByLabel('Entry type').selectOption('payout');
      await form.getByLabel('Amount (PHP)').fill(String(amount));
      return form.getByRole('button', { name: 'Review payout', exact: true });
    };
    const secondPayout = payout(secondOwner, 'Fictional Staff');
    const firstPayout = payout(firstOwner, 'Fictional Staff');
    secondOwner.on('dialog', dialog => dialog.accept()); // Close-period guard.
    await firstOwner.waitForFunction(() => [...document.querySelectorAll('button')]
      .some(button => button.textContent === 'Review payout limit' && !button.disabled));
    await (await prepareManual(firstOwner, app.staffId, 2100)).click();
    await firstOwner.getByText(/confirm the payout limit for this staff member first/i).waitFor();
    await limitAction(secondOwner, 'Fictional Staff').click();
    const review = limitReview(secondOwner);
    await review.getByText(/Approval reserves any advance deduction\. The first confirmed payout applies it to the ledger\./).waitFor();
    assert.match(await review.innerText(), /Fictional Staff.*Payroll period:.*Proposed cash limit.*PHP 2,500\.00.*Already paid.*PHP 0\.00/s);
    await review.getByLabel('Advance deduction (PHP)').fill('400');
    assert.match(await review.innerText(), /Proposed cash limit.*PHP 2,100\.00.*Already paid.*PHP 0\.00/s);
    assert.equal((await app.rows(`payrollPeriods/${app.periodId}/payoutLimits`)).length, 0);
    await review.getByRole('button', { name: 'Cancel' }).click();
    assert.equal((await app.rows(`payrollPeriods/${app.periodId}/payoutLimits`)).length, 0);
    await limitAction(secondOwner, 'Fictional Staff').click();
    await review.getByLabel('Advance deduction (PHP)').fill('400');
    await review.getByRole('button', { name: 'Approve payout limit' }).click();
    await Promise.all([secondPayout.waitFor(), firstPayout.waitFor(), review.waitFor({ state: 'hidden' })]);
    assert.equal((await app.rows('payrollLedger')).length, 3);
    const ownerManual = await prepareManual(firstOwner, app.staffId, 2100);
    await ownerManual.click();
    const ownerReview = payoutReview(firstOwner);
    assert.match(await ownerReview.innerText(), /Requested payout.*PHP 2,100\.00.*Remaining after payout.*PHP 0\.00/s);
    const cancelManual = ownerReview.getByRole('button', { name: 'Cancel' });
    assert.equal(await cancelManual.evaluate(button => button === document.activeElement), true);
    if (process.env.BATCH_C_SCREENSHOTS) {
      const chunks = 'out/_next/static/chunks';
      const styles = (await readdir(chunks)).filter(file => file.endsWith('.css'));
      assert.ok(styles.length);
      for (const file of styles) {
        await firstOwner.addStyleTag({ content: await readFile(join(chunks, file), 'utf8') });
      }
      const desktop = firstOwner.viewportSize();
      await firstOwner.setViewportSize({ width: 390, height: 844 });
      const panel = await ownerReview.boundingBox();
      const confirm = await ownerReview.getByRole('button', { name: 'Confirm payout' }).boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= 390);
      assert.ok(confirm.y >= 0 && confirm.y + confirm.height <= 844);
      await firstOwner.screenshot({ path: join(process.env.BATCH_C_SCREENSHOTS, 'payroll-review-after.png'), animations: 'disabled' });
      await firstOwner.setViewportSize(desktop);
    }
    await firstOwner.keyboard.press('Escape');
    await ownerReview.waitFor({ state: 'hidden' });
    assert.equal((await app.rows('payrollLedger')).length, 3);
    assert.equal(await ownerManual.evaluate(button => button === document.activeElement), true);
    await ownerManual.click();
    await secondPayout.click();
    await confirmPayout(secondOwner);
    await waitForSavedPayout(secondOwner);
    await ownerReview.getByRole('alert').getByText(/payroll amounts or access changed/i).waitFor();
    assert.equal(await ownerReview.getByRole('button', { name: 'Confirm payout' }).isDisabled(), true);
    await ownerReview.getByRole('button', { name: 'Cancel' }).click();
    await payrollRow(secondOwner, 'Fictional Staff').getByRole('cell').nth(5).getByText('PHP 0.00', { exact: true }).waitFor();
    assert.equal(await secondPayout.isDisabled(), true);
    assert.equal((await app.rows('payrollLedger')).filter(row =>
      row.fields.staffId.stringValue === app.staffId && row.fields.type.stringValue === 'payout').length, 1);

    await limitAction(secondOwner, 'Fictional Earlier Staff').click();
    await review.getByLabel('Older payouts assigned to this period (PHP)').fill('101');
    assert.equal(await review.getByRole('button', { name: 'Approve payout limit' }).isDisabled(), true);
    await review.getByLabel('Older payouts assigned to this period (PHP)').fill('100');
    assert.match(await review.innerText(), /Proposed cash limit.*PHP 2,500\.00.*Already paid.*PHP 400\.00.*Remaining after approval.*PHP 2,100\.00/s);
    await review.getByRole('button', { name: 'Approve payout limit' }).click();
    await Promise.all([secondOwner, firstOwner].map(page => payout(page, 'Fictional Earlier Staff').waitFor()));
    const closePeriod = secondOwner.getByRole('button', { name: 'Close period', exact: true });
    assert.equal(await closePeriod.isDisabled(), true, 'do not close a period with a confirmed amount still payable');
    await (await prepareManual(firstOwner, app.pastStaffId, 2101)).click();
    await firstOwner.getByText(/only.*2,100\.00.*remains/i).waitFor();
    await (await prepareManual(secondOwner, app.pastStaffId, 1000)).click();
    await confirmPayout(secondOwner);
    await waitForSavedPayout(secondOwner);
    const pages = [secondOwner, firstOwner];
    await Promise.all(pages.map(page => payrollRow(page, 'Fictional Earlier Staff')
      .getByRole('cell').nth(5).getByText('PHP 1,100.00', { exact: true }).waitFor()));
    const ownerSave = await prepareManual(firstOwner, app.pastStaffId, 1100);
    await Promise.all([
      payout(secondOwner, 'Fictional Earlier Staff').click(),
      ownerSave.click(),
    ]);
    // Delay both submissions before the trusted transaction so neither review
    // can be invalidated by a ledger update before it reaches the service.
    const release = Promise.withResolvers();
    const payrollUrl = new URL('/payroll', secondOwner.url()).href;
    const isPayrollPost = request => request.url() === payrollUrl && request.method() === 'POST';
    let responses;
    try {
      await Promise.all(pages.map(page => page.route(payrollUrl, async route => {
        await release.promise;
        await route.continue();
      }, { times: 1 })));
      const [requests] = await Promise.all([
        Promise.all(pages.map(page => page.waitForRequest(isPayrollPost))),
        Promise.all(pages.map(confirmPayout)),
      ]);
      const commands = requests.map(request => request.postDataJSON().command);
      assert.notEqual(commands[0].operationId, commands[1].operationId);
      for (const command of commands) {
        assert.equal(command.action, 'payout');
        assert.equal(command.amountMinor, 110000);
        assert.equal(command.reviewed.paidMinor, 140000);
      }
      const replies = Promise.all(pages.map(page => page.waitForResponse(reply => isPayrollPost(reply.request()))));
      release.resolve();
      responses = await replies;
    } finally {
      release.resolve();
    }
    assert.deepEqual(responses.map(response => response.status()).sort((a, b) => a - b), [200, 409]);
    const winner = pages[responses.findIndex(response => response.ok())];
    const loser = pages[responses.findIndex(response => response.status() === 409)];
    await waitForSavedPayout(winner);
    await payoutReview(loser).getByRole('alert').getByText(/Payroll changed\. Review the current amounts and confirm again\./).waitFor();
    assert.equal(await payoutReview(loser).getByRole('button', { name: 'Confirm payout' }).isDisabled(), true);
    const paid = (await app.rows('payrollLedger')).filter(row =>
      row.fields.staffId.stringValue === app.pastStaffId && row.fields.type.stringValue === 'payout');
    assert.deepEqual(paid.map(row => Number(row.fields.amount.integerValue ?? row.fields.amount.doubleValue)).sort((a, b) => a - b),
      [100, 300, 1000, 1100]);
    for (const page of [secondOwner, firstOwner]) {
      const cancel = payoutReview(page).getByRole('button', { name: 'Cancel' });
      if (await cancel.isVisible()) await cancel.click();
    }
    await closePeriod.click();
    await secondOwner.getByRole('columnheader', { name: 'Remaining (period closed)', exact: true }).waitFor({ timeout: 5000 }).catch(async error => {
      const alert = await secondOwner.getByRole('alert').allTextContents();
      throw new Error(`Payroll period did not close: ${alert.join(' ')}`, { cause: error });
    });
    assert.equal(await (await prepareManual(secondOwner, app.pastStaffId, 1)).isDisabled(), true);

    await secondOwner.getByRole('button', { name: 'New period', exact: true }).click();
    await secondOwner.getByLabel('Start', { exact: true }).fill('2026-11-30');
    await secondOwner.getByLabel('End', { exact: true }).fill('2026-12-04');
    await secondOwner.getByRole('button', { name: 'Create period', exact: true }).click();
    await limitAction(secondOwner, 'Fictional Earlier Staff').click();
    await review.waitFor();
    assert.equal(await review.getByLabel('Older payouts assigned to this period (PHP)').count(), 0,
      'the legacy payout must not be offered again');
    assert.match(await review.innerText(), /Already paid.*PHP 0\.00/s);
    await review.getByRole('button', { name: 'Approve payout limit' }).click();
    await payout(secondOwner, 'Fictional Earlier Staff').waitFor();
  } finally { await app.close(); }
});

test('a payment with a lost commit response recovers after reload and sign-out in its original workspace', { timeout: 120000 }, async () => {
  const app = await financeFixture();
  try {
    const page = await app.open(await app.newContext());
    const dossier = async () => {
      await page.getByRole('button', { name: 'Patients', exact: true }).click();
      await page.getByRole('row').filter({ hasText: 'Fictional Patient' }).click();
      await openDossierView(page, 'Billing');
      return page.getByRole('region', { name: 'Patient billing' });
    };
    const date = offset => new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Manila', dateStyle: 'short', timeStyle: 'short',
    }).format(Date.now() - offset * 60_000).replace(' ', 'T');
    await app.signIn(page, 'member');
    let billing = await dossier();
    await billing.getByRole('button', { name: 'Verify opening balance' }).click();
    const opening = page.getByRole('dialog', { name: 'Verify opening balance' });
    await opening.getByLabel('Checked against').selectOption('Paper ledger');
    await opening.getByLabel('Balance as of (Asia/Manila)').fill(date(120));
    await opening.getByRole('button', { name: 'Review update' }).click();
    await opening.getByRole('button', { name: 'Confirm PHP 1,500.00' }).click();
    await opening.waitFor({ state: 'hidden' });
    await billing.getByRole('button', { name: 'Record payment', exact: true }).click();
    const payment = page.getByRole('dialog', { name: 'Record payment' });
    await payment.getByLabel('Amount received (PHP)').fill('500');
    await payment.getByLabel('Received at (Asia/Manila)').fill(date(60));
    await payment.getByRole('button', { name: 'Review update' }).click();
    await page.evaluate(() => window.fixture.losePaymentResponse());
    await payment.getByRole('button', { name: 'Confirm payment' }).click();
    await payment.getByText(/payment response lost after commit/i).waitFor();
    const payments = async (clinic = 'first') => (await app.rows('billingEntries', clinic)).filter(row => row.fields.kind.stringValue === 'payment');
    const before = await payments();
    assert.equal(before.length, 1);
    const entryId = before[0].name.split('/').at(-1);

    await page.reload();
    await app.signIn(page, 'member');
    billing = await dossier();
    const retry = () => billing.getByRole('button', { name: 'Retry unconfirmed save' });
    await retry().waitFor({ timeout: 5000 });
    assert.equal(await billing.getByRole('button', { name: 'Record payment', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Close dossier' }).click();
    await page.getByRole('button', { name: /current clinic.*switch/i }).click();
    await app.choose(page, 'second');
    billing = await dossier();
    await billing.getByRole('button', { name: 'Verify opening balance' }).waitFor();
    assert.equal(await retry().count(), 0);
    assert.deepEqual(await payments('second'), []);

    const logout = async () => {
      await page.getByRole('button', { name: 'Close dossier' }).click();
      await page.getByRole('button', { name: 'Logout', exact: true }).click();
    };
    await logout();
    await app.signIn(page, 'owner');
    billing = await dossier();
    await billing.getByRole('button', { name: 'Print receipt' }).waitFor();
    assert.equal(await retry().count(), 0);
    await logout();
    await app.signIn(page, 'member');
    billing = await dossier();
    await retry().click();
    await retry().waitFor({ state: 'hidden' });
    assert.deepEqual(await payments(), before);
    const downloading = page.waitForEvent('download');
    await billing.getByRole('button', { name: 'Print receipt' }).click();
    assert.equal((await downloading).suggestedFilename(), `payment-${entryId}.pdf`);
    await billing.getByText('PHP 1,000.00', { exact: true }).waitFor();
  } finally { await app.close(); }
});

test('real browser device cleanup uses only emulators', { timeout: 120000 }, async t => {
  const fixture = await startFixture();
  try {
    await t.test('two memory-only tabs both sign out on wipe without a consent key', async () => {
      const context = await fixture.newContext();
      try {
        const a = await fixture.open(context), b = await fixture.open(context);
        await fixture.seedAndRead(a); await fixture.seedAndRead(b);
        assert.equal(await a.evaluate(() => localStorage.getItem('vetcloud.trusted-device.v1')), null);
        await a.evaluate(() => window.fixture.clearOfflineDeviceData());
        await b.waitForFunction(() => window.fixture.getDeviceClearState().phase === 'cleared');
        for (const page of [a, b]) {
          await page.waitForFunction(() => window.fixture.uid() === null && document.getElementById('records').textContent === '');
          assert.equal(await page.evaluate(() => window.fixture.getFirebaseDeviceState().restartRequired), true);
        }
      } finally { await context.close(); }
    });
    await t.test('a trusted tab initializing during a wipe fails closed', async () => {
      const context = await fixture.newContext();
      try {
        const a = await fixture.open(context), b = await fixture.open(context);
        await fixture.seedAndRead(a);
        await b.evaluate(() => {
          window.fixture.requestTrustedDevice(true); window.fixture.holdAuth();
          localStorage.setItem('vetcloud:pending-stock:trusted-fixture', '{"kind":"receive","quantity":1}');
          window.initializing = window.fixture.initializeFirebase().then(() => 'connected', () => 'stopped');
        });
        await a.evaluate(() => { window.clearing = window.fixture.clearOfflineDeviceData(); });
        await b.waitForFunction(() => window.fixture.getFirebaseDeviceState().restartRequired);
        await b.evaluate(() => window.releaseAuth());
        assert.equal(await b.evaluate(() => window.initializing), 'stopped');
        await a.evaluate(() => window.clearing);
        await b.waitForFunction(() => window.fixture.getDeviceClearState().phase === 'cleared');
        assert.equal(await b.evaluate(() => localStorage.getItem('vetcloud:pending-stock:trusted-fixture')), null);
        assert.equal(await b.evaluate(() => window.fixture.getDevicePreference()), 'memory');
      } finally { await context.close(); }
    });
    await t.test('blocked IndexedDB clear shows a persistent failure after settings remount, then retries', async () => {
      const context = await fixture.newContext();
      try {
        const a = await fixture.open(context);
        await a.evaluate(() => window.fixture.requestTrustedDevice(true));
        await fixture.seedAndRead(a);
        assert.equal(await a.evaluate(() => window.fixture.getFirebaseDeviceState().cacheMode), 'persistent');
        const databases = await a.evaluate(() => indexedDB.databases());
        const name = databases.find(entry => entry.name.startsWith('firestore/'))?.name;
        assert.ok(name, 'real Firestore persistence must be open');
        const blocker = await fixture.open(context);
        await blocker.evaluate(name => window.fixture.holdDatabase(name), name);
        a.once('dialog', dialog => dialog.accept());
        await a.getByRole('button', { name: 'Disable, sign out & clear device data' }).click();
        await a.waitForFunction(() => window.fixture.getDeviceClearState().phase === 'failed');
        await a.evaluate(() => window.fixture.remount());
        await a.getByRole('status').filter({ hasText: 'Could not confirm device cleanup' }).waitFor();
        assert.equal(await a.evaluate(() => window.fixture.getDeviceClearState().phase), 'failed');
        await blocker.evaluate(() => window.fixture.closeDatabase());
        await a.evaluate(() => window.fixture.clearOfflineDeviceData());
        await a.evaluate(() => window.fixture.remount());
        await a.getByRole('status').filter({ hasText: 'Cached clinical data was cleared' }).waitFor();
        await a.getByRole('button', { name: 'Dismiss status' }).click();
        await a.waitForFunction(() => !document.body.textContent?.includes('Cached clinical data was cleared'));
        assert.equal(await a.evaluate(() => window.fixture.getDeviceClearState().phase), 'idle');
      } finally { await context.close(); }
    });
  } finally { await fixture.close(); }
});

test('clinic work is audited, scoped, and fresh across open Owner and Member views', { timeout: 180000 }, async t => {
  const clinicId = `csv-release-${Date.now()}`;
  const clinicName = 'Fictional CSV release clinic';
  const password = 'SyntheticCsvFixture123!';
  const accounts = {};
  for (const role of ['owner', 'viewer']) {
    const email = `${clinicId}-${role}@example.com`;
    const signup = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    const result = await signup.json();
    assert.equal(signup.status, 200, result.error?.message);
    assert.ok(result.localId);
    accounts[role] = { email, uid: result.localId };
  }
  const documents = `projects/${projectId}/databases/(default)/documents`;
  const clinic = `${documents}/clinics/${clinicId}`;
  const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
  const write = (name, data) => ({
    update: { name, fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [
      key, typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value },
    ])) },
  });
  const seed = await fetch(`http://${host}/v1/${documents}:commit`, {
    method: 'POST', headers: admin,
    body: JSON.stringify({ writes: [
      write(clinic, { name: clinicName, ownerId: accounts.owner.uid, aiEnabled: true }),
      write(`${clinic}/patients/synthetic-milo`, {
        name: 'Fictional Milo', ownerName: 'Alex Reyes', ownerContact: '5550001111',
        ownerEmail: 'private@example.com', ownerAddress: 'Synthetic private address', status: 'Waiting',
      }),
      ...Object.entries(accounts).flatMap(([role, { uid, email }]) => [
        write(`${clinic}/members/${uid}`, { uid, email, role }),
        write(`${documents}/users/${uid}/clinics/${clinicId}`, { clinicId, clinicName, role }),
      ]),
    ] }),
  });
  assert.equal(seed.status, 200, await seed.text());

  // A separate fictional clinic and account in the same emulator, with no
  // membership in the CSV clinic. It gets its own browser context below.
  const otherClinicId = `csv-isolated-${Date.now()}`;
  const otherClinicName = 'Fictional unrelated clinic';
  const otherEmail = `${otherClinicId}-owner@example.com`;
  const otherSignup = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: otherEmail, password, returnSecureToken: true }),
  });
  const otherResult = await otherSignup.json();
  assert.equal(otherSignup.status, 200, otherResult.error?.message);
  assert.ok(otherResult.localId);
  const otherClinic = `${documents}/clinics/${otherClinicId}`;
  const otherSeed = await fetch(`http://${host}/v1/${documents}:commit`, {
    method: 'POST', headers: admin,
    body: JSON.stringify({ writes: [
      write(otherClinic, { name: otherClinicName, ownerId: otherResult.localId, aiEnabled: false }),
      write(`${otherClinic}/members/${otherResult.localId}`, { uid: otherResult.localId, email: otherEmail, role: 'owner' }),
      write(`${documents}/users/${otherResult.localId}/clinics/${otherClinicId}`, {
        clinicId: otherClinicId, clinicName: otherClinicName, role: 'owner',
      }),
    ] }),
  });
  assert.equal(otherSeed.status, 200, await otherSeed.text());

  const list = async collection => {
    const response = await fetch(`http://${host}/v1/${clinic}/${collection}?pageSize=100`, { headers: admin });
    const result = await response.json();
    assert.equal(response.status, 200, result.error?.message);
    assert.equal(result.nextPageToken, undefined);
    return result.documents ?? [];
  };
  const gateway = await build({ entryPoints: ['workers/assistant-tools/src/index.ts'], bundle: true,
    platform: 'node', format: 'esm', write: false });
  const { handleAssistantTools } = await import(`data:text/javascript;base64,${Buffer.from(gateway.outputFiles[0].text).toString('base64')}`);
  const app = await startFixture(inventoryFixture, handleAssistantTools);
  const offlineBanner = page => page.getByRole('status').filter({ hasText: 'No internet connection' });
  const file = resolve('docs/sample-inventory.csv');
  const signIn = async (role, targetClinicName = clinicName, email = accounts[role].email) => {
    const context = await app.newContext();
    const errors = [];
    const page = await app.open(context, errors);
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Enter your password').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`${targetClinicName}.*${role === 'viewer' ? 'member' : role}`, 'i') }).click();
    await page.getByRole('navigation', { name: 'Everyday work' }).waitFor();
    return { context, page, errors };
  };
  const inSettings = async (role, run) => {
    const { context, page, errors } = await signIn(role);
    try {
      await page.getByRole('navigation', { name: 'Administration' }).getByRole('button', { name: 'Clinic setup' }).click();
      await run(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  };
  const upload = async (page, report, count) => {
    await page.locator('#inventoryCsvUpload').setInputFiles(file);
    if (count) {
      const preview = page.getByRole('region', { name: 'Review inventory CSV' });
      await preview.getByRole('button', { name: 'Cancel' }).click();
      for (const collection of ['inventory', 'auditHeads', 'auditEvents', 'inventoryImportReceipts']) assert.deepEqual(await list(collection), []);
      await page.locator('#inventoryCsvUpload').setInputFiles(file);
      await preview.getByRole('button', { name: `Import ${count} items` }).click();
    }
    const status = page.getByRole('status', { name: 'Inventory CSV import result' });
    await status.filter({ hasText: report }).waitFor().catch(async error => {
      throw new Error(`Unexpected import result: ${await status.innerText()}`, { cause: error });
    });
    assert.match(await status.innerText(), report);
  };
  const ask = async (page, text) => {
    const popup = page.getByRole('dialog', { name: 'AI Assistant' });
    if (!(await popup.isVisible())) await page.getByRole('button', { name: 'AI Assistant', exact: true }).click();
    await popup.getByRole('textbox', { name: 'Ask the assistant' }).fill(text);
    await popup.getByRole('button', { name: 'Ask', exact: true }).click();
    return popup;
  };
  const verifyInvitee = async (page, email) => {
    await page.getByRole('button', { name: 'Send / resend email' }).click();
    await page.getByRole('status').filter({ hasText: /verification email sent/i }).waitFor();
    const codes = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${projectId}/oobCodes`);
    assert.equal(codes.ok, true);
    const { oobCodes } = await codes.json();
    const code = oobCodes.filter(item => item.email === email && item.requestType === 'VERIFY_EMAIL').at(-1);
    assert.ok(code);
    await page.evaluate(value => window.fixture.verifyEmail(value), code.oobCode);
    await page.getByRole('button', { name: /verified/i }).click();
    await page.getByText(/Invited as a Member/i).waitFor();
  };
  let viewer, other, remote;
  try {
    for (const collection of ['inventory', 'auditHeads', 'auditEvents', 'inventoryImportReceipts']) assert.deepEqual(await list(collection), []);

    // An authorized viewer that already has Inventory open must see the owner's
    // confirmed rows without refreshing. This is the stale-view regression.
    viewer = await signIn('viewer');
    assert.equal(await viewer.page.getByRole('button', { name: 'Team & invitations' }).count(), 0);
    assert.equal(await viewer.page.getByRole('button', { name: 'Clinical audit' }).count(), 1);
    await viewer.page.getByRole('navigation').getByRole('button', { name: 'Inventory', exact: true }).click();
    await viewer.page.getByText('All available records loaded.').waitFor();
    assert.deepEqual(viewer.errors, []);

    // A member of a different clinic has the same Inventory view open in an
    // independent context before the owner imports anything.
    other = await signIn('owner', otherClinicName, otherEmail);
    await other.page.getByRole('navigation').getByRole('button', { name: 'Inventory', exact: true }).click();
    await other.page.getByText('All available records loaded.').waitFor();
    assert.deepEqual(other.errors, []);

    await inSettings('owner', page => upload(page, /Imported 24 inventory item\/s from CSV/, 24));
    const rows = await list('inventory');
    const heads = await list('auditHeads');
    const events = await list('auditEvents');
    const receipts = await list('inventoryImportReceipts');
    assert.equal(rows.length, 24);
    assert.equal(heads.length, 24);
    assert.equal(events.length, 24);
    assert.equal(receipts.length, 24);
    assert.equal(new Set(receipts.map(doc => doc.fields.batchId.stringValue)).size, 1);
    for (const row of rows) {
      const code = row.fields.itemCode.stringValue;
      const head = heads.find(doc => doc.name.endsWith(`/inventory_${code}`));
      assert.ok(head, `missing audit head for ${code}`);
      const event = events.find(doc => doc.name.endsWith(`/${head.fields.eventId.stringValue}`));
      assert.ok(event, `missing audit event for ${code}`);
      assert.deepEqual(event.fields, head.fields);
      assert.equal(event.fields.actorUid.stringValue, accounts.owner.uid);
      assert.equal(event.fields.action.stringValue, 'create');
      assert.equal(row.fields.revision.integerValue, '1');
    }
    assert.equal(rows.find(row => row.name.endsWith('/MED-ENR50')).fields.stock.integerValue, '0');
    assert.equal(rows.find(row => row.name.endsWith('/GRM-FULL')).fields.itemName.stringValue, 'Full groom (bath, haircut, nails)');
    await viewer.page.getByRole('row').filter({ hasText: 'Full groom (bath, haircut, nails)' }).waitFor();
    assert.deepEqual(viewer.errors, []);
    assert.equal(await other.page.getByRole('row').filter({ hasText: 'Full groom (bath, haircut, nails)' }).count(), 0);
    const otherRows = await fetch(`http://${host}/v1/${otherClinic}/inventory?pageSize=100`, { headers: admin });
    assert.deepEqual((await otherRows.json()).documents ?? [], []);

    // A clean login exercises the real inventory read and detects existing codes.
    await inSettings('owner', async page => {
      const navigation = page.getByRole('navigation');
      await navigation.getByRole('button', { name: 'Inventory', exact: true }).click();
      await page.getByRole('row').filter({ hasText: 'Full groom (bath, haircut, nails)' }).waitFor();
      await navigation.getByRole('button', { name: 'Clinic setup' }).click();
      await upload(page, /No new valid inventory items/);
      const popup = await ask(page, 'How many CSV items were imported?');
      await popup.getByText(/24 catalog items were imported/).waitFor();
      await popup.getByText('View import history').click();
      await popup.getByText(/Showing the latest 10 item saves/).waitFor();
    });
    assert.deepEqual(await list('inventory'), rows);
    assert.deepEqual(await list('auditHeads'), heads);
    assert.deepEqual(await list('auditEvents'), events);
    assert.deepEqual(await list('inventoryImportReceipts'), receipts);

    await inSettings('viewer', async page => {
      const popup = await ask(page, 'Ilang items ang na-import?');
      await popup.getByText(/24 catalog items were imported/).waitFor();
      await ask(page, 'Hanapin si Alex Reyes');
      const link = popup.getByRole('link', { name: /Alex Reyes.*Fictional Milo/ });
      await link.waitFor();
      assert.doesNotMatch(await popup.innerText(), /5550001111|private@example|private address/i);
      await link.click();
      await popup.waitFor({ state: 'hidden' });
      await page.getByText('Synthetic private address', { exact: true }).waitFor();
    });

    await inSettings('viewer', async page => {
      await page.locator('#inventoryCsvUpload').setInputFiles({
        name: 'fictional-partial.csv', mimeType: 'text/csv',
        buffer: Buffer.from(`Item Code,Item Name,Category,Stock\nCSV-PARTIAL,Tracked supply,Supplies,9\nCSV-REJECT,${'X'.repeat(201)},Supplies,1\nCSV-NEVER,Never committed,Supplies,3`),
      });
      await page.getByRole('button', { name: 'Import 1 item', exact: true }).click();
      await page.getByRole('status').filter({ hasText: /Confirmed saved: 1.*Rejected before save: row 3.*Not attempted: 1.*lines 4/ }).waitFor();
      const popup = await ask(page, 'How many CSV items were imported?');
      await popup.getByText(/25 catalog items were imported/).waitFor();
    });
    const afterPartial = await list('inventoryImportReceipts');
    assert.equal(afterPartial.length, 25);
    assert.deepEqual(afterPartial.filter(doc => doc.name.includes('CSV-')).map(doc => doc.name.split('/').at(-1)), ['CSV-PARTIAL']);

    // A real owner edit and delete must reach the viewer's already-open view,
    // while the unrelated clinic's open view stays untouched.
    remote = await signIn('owner');
    await remote.page.getByRole('navigation').getByRole('button', { name: 'Inventory', exact: true }).click();
    await remote.page.getByRole('row').filter({ hasText: 'MED-ENR50' }).waitFor();
    const renamed = 'Full groom - remote update';
    await remote.page.getByRole('button', { name: 'Full groom (bath, haircut, nails)', exact: true }).click();
    const details = remote.page.getByRole('dialog', { name: 'Inventory item details' });
    await details.getByRole('button', { name: 'Edit Item Details' }).click();
    await details.locator('input[type="text"]').first().fill(renamed);
    await details.getByRole('button', { name: 'Save Changes' }).click();
    await remote.page.getByRole('row').filter({ hasText: renamed }).waitFor();
    await details.getByRole('button', { name: 'Close inventory item' }).click();
    await viewer.page.getByRole('row').filter({ hasText: renamed }).waitFor();
    assert.equal(await viewer.page.getByRole('row').filter({ hasText: 'Full groom (bath, haircut, nails)' }).count(), 0);
    assert.equal(await other.page.getByRole('row').filter({ hasText: renamed }).count(), 0);

    await remote.page.getByRole('row').filter({ hasText: 'MED-ENR50' }).getByRole('button').click();
    await details.getByRole('button', { name: 'Edit Item Details' }).click();
    await details.getByRole('button', { name: 'Delete Catalog Item' }).click();
    await details.getByRole('button', { name: 'Yes, Confirm Delete' }).click();
    await viewer.page.getByRole('row').filter({ hasText: 'MED-ENR50' }).waitFor({ state: 'detached' });
    assert.deepEqual(remote.errors, []);
    assert.deepEqual(viewer.errors, []);
    assert.deepEqual(other.errors, []);
    const afterRemote = await list('inventory');
    assert.equal(afterRemote.length, 24); // 24 + partial import - one deletion
    const updated = afterRemote.find(row => row.name.endsWith('/GRM-FULL'));
    assert.equal(updated.fields.itemName.stringValue, renamed);
    assert.equal(updated.fields.revision.integerValue, '2');
    assert.equal(afterRemote.some(row => row.name.endsWith('/MED-ENR50')), false);
    assert.equal((await list('auditHeads')).length, 25);
    assert.equal((await list('auditEvents')).length, 27);

    const inviteeEmail = `${clinicId}-invitee@example.com`;
    const invitee = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteeEmail, password, returnSecureToken: true }),
    });
    assert.equal(invitee.status, 200);
    const { localId: inviteeUid } = await invitee.json();
    let inviteUrl;
    await inSettings('owner', async page => {
      await page.getByRole('button', { name: 'Team & invitations' }).click();
      await page.getByPlaceholder('person@example.com').fill(inviteeEmail);
      await page.getByRole('button', { name: 'Create invite' }).click();
      inviteUrl = await page.getByRole('textbox', { name: 'New invitation link' }).inputValue();
    });
    const inviteeContext = await app.newContext();
    try {
      const errors = [];
      const page = await app.open(inviteeContext, errors, inviteUrl);
      await page.getByPlaceholder('you@example.com').fill(inviteeEmail);
      await page.getByPlaceholder('Enter your password').fill(password);
      await page.getByRole('button', { name: 'Sign In', exact: true }).click();
      await verifyInvitee(page, inviteeEmail);
      await page.getByRole('button', { name: 'Accept invitation' }).click();
      await page.getByRole('button', { name: 'Clinical audit' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Team & invitations' }).count(), 0);
      const member = (await list('members')).find(item => item.name.endsWith(`/${inviteeUid}`));
      assert.equal(member?.fields.role.stringValue, 'member');
      assert.deepEqual(errors, []);
    } finally {
      await inviteeContext.close();
    }

    const consultationHistory = async page => {
      await page.getByRole('navigation').getByRole('button', { name: 'Overview', exact: true }).click();
      const panel = page.locator('details').filter({ has: page.getByText('Consultation history', { exact: true }) });
      await panel.getByText('Consultation history', { exact: true }).click();
      return panel;
    };
    const watchingHistory = await consultationHistory(viewer.page);
    const unrelatedHistory = await consultationHistory(other.page);
    await watchingHistory.getByText('No consultations recorded.').waitFor();
    const visitId = index => `history-visit-${String(index).padStart(2, '0')}`;
    const historyWrites = Array.from({ length: 52 }, (_, index) => write(`${clinic}/consultations/${visitId(index)}`, {
      id: visitId(index), patient: 'Fictional Milo', client: '', type: 'Consultation',
      notes: '', status: 'Draft', date: '2024-02-29'
    }));
    historyWrites.push(write(`${clinic}/consultations/history-unknown`, {
      id: 'history-unknown', patient: 'Fictional Milo', client: '', type: 'Consultation',
      notes: '', status: 'Draft', date: '2/3/2024'
    }));
    const commitFixtures = async writes => {
      const reply = await fetch(`http://${host}/v1/${documents}:commit`, {
        method: 'POST', headers: admin, body: JSON.stringify({ writes })
      });
      assert.equal(reply.status, 200, await reply.text());
    };
    await commitFixtures(historyWrites);
    await watchingHistory.getByText(visitId(0), { exact: false }).waitFor();
    const { backfillConsultationHistory } = await import('../scripts/backfill-consultation-history.mjs');
    await backfillConsultationHistory({ host, projectId, clinicId, apply: true });
    await watchingHistory.getByText(visitId(51), { exact: false }).waitFor();
    assert.equal(await watchingHistory.getByRole('listitem').count(), 50);
    assert.match(await watchingHistory.getByRole('listitem').first().innerText(), /history-visit-51/);
    assert.match(await watchingHistory.getByRole('listitem').last().innerText(), /history-visit-02/);
    await watchingHistory.getByRole('button', { name: 'Load more consultations' }).click();
    await watchingHistory.getByRole('heading', { name: 'Unknown date' }).waitFor();
    assert.equal(await watchingHistory.getByRole('listitem').count(), 53);
    assert.match(await watchingHistory.getByRole('listitem').last().innerText(), /2\/3\/2024.*history-unknown/);
    const editingHistory = await consultationHistory(remote.page);
    const topVisit = panel => panel.getByRole('listitem').filter({ hasText: visitId(51) });
    await topVisit(editingHistory).getByRole('button', { name: 'Change state' }).click();
    await topVisit(watchingHistory).getByText('Completed', { exact: true }).waitFor();
    await commitFixtures([{ delete: `${clinic}/consultations/${visitId(50)}` }]);
    await watchingHistory.getByText(visitId(50), { exact: false }).waitFor({ state: 'detached' });
    assert.equal(await watchingHistory.getByRole('listitem').count(), 52);
    assert.equal(await unrelatedHistory.getByRole('listitem').count(), 0);

    await viewer.page.getByRole('navigation').getByRole('button', { name: 'Patients', exact: true }).click();
    const patientRow = viewer.page.getByRole('row').filter({ hasText: 'Fictional Milo' });
    await commitFixtures([{
      update: { name: `${clinic}/patients/synthetic-milo`, fields: { balance: { integerValue: '1500' } } },
      updateMask: { fieldPaths: ['balance'] }
    }]);
    await patientRow.click();
    const dossier = viewer.page.getByRole('heading', { name: 'Patient Clinical Dossier' });
    await dossier.waitFor();
    await openDossierView(viewer.page, 'Billing');
    const watchingBilling = viewer.page.getByRole('region', { name: 'Patient billing' });
    await watchingBilling.getByText('PHP 1,500.00', { exact: true }).waitFor();
    await remote.page.getByRole('navigation').getByRole('button', { name: 'Patients', exact: true }).click();
    await remote.page.getByRole('row').filter({ hasText: 'Fictional Milo' }).click();
    await openDossierView(remote.page, 'Billing');
    await remote.page.getByRole('button', { name: 'Verify opening balance' }).click();
    const opening = remote.page.getByRole('dialog', { name: 'Verify opening balance' });
    await opening.getByRole('button', { name: 'No, it differs' }).click();
    await opening.getByLabel('Verified amount').fill('1200');
    await opening.getByLabel('Checked against').selectOption('Paper ledger');
    await opening.getByLabel('Balance as of (Asia/Manila)').fill('2026-11-18T18:00');
    await opening.getByLabel('Reason for correction').fill('Synthetic balance verified in another session');
    await opening.getByRole('button', { name: 'Review update' }).click();
    await opening.getByRole('button', { name: 'Confirm PHP 1,200.00' }).click();
    await opening.waitFor({ state: 'hidden' });
    await watchingBilling.getByText('PHP 1,200.00', { exact: true }).first().waitFor();
    await watchingBilling.getByText('Synthetic balance verified in another session').waitFor();
    await remote.page.getByRole('button', { name: 'Record visit for this patient', exact: true }).click();
    await remote.page.getByRole('button', { name: 'Edit visit details', exact: true }).click();
    await remote.page.getByLabel('Actual visit time').fill('2025-05-03T09:30');
    await remote.page.getByLabel('Clinical notes').fill('Synthetic notes-only visit saved in another session');
    await remote.page.getByRole('button', { name: 'Save visit', exact: true }).click();
    await openDossierView(viewer.page, 'History');
    await viewer.page.locator('article').filter({ hasText: 'Synthetic notes-only visit saved in another session' }).waitFor();
    await openDossierView(remote.page, 'Profile');
    await remote.page.getByRole('button', { name: 'Edit Dossier Details' }).click();
    await remote.page.getByRole('button', { name: '+ Add Lab Printout', exact: true }).click();
    const labPixels = await remote.page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
    await remote.page.getByText('Upload Lab Printout', { exact: true }).locator('..').locator('input[type=file]')
      .setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(labPixels, 'base64') });
    await remote.page.getByRole('img', { name: 'Lab Printout', exact: true }).waitFor();
    assert.equal(await remote.page.getByRole('button', { name: 'Demo extraction (example data)' }).count(), 0);
    remote.page.once('dialog', dialog => dialog.accept());
    await remote.page.getByRole('button', { name: 'Cancel Editing' }).click();
    await remote.page.getByRole('button', { name: 'Close dossier', exact: true }).click();
    await commitFixtures([{
      ...write(`${clinic}/patients/synthetic-milo`, { name: 'Fictional Milo updated', status: 'Discharged' }),
      updateMask: { fieldPaths: ['name', 'status'] }
    }]);
    await viewer.page.getByRole('heading', { name: 'Fictional Milo updated' }).waitFor();
    await patientRow.waitFor({ state: 'detached' });
    await commitFixtures([{ delete: `${clinic}/patients/synthetic-milo` }]);
    await dossier.waitFor({ state: 'detached' });
    await viewer.page.getByText('This patient is no longer available in the clinic.').waitFor();

    await viewer.page.getByRole('navigation').getByRole('button', { name: 'Overview', exact: true }).click();
    await openAppointments(viewer.page);
    await remote.page.getByRole('navigation').getByRole('button', { name: 'Overview', exact: true }).click();
    await remote.page.getByRole('button', { name: 'Follow-up queue', exact: true }).click();
    await remote.page.getByText('No scheduled follow-ups are due.').waitFor();
    const followUpId = 'live-follow-up';
    const dueAt = new Date().toISOString();
    const followUpFixture = write(`${clinic}/appointments/${followUpId}`, {
      id: followUpId, patientId: 'live-schedule-patient', patientName: 'Fictional live follow-up',
      ownerName: 'Synthetic owner', ownerContact: '', ownerEmail: '',
      type: 'Follow-up', status: 'scheduled', notes: '', createdBy: accounts.owner.uid, updatedBy: accounts.owner.uid
    });
    Object.assign(followUpFixture.update.fields, {
      dueAt: { timestampValue: dueAt }, createdAt: { timestampValue: dueAt }, updatedAt: { timestampValue: dueAt },
      occurredAt: { nullValue: null }, revision: { integerValue: '0' }, durationMinutes: { integerValue: '30' }
    });
    await commitFixtures([write(`${clinic}/patients/live-schedule-patient`, {
      name: 'Fictional live follow-up', status: 'Waiting'
    }), followUpFixture]);
    await viewer.page.getByRole('heading', { name: 'Fictional live follow-up · Follow-up' }).waitFor();
    await remote.page.getByRole('heading', { name: 'Fictional live follow-up' }).waitFor();
    await remote.page.getByRole('button', { name: 'Mark contacted' }).click();
    await remote.page.getByText(/Contact recorded/).waitFor();
    await viewer.page.getByRole('navigation').getByRole('button', { name: 'Overview', exact: true }).click();
    await viewer.page.getByRole('button', { name: 'Follow-up queue', exact: true }).click();
    await viewer.page.getByText(/Contact recorded/).waitFor();
    await remote.page.getByRole('button', { name: 'Undo contact' }).click();
    await viewer.page.getByText('Needs contact', { exact: true }).waitFor();
    await commitFixtures([{
      update: { name: `${clinic}/appointments/${followUpId}`, fields: { status: { stringValue: 'cancelled' } } },
      updateMask: { fieldPaths: ['status'] }
    }]);
    await viewer.page.getByText('No scheduled follow-ups are due.').waitFor();

    await t.test('Owner removal denies access until the Member accepts a new invitation', async () => {
      await commitFixtures([{
        update: { name: `${clinic}/patients/live-schedule-patient`, fields: {
          name: { stringValue: 'Fictional live follow-up' },
          status: { stringValue: 'Waiting' },
          ownerName: { stringValue: 'Alex Reyes' },
          ownerContact: { stringValue: '5550001111' },
          ownerEmail: { stringValue: 'private@example.com' },
          ownerAddress: { stringValue: 'Synthetic private address' },
        } },
      }]);
      await viewer.page.getByRole('button', { name: 'Patients', exact: true }).click();
      const patient = viewer.page.getByRole('row').filter({ hasText: 'Fictional live follow-up' });
      await patient.waitFor();
      await patient.click();
      const privateAddress = viewer.page.getByText('Synthetic private address', { exact: true });
      await privateAddress.waitFor();

      await remote.page.getByRole('navigation', { name: 'Administration' })
        .getByRole('button', { name: 'Team & invitations', exact: true }).click();
      const memberEmail = remote.page.getByText(accounts.viewer.email, { exact: true });
      const memberRow = memberEmail.locator('xpath=../..');
      remote.page.once('dialog', dialog => dialog.accept());
      await memberRow.getByRole('button', { name: 'Remove', exact: true }).click();
      await remote.page.getByRole('status').filter({ hasText: 'Member removed from the clinic.' }).waitFor();
      await memberRow.waitFor({ state: 'detached' });

      assert.equal(await viewer.page.evaluate(() => window.fixture.currentUserUid()), accounts.viewer.uid,
        'removal must not be confused with signing the Member out');
      assert.deepEqual(
        await viewer.page.evaluate(id => window.fixture.probeClinicAccess(id), clinicId),
        { read: 'permission-denied', write: 'permission-denied' }
      );
      await viewer.page.getByRole('heading', { name: 'Clinics you can access' }).waitFor();
      assert.equal(await privateAddress.count(), 0,
        'sensitive patient details should no longer remain visible after Member removal');
      assert.equal(await viewer.page.getByText(clinicName, { exact: true }).count(), 0,
        'the revoked clinic must not remain selectable');

      // Model a stale mirror on a fresh connected load without this tab's
      // revocation marker. The canonical membership remains deleted.
      const indexPath = `${documents}/users/${accounts.viewer.uid}/clinics/${clinicId}`;
      await commitFixtures([write(indexPath, { clinicId, clinicName, role: 'viewer' })]);
      const freshContext = await app.newContext();
      try {
        const freshPage = await app.open(freshContext, []);
        await freshPage.getByPlaceholder('you@example.com').fill(accounts.viewer.email);
        await freshPage.getByPlaceholder('Enter your password').fill(password);
        await freshPage.getByRole('button', { name: 'Sign In', exact: true }).click();
        await freshPage.getByText(/No clinic memberships yet/).waitFor();
        assert.equal(await freshPage.getByText(clinicName, { exact: true }).count(), 0);
        assert.equal(await freshPage.getByText('Synthetic private address', { exact: true }).count(), 0);
      } finally {
        await freshContext.close();
        await commitFixtures([{ delete: indexPath }]);
      }

      await remote.page.getByPlaceholder('person@example.com').fill(accounts.viewer.email);
      await remote.page.getByRole('button', { name: 'Create invite' }).click();
      const reinviteUrl = await remote.page.getByRole('textbox', { name: 'New invitation link' }).inputValue();
      await viewer.page.goto(reinviteUrl);
      await viewer.page.getByPlaceholder('you@example.com').fill(accounts.viewer.email);
      await viewer.page.getByPlaceholder('Enter your password').fill(password);
      await viewer.page.getByRole('button', { name: 'Sign In', exact: true }).click();
      await verifyInvitee(viewer.page, accounts.viewer.email);
      assert.equal(await viewer.page.evaluate(id => window.fixture.isClinicRevoked(id), clinicId), true,
        'the revocation marker must still block access before the new invitation is accepted');
      await viewer.page.evaluate(path => { window.expectedReinviteMembership = path; },
        `clinics/${clinicId}/members/${accounts.viewer.uid}`);
      await viewer.page.getByRole('button', { name: 'Accept invitation' }).click();
      await viewer.page.getByRole('button', { name: 'Clinical audit' }).waitFor();
      assert.equal(await viewer.page.evaluate(() => window.reinviteMembershipConfirmed), true,
        'the acceptance flow must confirm canonical membership from the server');
      assert.equal(await viewer.page.evaluate(id => window.fixture.isClinicRevoked(id), clinicId), false,
        'accepting a new invitation clears the revocation marker before opening the clinic');
      await viewer.page.getByRole('button', { name: 'Patients', exact: true }).click();
      await patient.click();
      await privateAddress.waitFor();
    });

    // Removing the owner's canonical membership must revoke the open workspace
    // rather than leaving an import screen over stale clinic data.
    const revokeAccess = await fetch(`http://${host}/v1/${documents}:commit`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ writes: [
        { delete: `${clinic}/members/${accounts.owner.uid}` },
        { delete: `${documents}/users/${accounts.owner.uid}/clinics/${clinicId}` },
      ] }),
    });
    assert.equal(revokeAccess.status, 200, await revokeAccess.text());
    await remote.page.getByRole('heading', { name: 'Clinics you can access' }).waitFor();
    assert.equal(await remote.page.getByRole('button', { name: 'Clinic setup' }).count(), 0);
    assert.equal(await remote.page.evaluate(id => window.fixture.isClinicRevoked(id), clinicId), true);
    assert.deepEqual(
      await remote.page.evaluate(id => window.fixture.probeClinicAccess(id), clinicId),
      { read: 'permission-denied', write: 'permission-denied' }
    );
    // Rules remain the boundary independently of the client revocation path.
    assert.equal(await remote.page.evaluate(id => window.fixture.probeInventoryWrite(id, 'CSV-DENIED'), clinicId),
      'permission-denied');
    assert.deepEqual(remote.errors, []);
    assert.equal((await list('inventory')).some(row => row.name.endsWith('/CSV-DENIED')), false);

    // The unrelated clinic's owner is still write-capable in the UI. While the
    // browser context is offline, the signed-in gate must refuse to start a
    // clinical write, and no document may appear in Firestore on reconnect.
    await other.page.getByRole('navigation', { name: 'Administration' }).getByRole('button', { name: 'Clinic setup' }).click();
    const offlineFile = other.page.locator('#inventoryCsvUpload');
    await offlineFile.setInputFiles({
      name: 'fictional-offline.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Item Code,Item Name,Category,Stock\nCSV-OFFLINE,Offline attempt,Supplies,1\n'),
    });
    const offlinePreview = other.page.getByRole('region', { name: 'Review inventory CSV' });
    await offlinePreview.waitFor();
    await other.context.setOffline(true);
    await offlineBanner(other.page).waitFor();
    assert.equal(await other.page.evaluate(() => navigator.onLine), false);
    await offlinePreview.waitFor({ state: 'hidden' });
    assert.equal(await offlineFile.isDisabled(), true);
    await other.context.setOffline(false);
    await offlineBanner(other.page).waitFor({ state: 'detached' });
    assert.equal(await offlinePreview.count(), 0);
    await other.context.setOffline(true);
    await offlineBanner(other.page).waitFor();
    assert.equal(await other.page.getByText(/saved to cloud database/i).count(), 0);
    const offlineRows = await fetch(`http://${host}/v1/${otherClinic}/inventory?pageSize=100`, { headers: admin });
    assert.deepEqual((await offlineRows.json()).documents ?? [], []);
    const everyday = other.page.getByRole('navigation', { name: 'Everyday work' });
    await everyday.getByRole('button', { name: 'Patients', exact: true }).click();
    assert.equal(await other.page.getByRole('button', { name: 'Record visit', exact: true }).isDisabled(), true);
    assert.equal(await other.page.getByRole('button', { name: 'Add patient', exact: true }).isDisabled(), true);
    await other.page.getByRole('searchbox', { name: 'Filter loaded records' }).waitFor();
    await other.page.getByText(/Offline: use Filter loaded records/).waitFor();
    assert.equal(await other.page.getByRole('form', { name: 'Search clinic patients' }).count(), 0);
    await other.context.setOffline(false);
    await offlineBanner(other.page).waitFor({ state: 'detached' });
    const reconnectedRows = await fetch(`http://${host}/v1/${otherClinic}/inventory?pageSize=100`, { headers: admin });
    assert.deepEqual((await reconnectedRows.json()).documents ?? [], []);
    assert.deepEqual(other.errors, []);

    await t.test('CSV keeps the unconfirmed outcome and import lock across workspace navigation', () => inSettings('viewer', async page => {
      await page.locator('#inventoryCsvUpload').setInputFiles({
        name: 'fictional-lost-response.csv', mimeType: 'text/csv',
        buffer: Buffer.from('Item Code,Item Name,Category,Stock\nCSV-FIRST-SAVED,First supply,Supplies,9\nCSV-ACK-LOST,Unconfirmed supply,Supplies,1\nCSV-NOT-ATTEMPTED,Another supply,Supplies,3'),
      });
      await page.evaluate(() => window.fixture.loseInventoryImportResponse('CSV-ACK-LOST'));
      await page.getByRole('button', { name: 'Import 3 items' }).click();
      await page.waitForFunction(() => window.importResponseHeld);
      await page.getByRole('navigation', { name: 'Everyday work' }).getByRole('button', { name: 'Overview', exact: true }).click();
      await page.getByRole('navigation', { name: 'Administration' }).getByRole('button', { name: 'Clinic setup' }).click();
      const locked = await page.locator('#inventoryCsvUpload').isDisabled();
      await page.evaluate(() => window.releaseImportResponse());
      assert.equal(locked, true, 'a remount must not allow a second import while a row is in flight');
      assert.equal(await page.evaluate(() => window.inventoryImportMaxAttempts), 1, 'the SDK must not replay an ambiguous CSV write');
      const status = page.getByRole('status', { name: 'Inventory CSV import result' });
      await status.getByText(/Confirmed saved: 1.*Outcome unconfirmed for row 3 \(CSV-ACK-LOST\).*Not attempted: 1.*lines 4/).waitFor();
      await page.getByRole('navigation', { name: 'Everyday work' }).getByRole('button', { name: 'Overview', exact: true }).click();
      await page.getByRole('navigation', { name: 'Administration' }).getByRole('button', { name: 'Clinic setup' }).click();
      await status.getByText(/Outcome unconfirmed for row 3 \(CSV-ACK-LOST\)/).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Import 3 items' }).count(), 0);
    }));
    for (const collection of ['inventory', 'inventoryImportReceipts']) {
      const imported = (await list(collection)).map(doc => doc.name.split('/').at(-1));
      assert.ok(imported.includes('CSV-FIRST-SAVED'));
      assert.ok(imported.includes('CSV-ACK-LOST'));
      assert.ok(!imported.includes('CSV-NOT-ATTEMPTED'));
    }
    await t.test('CSV reports a reserved SKU as rejected without adding audit events or receipts', () => inSettings('viewer', async page => {
      const before = await Promise.all(['inventory', 'auditEvents', 'inventoryImportReceipts'].map(list));
      await page.locator('#inventoryCsvUpload').setInputFiles({
        name: 'fictional-sku-conflict.csv', mimeType: 'text/csv',
        // MED-ENR50 was deleted above; its audit head still reserves the code.
        buffer: Buffer.from('Item Code,Item Name,Category,Stock\nMED-ENR50,Conflicting supply,Supplies,1\nCSV-AFTER-CONFLICT,Later supply,Supplies,3'),
      });
      await page.getByRole('button', { name: 'Import 2 items' }).click();
      const status = page.getByRole('status', { name: 'Inventory CSV import result' }).filter({ hasText: 'Import stopped' });
      assert.match(await status.innerText(), /Confirmed saved: 0.*Rejected before save: row 2 \(MED-ENR50\).*SKU.*Not attempted: 1/);
      assert.deepEqual(await Promise.all(['inventory', 'auditEvents', 'inventoryImportReceipts'].map(list)), before);
    }));
  } finally {
    await other?.context.close();
    await remote?.context.close();
    await viewer?.context.close();
    await app.close();
  }
});

test('a real Firebase identity change clears an open inventory view without an offline banner', { timeout: 180000 }, async () => {
  const clinicId = `identity-${Date.now()}`;
  const clinicName = 'Fictional identity clinic';
  const password = 'SyntheticIdentityFixture123!';
  const email = `${clinicId}-viewer@example.com`;
  const signup = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const result = await signup.json();
  assert.equal(signup.status, 200, result.error?.message);
  const uid = result.localId;
  const documents = `projects/${projectId}/databases/(default)/documents`;
  const clinic = `${documents}/clinics/${clinicId}`;
  const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
  const write = (name, data) => ({
    update: { name, fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [
      key, typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value },
    ])) },
  });
  const seed = await fetch(`http://${host}/v1/${documents}:commit`, {
    method: 'POST', headers: admin,
    body: JSON.stringify({ writes: [
      write(clinic, { name: clinicName, ownerId: uid, aiEnabled: false }),
      write(`${clinic}/members/${uid}`, { uid, email, role: 'viewer' }),
      write(`${documents}/users/${uid}/clinics/${clinicId}`, { clinicId, clinicName, role: 'viewer' }),
      write(`${clinic}/inventory/AUTH-ITEM`, { itemCode: 'AUTH-ITEM', itemName: 'Identity cached item',
        category: 'Supplies', stock: '3', buyingPrice: '1', sellingPrice: '2', threshold: '0' }),
    ] }),
  });
  assert.equal(seed.status, 200, await seed.text());

  const app = await startFixture(inventoryFixture);
  let context;
  try {
    context = await app.newContext();
    const errors = [];
    const page = await app.open(context, errors);
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Enter your password').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`${clinicName}.*member`, 'i') }).click();
    await page.getByRole('navigation').getByRole('button', { name: 'Inventory', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: 'Identity cached item' });
    const banner = () => page.getByRole('status').filter({ hasText: 'No internet connection' });
    await row.waitFor();
    assert.equal(await banner().count(), 0);

    // Ordinary connection loss keeps the trusted-device cache readable.
    await context.setOffline(true);
    await banner().waitFor();
    assert.equal(await row.count(), 1);
    await context.setOffline(false);
    await banner().waitFor({ state: 'detached' });

    await row.getByText('Identity cached item', { exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
    await drawer.waitFor();
    // A real Firebase auth change clears both the table and the open drawer.
    await page.evaluate(() => window.fixture.signOut());
    await row.waitFor({ state: 'detached' });
    assert.equal(await drawer.count(), 0, 'the drawer must not retain clinical data after access changes');
    assert.equal(await page.getByRole('button', { name: 'Retry inventory', exact: true }).count(), 0);
    assert.equal(await banner().count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context?.close();
    await app.close();
  }
});
