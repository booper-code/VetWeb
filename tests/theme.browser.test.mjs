import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { buildThemeWorkspaceFixture } from './fixtures/theme-workspace.mjs';
import { openAppointments } from './helpers/static-demo-browser.mjs';

const STORAGE_KEY = 'vetcloud.appearance.v1';
const PALETTE_STORAGE_KEY = 'vetcloud.palette.v1';
const canvasByTheme = { dark: 'rgb(10, 12, 15)', light: 'rgb(244, 245, 246)' };
const canvasByPalette = {
  obsidian: { light: 'rgb(244, 245, 246)', dark: 'rgb(10, 12, 15)' },
  botanical: { light: 'rgb(248, 247, 242)', dark: 'rgb(16, 25, 21)' },
  indigo: { light: 'rgb(244, 245, 248)', dark: 'rgb(11, 13, 24)' },
};

async function assertDarkSurface(locator) {
  const { background, contrast } = await locator.evaluate(element => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    const paint = color => { context.fillStyle = color; context.fillRect(0, 0, 1, 1); };
    const luminance = () => {
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ancestors = [];
    for (let node = element; node; node = node.parentElement) ancestors.unshift(node);
    paint('white');
    ancestors.forEach(node => paint(getComputedStyle(node).backgroundColor));
    const background = luminance();
    paint(getComputedStyle(element).color);
    const text = luminance();
    return { background, contrast: (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05) };
  });
  assert.ok(background < 0.18, `${locator} has a bright dark-mode surface (luminance ${background.toFixed(2)})`);
  assert.ok(contrast >= 4.5, `${locator} dark-mode contrast is ${contrast.toFixed(2)}:1`);
}

test('the static export applies the saved or system theme before hydration', { timeout: 60000 }, async t => {
  const root = resolve('out');
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  const styles = html.match(/<link\b(?=[^>]*\brel="stylesheet")[^>]*>/g) ?? [];
  const initializer = (html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [])
    .find(script => !script.includes(' src=') && script.includes(STORAGE_KEY));
  let fixtureScript = '';
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/theme-fixture') {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end(
          `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">${initializer ?? ''}${styles.join('')}</head><body><div id="theme-fixture"></div><script src="/theme-fixture.js"></script></body></html>`,
        );
        return;
      }
      if (url.pathname === '/theme-fixture.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(fixtureScript);
        return;
      }
      const path = resolve(root, `.${url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)}`);
      if (!path.startsWith(`${root}${sep}`)) { response.writeHead(403).end(); return; }
      const data = await readFile(path);
      response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(data);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    for (const [name, system, saved, expected] of [
      ['saved Dark wins over light OS', 'light', 'dark', 'dark'],
      ['saved Light wins over dark OS', 'dark', 'light', 'light'],
      ['first visits follow the OS', 'dark', null, 'dark'],
      ['unknown saved values are ignored', 'dark', 'unknown', 'dark'],
      ['blocked storage still follows OS', 'dark', 'blocked', 'dark'],
    ]) {
      await t.test(name, async () => {
        const context = await browser.newContext({ colorScheme: system, serviceWorkers: 'block' });
        let resume;
        const hydration = new Promise(resolve => { resume = resolve; });
        try {
          await context.addInitScript(({ key, value }) => {
            if (value === 'blocked') {
              Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage blocked', 'SecurityError'); } });
            } else if (value) {
              localStorage.setItem(key, value);
            }
          }, { key: STORAGE_KEY, value: saved });
          await context.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js')) await hydration;
            return route.continue();
          });
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.goto(origin, { waitUntil: 'commit' });
          await page.getByRole('heading', { name: 'Secure Staff Login', exact: true }).waitFor();
          const state = () => page.locator('html').evaluate(element => ({
            theme: element.dataset.theme,
            scheme: getComputedStyle(element).colorScheme,
            canvas: getComputedStyle(element).backgroundColor,
          }));
          const expectedState = { theme: expected, scheme: expected, canvas: canvasByTheme[expected] };
          assert.deepEqual(await state(), expectedState);
          if (expected === 'dark') await assertDarkSurface(page.getByRole('heading', { name: 'Secure Staff Login' }));
          resume();
          await page.waitForLoadState('load');
          await page.getByRole('button', { name: 'Create an account', exact: true }).click();
          await page.getByRole('heading', { name: 'Create your account', exact: true }).waitFor();
          assert.deepEqual(await state(), expectedState, 'hydration should not reset the appearance');
          assert.deepEqual(errors, []);
        } finally {
          resume();
          await context.close();
        }
      });
    }
    await t.test('switching theme survives reload, demo sign-in and sign-out', async () => {
      const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 320, height: 720 }, serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const select = page.getByRole('combobox', { name: 'Appearance' });
        const waitForTheme = expected => page.waitForFunction(theme => document.documentElement.dataset.theme === theme, expected);
        await page.goto(origin);
        await waitForTheme('light');
        await select.selectOption('dark');
        await waitForTheme('dark');
        await page.reload();
        await waitForTheme('dark');
        assert.equal(await select.inputValue(), 'dark');
        const paletteSelect = page.getByRole('combobox', { name: 'Color theme' });
        assert.equal(await paletteSelect.inputValue(), 'obsidian');
        for (const paletteId of ['botanical', 'indigo', 'obsidian']) {
          await paletteSelect.selectOption(paletteId);
          await page.waitForFunction(p => document.documentElement.dataset.palette === p, paletteId);
          const bg = await page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor);
          assert.equal(bg, canvasByPalette[paletteId].dark, `${paletteId} dark canvas should match token`);
          await assertDarkSurface(page.getByRole('heading', { name: 'Secure Staff Login' }));
        }
        await paletteSelect.selectOption('indigo');
        await page.reload();
        assert.equal(await page.locator('html').getAttribute('data-palette'), 'indigo');
        assert.equal(await page.evaluate(key => localStorage.getItem(key), PALETTE_STORAGE_KEY), 'indigo');
        await paletteSelect.selectOption('obsidian');
        await assertDarkSurface(page.getByRole('heading', { name: 'Secure Staff Login' }));
        await assertDarkSurface(page.getByPlaceholder('you@example.com'));
        await page.getByPlaceholder('you@example.com').fill('admin@binanvet.com');
        await page.getByPlaceholder('Enter your password').fill('admin123');
        await page.getByRole('button', { name: 'Sign In', exact: true }).click();
        await page.getByRole('heading', { name: 'Things to review' }).waitFor();
        await assertDarkSurface(page.getByRole('heading', { name: 'Things to review' }));
        // Below md the header no longer shows Appearance; use the Clinic setup card.
        const openClinicSetup = async () => {
          await page.getByRole('button', { name: 'Toggle navigation' }).click();
          await page.getByRole('complementary', { name: 'Main navigation' }).getByRole('button', { name: 'Clinic setup', exact: true }).click();
          await page.getByRole('heading', { name: 'Clinic setup', exact: true }).waitFor();
        };
        await openClinicSetup();
        const clinicAppearance = page.getByRole('main').getByRole('combobox', { name: 'Appearance' });
        assert.equal(await clinicAppearance.inputValue(), 'dark');
        for (const width of [320, 390, 767, 768, 1280]) {
          await page.setViewportSize({ width, height: 720 });
          const banner = page.getByRole('banner');
          if (width < 768 || await banner.count() > 0) {
            const controlsFit = await banner.evaluate(header => {
              const controls = [...header.querySelectorAll('button, select, input')].filter(node => node.getClientRects().length);
              const bounds = controls.map(node => node.getBoundingClientRect());
              return bounds.every(({ left, right, width }) => left >= 0 && right <= document.documentElement.clientWidth && width > 0) &&
                bounds.every((a, i) => bounds.slice(i + 1).every(b =>
                  a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
            });
            assert.ok(controlsFit, `header controls should fit without overlapping at ${width}px`);
          }
          if (width < 768) {
            const appearanceBox = await clinicAppearance.boundingBox();
            assert.ok(appearanceBox && appearanceBox.height >= 44,
              `Clinic setup Appearance combobox should be at least 44px tall at ${width}px (got ${appearanceBox?.height})`);
          }
        }
        await page.setViewportSize({ width: 320, height: 720 });
        for (const [tab, heading] of [
          ['Appointments', 'Appointments & reminders'],
          ['Patients', 'Patients'],
          ['Inventory', 'Inventory'],
          ['Staff & Payroll', 'Staff & Payroll'],
          ['Clinic setup', 'Clinic setup'],
          ['My account', 'My account'],
        ]) {
          await page.getByRole('button', { name: 'Toggle navigation' }).click();
          if (tab === 'Appointments') {
            // The sidebar and dashboard links are hidden; use the assistant action.
            await openAppointments(page);
          } else {
            await page.getByRole('complementary', { name: 'Main navigation' }).getByRole('button', { name: tab, exact: true }).click();
          }
          await assertDarkSurface(page.getByRole('heading', { name: heading, exact: true }));
          if (tab === 'Appointments') {
            await page.getByRole('button', { name: 'New appointment' }).click();
            const form = page.getByRole('form', { name: 'Appointment details' });
            await assertDarkSurface(form.getByLabel('Scheduled date & time'));
            await form.getByRole('button', { name: 'Discard form' }).click();
          }
          if (tab === 'Patients') {
            await page.getByRole('button', { name: 'Add patient', exact: true }).click();
            await assertDarkSurface(page.getByPlaceholder('e.g. Buster'));
          }
          if (tab === 'Inventory') await assertDarkSurface(page.getByRole('heading', { name: 'Unified Catalog List' }));
          if (tab === 'Staff & Payroll') await assertDarkSurface(page.getByRole('heading', { name: 'Clinic roster' }));
          if (tab === 'My account') await assertDarkSurface(page.getByRole('heading', { name: 'Device storage' }));
        }
        await openClinicSetup();
        await clinicAppearance.selectOption('system');
        await waitForTheme('light');
        await page.emulateMedia({ colorScheme: 'dark' });
        await waitForTheme('dark');
        await clinicAppearance.selectOption('light');
        await waitForTheme('light');
        await page.emulateMedia({ colorScheme: 'light' });
        await page.emulateMedia({ colorScheme: 'dark' });
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
        await page.getByRole('button', { name: 'Toggle navigation' }).click();
        await page.getByRole('button', { name: 'Logout', exact: true }).click();
        await page.getByRole('heading', { name: 'Secure Staff Login' }).waitFor();
        assert.equal(await select.inputValue(), 'light');
         assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
    await t.test('a changed or removed inventory row cannot be deleted from a stale editor', async () => {
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      try {
        await page.goto(`${origin}/theme-fixture?inventory-review`);
        const button = name => page.getByRole('button', { name, exact: true });
        await button('Fictional stock').click();
        await button('Edit Item Details').click();
        await page.getByLabel('Item Name / Description').fill('Unsaved fictional name');
        await button('Delete Catalog Item').click();
        await page.evaluate(() => window.changeFixtureItem(false));
        await page.getByText('This item changed. Reopen it before confirming deletion.', { exact: true }).waitFor();
        assert.equal(await button('Yes, Confirm Delete').count(), 0);
        await button('Cancel').click();
        await page.evaluate(() => window.changeFixtureItem(true));
        await page.getByRole('status').getByText('Item no longer available.').waitFor();
        assert.equal(await button('Close').evaluate(node => node === document.activeElement), true);
        await page.keyboard.press('Escape');
        await button('Keep editing').click();
        await page.getByText('Item no longer available.').waitFor();
        await page.keyboard.press('Escape');
        await button('Discard changes').click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Unified Catalog List');
      } finally { await page.close(); }
    });
    await t.test('a vanished shortcut never opens another row and a read-only drawer exposes no edit action', async () => {
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      try {
        await page.goto(`${origin}/theme-fixture?inventory-review&vanished&read-only`);
        await page.getByRole('status').getByText('Item no longer available.').waitFor();
        const drawer = page.getByRole('dialog');
        assert.equal(await drawer.count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Add item or service' }).isDisabled(), true);
        await page.getByRole('button', { name: 'Fictional stock', exact: true }).click();
        assert.equal(await drawer.getByRole('button', { name: 'Edit Item Details' }).isDisabled(), true);
      } finally { await page.close(); }
    });
    await t.test('visit selection displays the freshest exact-ID patient while directory and detail reads catch up', async () => {
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const page = await browser.newPage();
      try {
        page.setDefaultTimeout(5000);
        const button = name => page.getByRole('button', { name, exact: true });
        const dossier = page.getByRole('dialog');
        const recorder = dossier.getByRole('group', { name: 'Record visit details' });
        const selectPatient = async () => {
          await page.goto(`${origin}/theme-fixture?patient-review`);
          await button('Start fixture visit').click();
          await page.getByRole('searchbox').fill('Current');
          await button('Search').click();
          await button('Choose patient Current name (P-1)').click();
          await recorder.getByLabel('Clinical notes').waitFor();
        };
        await selectPatient();
        assert.equal(await recorder.getByLabel('Clinical notes').isEnabled(), true);
        assert.equal(await dossier.getByRole('heading', { name: 'Current name', exact: true }).count(), 1);
        assert.equal(await dossier.getByRole('link', { name: '09222222222' }).count(), 1);
        assert.match(await recorder.innerText(), /Current name.*Current guardian/);
        await page.waitForFunction(() => typeof window.confirmFixturePatient === 'function');
        const confirm = (revision, name) => page.evaluate(({ revision, name }) => window.confirmFixturePatient({
          revision, name, ownerName: name + ' guardian', ownerContact: '09333333333', status: 'Outpatient',
          species: 'Canine', breed: 'Aspin', weight: 10,
        }), { revision, name });
        await confirm(3, 'Newer name');
        await dossier.getByRole('heading', { name: 'Newer name', exact: true }).waitFor();
        await recorder.getByLabel('Clinical notes').fill('Keep this visit draft');
        await page.evaluate(() => window.listFixturePatient(0));
        await confirm(1, 'Late older name');
        await page.evaluate(() => new Promise(requestAnimationFrame));
        assert.match(await recorder.innerText(), /Newer name.*Newer name guardian/);
        assert.equal(await recorder.getByLabel('Clinical notes').inputValue(), 'Keep this visit draft');

        await button('Profile').click();
        await button('Edit Dossier Details').click();
        await confirm(4, 'Confirmed profile update');
        await dossier.getByRole('heading', { name: 'Confirmed profile update', exact: true }).waitFor();
        await button('Save Changes to Dossier').click();
        await dossier.getByRole('alert').getByText('Profile draft revision: 3').waitFor();
        await page.evaluate(() => window.confirmFixturePatient(null));
        await dossier.waitFor({ state: 'hidden' });
        await page.getByRole('status').getByText(/no longer available/).waitFor();
        assert.equal(await page.evaluate(() => window.visitFixtureWrites), 0);

        await selectPatient();
        await page.waitForFunction(() => typeof window.denyFixturePatient === 'function');
        await page.evaluate(() => window.denyFixturePatient());
        await dossier.waitFor({ state: 'hidden' });
        await page.getByRole('status').getByText(/no longer available/).waitFor();
      } finally { await page.close(); }
    });
    await t.test('dossier Overview includes the confirmed visit shown in History before the list catches up', async () => {
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const page = await browser.newPage();
      try {
        page.setDefaultTimeout(5000);
        await page.goto(`${origin}/theme-fixture?patient-review&focused-visit`);
        await page.getByRole('button', { name: /Former name/ }).click();
        const dossier = page.getByRole('dialog');
        const button = name => dossier.getByRole('button', { name, exact: true });
        await button('Record visit for this patient').click();
        const note = 'Fictional completed visit confirmed by ID';
        await dossier.getByLabel('Clinical notes').fill(note);
        await button('Save visit').click();
        const visit = dossier.getByRole('article').filter({ hasText: note });
        await visit.waitFor().catch(async error => {
          assert.fail(`${error.message}\n${await dossier.innerText()}`);
        });

        await button('Overview').click();
        const overview = dossier.getByRole('region', { name: 'Overview' });
        assert.match(await overview.innerText(), /Fictional completed visit confirmed by ID/);
        await button('Open visit').click();
        await visit.waitFor();
        assert.equal(await visit.count(), 1);
      } finally { await page.close(); }
    });
    await t.test('clinic creation waits for a server-confirmed empty membership list', async () => {
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(4000);
        await page.goto(`${origin}/theme-fixture?cache-empty&invalid-invite`);
        const retry = page.getByRole('button', { name: 'Retry', exact: true });
        const empty = page.getByText(/No clinic memberships yet/);
        const create = page.getByRole('button', { name: 'Create clinic', exact: true });
        const known = page.getByRole('button', { name: /Owner clinic/ });
        const unconfirmed = page.getByText(/Could not confirm your clinic memberships/);
        const noSetup = async () => {
          assert.equal(await empty.count(), 0);
          assert.equal(await create.count(), 0);
        };
        await create.or(unconfirmed).waitFor();
        await noSetup();
        await unconfirmed.waitFor();
        await context.setOffline(true);
        await retry.click();
        await unconfirmed.waitFor();
        await noSetup();

        await context.setOffline(false);
        await page.evaluate(() => {
          window.recoverMemberships = true;
          window.fixtureLoad = new Promise(resolve => { window.releaseFixtureLoad = resolve; });
        });
        await retry.click();
        await page.getByText('Loading clinics…').waitFor();
        await noSetup();
        await page.evaluate(() => window.releaseFixtureLoad());
        await known.waitFor();
        await page.getByText('This invitation is unavailable.', { exact: false }).waitFor();
        assert.equal(await empty.count(), 0);

        await page.evaluate(() => { window.recoverMemberships = false; });
        await retry.click();
        await unconfirmed.waitFor();
        await known.waitFor();
        await noSetup();
        await page.evaluate(() => { window.failMemberships = true; });
        await retry.click();
        await page.getByText(/Could not load your clinics/).waitFor();
        await known.waitFor();
        await noSetup();

        await page.goto(`${origin}/theme-fixture?pending-empty`);
        await unconfirmed.waitFor();
        await noSetup();

        await page.goto(`${origin}/theme-fixture?empty`);
        await empty.waitFor();
        await page.getByPlaceholder('Clinic name').fill('Fictional new clinic');
        assert.equal(await create.isEnabled(), true);
      } finally { await context.close(); }
    });
    await t.test('clinic selection and gated components use the real themed styles with local adapters', async () => {
      assert.ok(initializer && styles.length, 'the fixture requires the built shell initializer and stylesheet');
      fixtureScript ||= await buildThemeWorkspaceFixture();
      const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const select = page.getByRole('combobox', { name: 'Appearance' });
        await page.goto(`${origin}/theme-fixture?load-error`);
        await assertDarkSurface(page.getByRole('alert'));
        assert.equal(await page.getByText(/No clinic memberships yet/).count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Create clinic' }).count(), 0);
        if (process.env.CLINIC_UX_SCREENSHOTS) {
          await select.selectOption('light');
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: join(process.env.CLINIC_UX_SCREENSHOTS, 'workspace-error.png') });
          await select.selectOption('dark');
          await page.setViewportSize({ width: 1280, height: 900 });
        }
        await page.evaluate(() => { window.recoverMemberships = true; });
        await page.getByRole('button', { name: 'Retry' }).click();
        await page.getByRole('button', { name: /Owner clinic/ }).waitFor();
        await page.getByText('Signed in as local-fixture@example.test').waitFor();
        await page.goto(`${origin}/theme-fixture?empty`);
        await page.getByText(/No clinic memberships yet/).waitFor();
        await page.goto(`${origin}/theme-fixture?invalid-invite`);
        await page.getByRole('alert').filter({ hasText: /invitation/i }).waitFor();
        await page.getByRole('button', { name: /Owner clinic/ }).waitFor();
        await page.goto(`${origin}/theme-fixture?loading&long-email`);
        await assertDarkSurface(page.getByText('Loading clinics…'));
        await page.evaluate(() => window.releaseFixtureLoad());
        await assertDarkSurface(page.getByRole('heading', { name: 'Verify your email to open and accept this invitation' }));
        await assertDarkSurface(page.getByPlaceholder('Clinic name'));
        await select.selectOption('light');
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
        await select.selectOption('dark');
        await page.getByRole('button', { name: /Owner clinic/ }).click();
        await assertDarkSurface(page.getByRole('heading', { name: 'Team & invitations', exact: true }));
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
        const navigation = page.getByRole('complementary', { name: 'Main navigation' });
        assert.equal(await navigation.getByText('Owner', { exact: true }).count(), 1);
        await navigation.getByRole('button', { name: 'Clinical audit', exact: true }).click();
        await assertDarkSurface(page.getByRole('cell', { name: /fixture-patient/ }));
        await navigation.getByRole('button', { name: 'Laboratory & AI', exact: true }).click();
        const labExample = page.getByRole('button', { name: 'Show fictional example' });
        await assertDarkSurface(labExample);
        await labExample.click();
        await assertDarkSurface(page.getByText(/Example report status: no results available/));
        await navigation.getByRole('button', { name: /Current clinic/ }).click();
        await page.setViewportSize({ width: 320, height: 720 });
        await assertDarkSurface(page.getByRole('heading', { name: 'Your clinic workspace' }));
        const layout = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
        assert.ok(layout, 'clinic chooser should fit a narrow mobile viewport');
        const cardBounds = await page.getByRole('heading', { name: 'Your clinic workspace' }).locator('../..').boundingBox();
        for (const control of [select, page.getByRole('button', { name: 'Sign out' })]) {
          const box = await control.boundingBox();
          assert.ok(box && box.x >= cardBounds.x && box.x + box.width <= cardBounds.x + cardBounds.width,
            `${control} must not be clipped by the clinic card`);
        }
          await page.getByRole('button', { name: /Member clinic/ }).click();
          await assertDarkSurface(page.getByRole('status').filter({ hasText: 'Member workspace' }));
          await page.getByRole('button', { name: 'Toggle navigation' }).click();
         assert.equal(await navigation.getByRole('button', { name: 'Clinical audit', exact: true }).count(), 1);
         assert.equal(await navigation.getByRole('button', { name: 'Team & invitations', exact: true }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
