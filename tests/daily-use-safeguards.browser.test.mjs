import test from 'node:test';
import assert from 'node:assert/strict';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const view = (page, name) => page.getByRole('region', { name, exact: true });
const openView = (page, name) => page.getByRole('navigation', { name: 'Patient dossier views' })
  .getByRole('button', { name, exact: true }).click();

const openDobby = async ({ page, go }) => {
  await go('Patients');
  const row = page.getByRole('row').filter({ hasText: 'Dobby' });
  await row.click();
  await page.getByRole('heading', { name: 'Patient Clinical Dossier' }).waitFor();
  return row;
};

const nextDialog = (page, action, pattern, accept) => {
  let message = '';
  page.once('dialog', async dialog => {
    message = dialog.message();
    await (accept ? dialog.accept() : dialog.dismiss());
  });
  return action().then(() => {
    assert.match(message, pattern);
  });
};

test('saving removal of a previously saved lab panel asks for confirmation', { timeout: 40000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    const row = await openDobby(app);
    await openView(page, 'Profile');
    await button(page, 'Edit Dossier Details').click();
    await button(page, 'Remove lab 1').click();

    await nextDialog(page, () => button(page, 'Save Changes to Dossier').click(), /saved lab panel/i, false);
    await button(page, 'Save Changes to Dossier').waitFor();
    await openView(page, 'History');
    await view(page, 'History').getByText('Complete Blood Count (CBC)', { exact: true }).waitFor();

    await openView(page, 'Profile');
    await nextDialog(page, () => button(page, 'Save Changes to Dossier').click(), /saved lab panel/i, true);
    await button(page, 'Edit Dossier Details').waitFor();
    await openView(page, 'History');
    assert.equal(await view(page, 'History').getByText('Complete Blood Count (CBC)', { exact: true }).count(), 0);

    await button(page, 'Close dossier').click();
    await row.click();
    await openView(page, 'History');
    assert.equal(await view(page, 'History').getByText('Complete Blood Count (CBC)', { exact: true }).count(), 0);
  }));

test('canceling a visit and closing edited dossier details protect unsaved drafts', { timeout: 40000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    const notes = page.getByLabel('Clinical notes');
    await notes.fill('Fictional unsaved visit cancellation.');
    await nextDialog(page, () => button(page, 'Cancel').click(), /discard.*visit/i, false);
    assert.equal(await notes.inputValue(), 'Fictional unsaved visit cancellation.');
    await nextDialog(page, () => button(page, 'Cancel').click(), /discard.*visit/i, true);
    await button(page, 'Record visit for this patient').waitFor();
    await button(page, 'Record visit for this patient').click();
    assert.equal(await page.getByLabel('Clinical notes').inputValue(), '');
    await button(page, 'Cancel').click();

    await openView(page, 'Profile');
    await button(page, 'Edit Dossier Details').click();
    const email = page.locator('#dossier-edit-email');
    await email.fill('unsaved-dossier@example.com');
    await nextDialog(page, () => button(page, 'Close dossier').click(), /dossier profile|profile changes/i, false);
    assert.equal(await email.inputValue(), 'unsaved-dossier@example.com');
    await nextDialog(page, () => button(page, 'Close dossier').click(), /dossier profile|profile changes/i, true);
    await page.getByRole('dialog', { name: 'Patient Clinical Dossier' }).waitFor({ state: 'hidden' });
  }));

test('admission and new inventory drafts warn on back and module navigation', { timeout: 50000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await button(page, 'Add patient').click();
    const name = page.getByPlaceholder('e.g. Buster');
    await name.fill('Fictional Unfinished Admission');
    await page.waitForFunction(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    await nextDialog(page, () => go('Inventory'), /admission/i, false);
    await page.getByRole('heading', { name: 'Add Patient', exact: true }).waitFor();
    assert.equal(await name.inputValue(), 'Fictional Unfinished Admission');
    await nextDialog(page, () => button(page, 'Back to patient directory').click(), /admission/i, false);
    assert.equal(await name.inputValue(), 'Fictional Unfinished Admission');
    await nextDialog(page, () => button(page, 'Back to patient directory').click(), /admission/i, true);
    await button(page, 'Add patient').waitFor();

    await go('Inventory');
    await button(page, 'Add item or service').click();
    const itemName = page.getByRole('textbox', { name: /Name \/ Procedure Description/ });
    await itemName.fill('Fictional Unfinished Item');
    await nextDialog(page, () => button(page, 'Back to catalog').click(), /inventory item/i, false);
    assert.equal(await itemName.inputValue(), 'Fictional Unfinished Item');
    await nextDialog(page, () => go('Patients'), /inventory item/i, false);
    await page.getByRole('heading', { name: 'New Item / Service', exact: true }).waitFor();
    assert.equal(await itemName.inputValue(), 'Fictional Unfinished Item');
    await nextDialog(page, () => go('Patients'), /inventory item/i, true);
    await page.getByRole('heading', { name: 'Patients', exact: true }).waitFor();
  }));

test('inventory editing rejects blank, fractional and ambiguous numbers while keeping zero and decimals', { timeout: 50000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Inventory');
    await button(page, 'Vetmedin Vet').click();
    const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
    await button(drawer, 'Edit Item Details').click();
    const stock = drawer.getByRole('spinbutton', { name: 'Current Stock Level (units)' });
    const buying = drawer.getByRole('spinbutton', { name: 'Buying Price (PHP)' });
    const selling = drawer.getByRole('spinbutton', { name: 'Selling Price (PHP)' });

    await stock.fill('');
    await button(drawer, 'Save Changes').click();
    await drawer.getByRole('alert').filter({ hasText: /Enter current stock/i }).waitFor();
    assert.equal(await stock.inputValue(), '');

    for (const [value, message] of [['1.5', /whole number/i], ['1e3', /whole number/i]]) {
      await stock.fill(value);
      await button(drawer, 'Save Changes').click();
      await drawer.getByRole('alert').filter({ hasText: message }).waitFor();
      assert.equal(await stock.inputValue(), value);
    }

    await stock.fill('0');
    await buying.fill('12.50');
    await selling.fill('15.75');
    await button(drawer, 'Save Changes').click();
    await button(drawer, 'Edit Item Details').waitFor();
    await drawer.getByText('0 units', { exact: true }).first().waitFor();
    await drawer.getByText('PHP 12.50', { exact: true }).waitFor();
    await drawer.getByText('PHP 15.75', { exact: true }).waitFor();

    await button(drawer, 'Edit Item Details').click();
    await selling.fill('');
    await button(drawer, 'Save Changes').click();
    await drawer.getByRole('alert').filter({ hasText: /Enter selling price/i }).waitFor();
    assert.equal(await selling.inputValue(), '');
    await selling.fill('15.75');
    await button(drawer, 'Save Changes').click();
    await button(drawer, 'Edit Item Details').waitFor();
    await button(drawer, 'Close inventory item').click();

    await button(page, 'Add item or service').click();
    const form = page.getByRole('form', { name: 'New inventory item' });
    await form.getByRole('textbox', { name: /Name \/ Procedure Description/ }).fill('Fictional Validated Item');
    const createBuy = form.getByRole('spinbutton', { name: /Buying Price \(PHP\)/i });
    const createSell = form.getByRole('spinbutton', { name: /Selling Price \(PHP\)/i });
    const createStock = form.getByRole('spinbutton', { name: /Initial Stock \(units\)/i });
    await createBuy.fill('5.25');
    await createSell.fill('12.50');
    await createStock.fill('1.5');
    await button(form, 'Add to Catalog').click();
    await form.getByRole('alert').filter({ hasText: /whole number/i }).waitFor();
    assert.equal(await createStock.inputValue(), '1.5');

    await createStock.fill('1e3');
    await button(form, 'Add to Catalog').click();
    await form.getByRole('alert').filter({ hasText: /whole number/i }).waitFor();

    await createStock.fill('2');
    await createSell.fill('');
    await button(form, 'Add to Catalog').click();
    await form.getByRole('alert').filter({ hasText: /Enter selling price/i }).waitFor();
    await createSell.fill('12.50');
    await createBuy.fill('');
    await button(form, 'Add to Catalog').click();
    await form.getByRole('alert').filter({ hasText: /Enter buying price/i }).waitFor();

    await createBuy.fill('5.25');
    await button(form, 'Add to Catalog').click();
    await page.waitForFunction(() => document.querySelector('#inventory-create-name')?.value === '');
    await button(page, 'Back to catalog').click();
    const created = button(page, 'Fictional Validated Item');
    await created.waitFor();
    const row = created.locator('xpath=ancestor::tr');
    const rowText = await row.textContent();
    assert.match(rowText, /PHP 5\.25/);
    assert.match(rowText, /PHP 12\.50/);
  }));
