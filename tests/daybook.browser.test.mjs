import assert from 'node:assert/strict';
import test from 'node:test';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

test('the Daybook rolls over at Manila midnight and the phone finder focuses clinic search', () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await page.clock.install({ time: new Date('2026-12-02T15:59:59Z') });
    await go('Overview');
    const journalDate = page.locator('.daybook-hero .vc-kicker');
    assert.match(await journalDate.innerText(), /Dec 2, 2026/i);
    await page.clock.fastForward(2000);
    assert.match(await journalDate.innerText(), /Dec 3, 2026/i);
    await button(page, 'Find patient').click();
    const search = page.getByRole('searchbox', { name: 'Patient name, owner name, or patient ID' });
    assert.equal(await search.evaluate(node => document.activeElement === node), true);
    const chart = button(page, 'Dobby');
    assert.match(await chart.getAttribute('aria-describedby'), /PAT-00101/);
    await chart.click();
    await page.getByRole('dialog', { name: 'Patient Clinical Dossier' }).waitFor();
    await button(page, 'Close dossier').click();
    await go('End-of-day report');
    await page.getByRole('region', { name: 'Recorded collections' }).waitFor();
  }));
