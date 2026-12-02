import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const exportDirectory = 'out-production';

test('production static export retains the offline shell and applies the v1 UI scope', async () => {
  const [html, headers] = await Promise.all([
    readFile(`${exportDirectory}/index.html`, 'utf8'),
    readFile(`${exportDirectory}/_headers`, 'utf8'),
  ]);
  assert.match(html, /<meta name="vetcloud-static-shell" content="1"/);
  assert.doesNotMatch(html, /TEST STAGING/);
  assert.match(headers, /^\/sw\.js\r?\n  Cache-Control: no-cache\r?\n  Service-Worker-Allowed: \//m);

  await withStaticDemoBrowser(async ({ page, button, go, context }) => {
    const toggle = button(page, 'Toggle navigation');
    if (await toggle.isVisible()) await toggle.click();
    await button(page.getByRole('navigation', { name: 'Administration' }), 'Clinic setup').click();
    assert.equal(await page.getByRole('switch', { name: 'Enable AI features' }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'AI Provider Connection' }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'Import inventory CSV' }).count(), 1);
    assert.equal(await page.getByText('Provider connections are unavailable in the offline demo.').count(), 0);

    await go('Overview');
    assert.equal(await button(page, 'Follow-up queue').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Appointments', exact: true }).count(), 0);
    await button(page, 'End-of-day report').click();
    await page.getByRole('heading', { name: 'Saved clinical visits' }).waitFor();
    await page.getByRole('heading', { name: 'Pending visit charges' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Completed appointments' }).count(), 0);
    await button(page, 'Back to overview').click();
    await go('Patients');
    await page.getByRole('row').filter({ hasText: 'Dobby' }).click();
    await page.getByRole('heading', { name: 'Patient Clinical Dossier' }).waitFor();
    assert.equal(await page.getByText('Next booked appointment').count(), 0);
    await button(page, 'Close dossier').click();

    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active));
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('heading', { name: 'No internet connection' }).waitFor();
    await page.getByPlaceholder('you@example.com').fill('admin@binanvet.com');
    await page.getByPlaceholder('Enter your password').fill('admin123');
    await button(page, 'Sign In').click();
    await page.locator('main').waitFor().catch(async error => {
      throw new Error(`Demo workspace did not open offline: ${(await page.locator('body').innerText()).slice(0, 600)}`, { cause: error });
    });
  }, { exportDirectory, serviceWorkers: 'allow' });
});
