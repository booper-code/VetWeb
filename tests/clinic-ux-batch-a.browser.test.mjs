import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const capture = (page, name) => {
  const directory = process.env.CLINIC_UX_SCREENSHOTS;
  if (directory) return page.screenshot({ path: join(directory, `${name}.png`), animations: 'disabled' });
};

for (const width of [320, 390, 1440]) {
  test(`workspace and inventory focus at ${width}px`, { timeout: 30000 }, () =>
    withStaticDemoBrowser(async ({ page, button, go }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole('main').waitFor();
      const nav = page.getByRole('navigation', { name: 'Everyday work' });
      const closedNavCount = await nav.count();
      const main = page.getByRole('main');
      if (width < 768) {
        await button(page, 'Toggle navigation').click();
        await nav.waitFor();
        for (let step = 0; step < 18; step++) {
          await page.keyboard.press('Tab');
          assert.equal(await page.evaluate(() => document.activeElement === document.body ||
            !!document.activeElement.closest('#workspace-navigation')), true);
        }
        await button(nav, 'Overview').click();
        assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1');
        await page.setViewportSize({ width: 1440, height: 844 });
        await nav.waitFor();
        await page.setViewportSize({ width, height: 844 });
        await nav.waitFor({ state: 'hidden' });
      }
      await main.evaluate(node => { node.scrollTop = 700; });
      await go('Inventory');
      const entry = await main.evaluate(node => [node.scrollTop, document.activeElement?.tagName]);
      const item = button(page, 'Vetmedin Vet');
      await item.focus();
      const catalogScroll = await main.evaluate(node => node.scrollTop);
      await page.keyboard.press('Enter');
      const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
      await drawer.waitFor();
      const modal = await drawer.evaluate(node => node.matches(':modal') && node.contains(document.activeElement));
      await capture(page, `drawer-${width}`);
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        assert.equal(await page.evaluate(() => !document.activeElement.closest('main') ||
          !!document.activeElement.closest('dialog')), true);
      }
      assert.equal(modal, true);
      await page.keyboard.press('Escape');
      assert.equal(await drawer.count(), 0);
      assert.equal(await item.evaluate(node => node === document.activeElement), true);
      assert.equal(await main.evaluate(node => node.scrollTop), catalogScroll);
      assert.equal(closedNavCount, width < 768 ? 0 : 1);
      assert.deepEqual(entry, [0, 'H2']);
    }));
}

test('catalog labels target distinct fields; canceling a destructive choice retains the draft', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Inventory');
    await button(page, 'Add item or service').click();
    const add = page.getByRole('form', { name: 'New inventory item' });
    await add.getByText(/Buying Price \(PHP\)/i).scrollIntoViewIfNeeded();
    await capture(page, 'catalog-fields');
    await button(page, 'Back to catalog').click();
    await button(page, 'Vetmedin Vet').click();
    const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
    await button(drawer, 'Edit Item Details').click();
    await drawer.getByRole('textbox').first().fill('Fictional unsaved item name');
    const editPrice = drawer.getByRole('spinbutton', { name: 'Buying Price (PHP)' });
    await editPrice.fill('-1');
    await button(drawer, 'Save Changes').click();
    assert.equal(await editPrice.evaluate(node => node === document.activeElement), true);
    assert.equal(await editPrice.getAttribute('aria-invalid'), 'true');
    assert.equal(await editPrice.inputValue(), '-1');
    await button(drawer, 'Delete Catalog Item').click();
    await capture(page, 'catalog-delete');
    assert.equal(await button(drawer, 'Save Changes').count(), 0);
    await button(drawer, 'Cancel').click();
    assert.equal(await drawer.getByRole('textbox').first().inputValue(), 'Fictional unsaved item name');
    await page.keyboard.press('Escape');
    await button(drawer, 'Keep editing').click();
    assert.equal(await drawer.getByRole('textbox').first().inputValue(), 'Fictional unsaved item name');
    await page.keyboard.press('Escape');
    await button(drawer, 'Discard changes').click();
    await button(drawer, 'Close inventory item').click();
    await button(page, 'Add item or service').click();
    const buy = add.getByRole('spinbutton', { name: /Buying Price \(PHP\)/i });
    const sell = add.getByRole('spinbutton', { name: /Selling Price \(PHP\)/i });
    await add.getByText(/Buying Price \(PHP\)/i).click();
    assert.equal(await buy.evaluate(node => node === document.activeElement), true);
    assert.notEqual(await buy.getAttribute('id'), await sell.getAttribute('id'));
    await add.getByRole('textbox', { name: /Name \/ Procedure Description/ }).fill('Fictional validation stock');
    await buy.fill('-1');
    await sell.fill('25');
    await button(add, 'Add to Catalog').click();
    assert.equal(await buy.evaluate(node => node === document.activeElement && node.validity.rangeUnderflow), true);
    assert.equal(await sell.inputValue(), '25');
  }));

test('overview identifies legacy balances as unverified', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    const dobby = page.locator('main').getByText(/^Dobby/).first();
    await dobby.scrollIntoViewIfNeeded();
    await capture(page, 'overview-balances');
    await page.getByText(/Unverified legacy amount: PHP 1,500\.00/).first().waitFor();
    await page.getByText('Unverified legacy amount: PHP 4,500.00', { exact: true }).waitFor();
    await button(page, 'End-of-day report').click();
    await page.getByRole('region', { name: 'Current outstanding balances' })
      .getByText('PHP 6,000.00', { exact: true }).waitFor();
    await go('Patients');
    const downloading = page.waitForEvent('download');
    await button(page, 'Export PDF').click();
    const download = await downloading;
    const pdf = (await readFile(await download.path())).toString('latin1');
    assert.match(pdf, /Current ledger debt: PHP 0\.00/);
    assert.match(pdf, /Unverified legacy amount: PHP 6,000\.00/);
    assert.doesNotMatch(pdf, /Outstanding balance/);
    if (process.env.CLINIC_UX_PDFS) {
      await download.saveAs(join(process.env.CLINIC_UX_PDFS, 'patient-list.pdf'));
      await button(page, 'Dobby').click();
      await button(page, 'Profile').click();
      await page.pdf({ path: join(process.env.CLINIC_UX_PDFS, 'dossier-print.pdf'), format: 'A4' });
    }
  }));

test('discharge moves a patient out of the active directory and retains the dossier', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await button(page, 'Dobby').click();
    await button(page, 'Profile').click();
    await button(page, 'Edit Dossier Details').click();
    const status = page.getByLabel('Admit Status', { exact: true });
    assert.notEqual(await status.inputValue(), 'Discharged');
    assert.equal(await page.getByRole('button', { name: /delete.*patient/i }).count(), 0);
    await page.getByText(/remove.*active.*retain.*history/i).waitFor();
    await status.selectOption('Discharged');
    await button(page, 'Save Changes to Dossier').click();
    await button(page, 'Edit Dossier Details').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await button(page, 'Dobby').count(), 0);
    await page.getByRole('button', { name: /^Discharged \(/ }).click();
    await button(page, 'Dobby').click();
    await button(page, 'History').click();
    const history = page.getByRole('region', { name: 'History', exact: true });
    await history.getByText(/Patient showing leg discomfort/).waitFor();
    await button(page, 'Profile').click();
    await button(page, 'Edit Dossier Details').click();
    assert.equal(await status.inputValue(), 'Discharged');
  }));

test('a rejected profile edit retains its input and focuses the field with the error', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await button(page, 'Dobby').click();
    await button(page, 'Profile').click();
    await button(page, 'Edit Dossier Details').click();
    const email = page.getByLabel('Email Address', { exact: true });
    await email.fill('invalid-email');
    await button(page, 'Save Changes to Dossier').click();
    await page.getByRole('alert').filter({ hasText: 'Enter a valid owner email address.' }).waitFor();
    assert.equal(await email.evaluate(node => node === document.activeElement), true);
    assert.equal(await email.getAttribute('aria-invalid'), 'true');
    assert.equal(await email.inputValue(), 'invalid-email');
  }));
