import assert from 'node:assert/strict';
import test from 'node:test';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

// The demo-browser helper's go() only knows the "Everyday work" nav group.
// Staff & Payroll (Clinic operations) and Clinic setup (Administration)
// need the complementary-scope, aria-expanded-aware navigation used in
// theme.browser.test.mjs so the mobile drawer state cannot deadlock.
async function goTab(page, label) {
  const toggle = page.getByRole('button', { name: 'Toggle navigation', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await page.getByRole('complementary', { name: 'Main navigation' })
    .getByRole('button', { name: label, exact: true }).click();
}

async function assertNoDocumentOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(scrollWidth <= innerWidth + 1,
    `${label}: document overflows horizontally (${scrollWidth}px > ${innerWidth}px)`);
}

// Visible buttons/inputs/selects/textareas under 44px in the open dialog,
// or in <main> otherwise. Mirrors the sweep audit (sr-only zero-height
// nodes and non-primary input types excluded).
async function smallTouchTargets(page) {
  return page.evaluate(() => {
    const scope = document.querySelector('dialog[open]') || document.querySelector('main');
    return [...scope.querySelectorAll('button, input, select, textarea')]
      .filter(el => !['hidden', 'checkbox', 'radio', 'file'].includes(el.type) && el.getClientRects().length)
      .map(el => ({
        label: (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.type || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 60),
        height: el.getBoundingClientRect().height,
      }))
      .filter(({ height }) => height > 0 && height < 43.5);
  });
}

async function assertTouchTargets(page, label) {
  assert.deepEqual(await smallTouchTargets(page), [], `${label}: controls under 44px tall`);
}

async function runMobileOverflowSweep(page, { touchTargets }) {
  const screens = [
    ['Overview', () => page.getByRole('heading', { name: 'Things to review' }).waitFor()],
    ['Patients', () => page.getByRole('heading', { name: 'Patients', exact: true }).waitFor()],
  ];
  for (const [label, wait] of screens) {
    await goTab(page, label);
    await wait();
    await assertNoDocumentOverflow(page, label);
    if (touchTargets) await assertTouchTargets(page, label);
  }
  await page.getByRole('button', { name: 'Dobby', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Patient Clinical Dossier' });
  await dialog.waitFor();
  const dossierText = await dialog.innerText();
  assert.match(dossierText, /History/i, 'dossier should show History');
  assert.match(dossierText, /Billing/i, 'dossier should show Billing');
  await assertNoDocumentOverflow(page, 'Patient Clinical Dossier');
  if (touchTargets) {
    await assertTouchTargets(page, 'Patient Clinical Dossier');
    const telHeight = await page.locator('#patient-dossier a[href^="tel:"]').first()
      .evaluate(node => node.getBoundingClientRect().height);
    assert.ok(telHeight >= 43.5, `dossier phone link should be at least 44px tall (got ${telHeight})`);
    const closeHeight = await page.getByRole('button', { name: 'Close dossier', exact: true })
      .evaluate(node => node.getBoundingClientRect().height);
    assert.ok(closeHeight >= 43.5, `Close dossier should be at least 44px tall (got ${closeHeight})`);
  }
  await page.getByRole('button', { name: 'Close dossier', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' }).catch(() => {});
  for (const [label, wait] of [
    ['End-of-day report', () => page.getByRole('region', { name: 'Recorded collections' }).waitFor()],
    ['Inventory', () => page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor()],
    ['Staff & Payroll', () => page.getByRole('heading', { name: 'Staff & Payroll', exact: true }).waitFor()],
    ['Clinic setup', () => page.getByRole('heading', { name: 'Clinic setup', exact: true }).waitFor()],
  ]) {
    await goTab(page, label);
    await wait();
    await assertNoDocumentOverflow(page, label);
    if (touchTargets) await assertTouchTargets(page, label);
  }
}

test('the Daybook rolls over at Manila midnight and the phone finder focuses clinic search', () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await page.clock.install({ time: new Date('2026-12-02T15:59:59Z') });
    await go('Overview');
    const journalDate = page.locator('.daybook-hero .vc-kicker');
    assert.match(await journalDate.innerText(), /Dec 2, 2026/i);
    await page.clock.fastForward(2000);
    assert.match(await journalDate.innerText(), /Dec 3, 2026/i);
    await button(page, 'Patient directory').click();
    const chart = button(page, 'Dobby');
    assert.match(await chart.getAttribute('aria-describedby'), /PAT-00101/);
    await chart.click();
    await page.getByRole('dialog', { name: 'Patient Clinical Dossier' }).waitFor();
    await button(page, 'Close dossier').click();
    await go('End-of-day report');
    await page.getByRole('region', { name: 'Recorded collections' }).waitFor();
    await page.evaluate(() => {
      window.__eodPrintCalls = 0;
      window.print = () => { window.__eodPrintCalls += 1; };
    });
    await button(page, 'Print report').click();
    assert.equal(await page.evaluate(() => window.__eodPrintCalls), 1);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('#workspace-navigation').evaluate(node => getComputedStyle(node).display), 'none');
    assert.equal(await page.locator('[data-eod-controls]').first().evaluate(node => getComputedStyle(node).display), 'none');
    await page.emulateMedia({ media: 'screen' });
  }));

test('desktop 1280x800: Stock watch and Things to review sit side-by-side at equal width above the fold without Visit register or Consultation history', () =>
  withStaticDemoBrowser(async ({ page, go }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    try {
      await go('Overview');
      const stockSection = page.locator('section[aria-label="Stock watch"]');
      const reviewSection = page.locator('section[aria-label="Things to review"]');
      const stockWatch = page.getByRole('heading', { name: 'Stock watch', exact: true });
      const thingsToReview = page.getByRole('heading', { name: 'Things to review', exact: true });
      await stockWatch.waitFor();
      await thingsToReview.waitFor();
      const [stockBox, reviewBox, stockSectionBox, reviewSectionBox] = await Promise.all([
        stockWatch.boundingBox(),
        thingsToReview.boundingBox(),
        stockSection.boundingBox(),
        reviewSection.boundingBox(),
      ]);
      assert.ok(stockBox && stockBox.y + stockBox.height < 800,
        `Stock watch heading should be above the 800px fold (got y=${stockBox?.y})`);
      assert.ok(reviewBox && reviewBox.y + reviewBox.height < 800,
        `Things to review heading should be above the 800px fold (got y=${reviewBox?.y})`);
      assert.ok(stockSectionBox && reviewSectionBox && Math.abs(stockSectionBox.y - reviewSectionBox.y) <= 2,
        `Stock watch and Things to review should align on the same row (got y=${stockSectionBox?.y} vs ${reviewSectionBox?.y})`);
      assert.ok(stockSectionBox && reviewSectionBox && Math.abs(stockSectionBox.width - reviewSectionBox.width) <= 2,
        `Stock watch and Things to review should have equal width (got ${stockSectionBox?.width}px vs ${reviewSectionBox?.width}px)`);
      assert.equal(await page.getByRole('heading', { name: 'Visit register', exact: true }).count(), 0);
      assert.equal(await page.getByText('Consultation history', { exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Find a patient', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Record a visit', exact: true }).count(), 0);
      assert.equal(await page.getByText('Need to enter several visits?', { exact: true }).count(), 0);
      const header = page.getByRole('banner');
      assert.equal(await header.getByRole('button', { name: 'Find patient', exact: true }).count(), 0);
      assert.equal(await header.getByRole('button', { name: 'Record visit', exact: true }).count(), 0);
      assert.equal(await header.getByRole('combobox', { name: 'Appearance' }).count(), 0);
      const sidebar = page.getByRole('complementary', { name: 'Main navigation' });
      assert.equal(await sidebar.getByText('Demo', { exact: true }).count(), 1);
    } finally {
      await page.setViewportSize({ width: 390, height: 844 });
    }
  }));

test('mobile 390px: no document overflow and every primary control is at least 44px tall', () =>
  withStaticDemoBrowser(async ({ page }) => {
    await runMobileOverflowSweep(page, { touchTargets: true });
  }));

test('mobile 320px: no document overflow and every primary control is at least 44px tall', () =>
  withStaticDemoBrowser(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await runMobileOverflowSweep(page, { touchTargets: true });
  }));
