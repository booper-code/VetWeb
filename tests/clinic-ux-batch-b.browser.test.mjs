import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const directory = process.env.BATCH_B_SCREENSHOTS;
const baseline = process.env.BATCH_B_BASELINE === '1';
const capture = (page, name) => directory && page.screenshot({
  path: join(directory, `${name}-${baseline ? 'before' : 'after'}.png`),
  animations: 'disabled',
});
const focused = locator => locator.evaluate(node => node === document.activeElement);
const inViewport = locator => locator.evaluate(node => {
  const { top, bottom, left, right } = node.getBoundingClientRect();
  return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
});
const journey = (name, run, options) => test(name, { timeout: 35000 }, () => withStaticDemoBrowser(run, options));

async function downloadPdf(page, exportButton) {
  const pending = page.waitForEvent('download');
  await exportButton.click();
  const download = await pending;
  const pdf = await readFile(await download.path(), 'latin1');
  assert.match(pdf, /^%PDF-/);
  // jsPDF generates a new file identifier for each download.
  return pdf.replace(/\/ID\s*\[[^\]]+\]/, '');
}

journey('booking shortcut opens and focuses the unsaved form in one activation', async ({ page, button, go }) => {
  await page.getByRole('button', { name: /^Book an appointment/ }).click();
  if (baseline) await button(page, 'New appointment').click();
  const form = page.getByRole('form', { name: 'Appointment details' });
  await capture(page, 'booking');
  const patient = form.getByRole('combobox').first();
  assert.equal(await focused(patient), true);
  assert.equal(await inViewport(form.getByLabel('Scheduled date & time')), true);
  await form.getByText(/booking only/i).waitFor();
  await button(form, 'Discard form').click();
  assert.equal(await form.count(), 0);
  await go('Overview');
  await button(page, 'All appointments').click();
  assert.equal(await form.count(), 0);
});

journey('stock shortcuts target the exact item or the alert controls', async ({ page, button, go }) => {
  const alert = page.locator('.vc-clean-row').filter({ has: button(page, 'View stock') }).first();
  const name = await alert.locator('strong').innerText();
  await button(alert, 'View stock').click();
  if (baseline) await button(page, name).click();
  const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
  await drawer.getByText(name, { exact: true }).waitFor();
  await capture(page, 'stock-target');
  await page.keyboard.press('Escape');
  await go('Overview');
  await button(page, 'Stock alerts').click();
  const alerts = page.getByRole('region', { name: 'Stock alerts' });
  assert.equal(await focused(button(alerts, 'Check stock alerts')), true);
});

journey('loaded filter is named, clearable and does not leak to another module', async ({ page, button, go }) => {
  assert.equal(await page.getByRole('searchbox').count(), 0);
  await go('Inventory');
  const filter = page.getByRole('searchbox', { name: 'Filter loaded items' });
  await filter.fill('no-such-fictional-product');
  assert.equal(await button(page, 'Vetmedin Vet').count(), 0);
  await button(page, 'Clear filter').click();
  await button(page, 'Vetmedin Vet').waitFor();
  await filter.fill('Vetmedin');
  await go('Patients');
  assert.equal(await page.getByRole('searchbox', { name: 'Filter loaded records' }).inputValue(), '');
  await button(page, 'Dobby').waitFor();
});

journey('patient directory is visible before intake; a draft survives list and dossier use', async ({ page, button, go }) => {
  await go('Inventory');
  const stockBefore = await downloadPdf(page, button(page, 'Export PDF'));
  await go('Patients');
  await capture(page, 'patients');
  assert.equal(await page.getByLabel('Patient Name *').isVisible(), false);
  const add = button(page, 'Add patient');
  assert.equal(await inViewport(add), true);
  assert.equal(await inViewport(button(page, 'Dobby')), true);
  const loadedFilter = page.getByRole('searchbox', { name: 'Filter loaded records' });
  await loadedFilter.fill('Dobby');
  await add.click();
  const name = page.getByLabel('Patient Name *');
  assert.equal(await focused(name), true);
  await name.fill('Dobby');
  await page.getByLabel('Breed *').fill(' ');
  await page.getByLabel('Weight (kg) *').fill('201');
  await page.getByLabel('Guardian name *').fill('Fictional Guardian');
  await page.getByLabel('Phone number *').fill('09123456789');
  await button(page, 'Admit Patient to Directory').click();
  assert.equal(await focused(page.getByLabel('Breed *')), true);
  assert.equal(await page.getByLabel('Weight (kg) *').inputValue(), '201');
  await button(page, 'Back to patient directory').click();
  assert.equal(await loadedFilter.inputValue(), 'Dobby');
  await button(page, 'Dobby').click();
  await button(page, 'Close dossier').click();
  await loadedFilter.fill('Max');
  await add.click();
  assert.equal(await name.inputValue(), 'Dobby');
  await page.getByLabel('Breed *').fill('Aspin');
  await page.getByLabel('Weight (kg) *').fill('8');
  await button(page, 'Admit Patient to Directory').click();
  await page.getByRole('status').filter({ hasText: /Dobby.*Fictional Guardian/ }).waitFor();
  assert.equal(await loadedFilter.inputValue(), 'Max');
  assert.equal(await button(page, 'Dobby').count(), 0);
  await button(page, 'Open record').click();
  const dossier = page.getByRole('dialog');
  await dossier.getByText('Fictional Guardian', { exact: false }).first().waitFor();
  await button(dossier, 'Profile').click();
  await button(dossier, 'Edit Dossier Details').click();
  await dossier.getByLabel('Admit Status').selectOption('Discharged');
  await button(dossier, 'Save Changes to Dossier').click();
  await dossier.getByText('Discharged', { exact: true }).first().waitFor();
  await button(page, 'Close dossier').click();
  const patientsBefore = await downloadPdf(page, button(page, 'Export PDF'));
  await button(page, 'Record visit').click();
  const search = page.getByRole('searchbox', { name: 'Patient name, owner name, or patient ID' });
  assert.equal(await focused(search), true);
  await search.fill('Dobby');
  const clinicSearch = page.getByRole('form', { name: 'Search clinic patients' });
  await button(clinicSearch, 'Search').click();
  const matches = page.getByRole('list', { name: 'Matching patients' }).getByRole('listitem');
  const selected = matches.filter({ hasText: 'Fictional Guardian' });
  await selected.waitFor();
  assert.equal(await matches.count(), 2);
  await selected.getByText(/Discharged/).waitFor();
  assert.doesNotMatch(await matches.filter({ hasNotText: 'Fictional Guardian' }).innerText(), /Discharged/);
  await capture(page, 'visit-picker');
  await selected.getByRole('button', { name: /Dobby/ }).click();
  await dossier.getByText('Fictional Guardian', { exact: false }).first().waitFor();
  assert.equal(await focused(dossier.locator('#dossier-visit-notes')), true);
  await capture(page, 'visit-editor');
  await dossier.getByLabel('Clinical notes').fill('Unsaved notes for the first patient');
  await button(dossier, 'Edit visit details').click();
  await dossier.getByLabel('Actual visit time').fill('2026-11-18T08:00');
  await button(dossier, 'Cancel').click();
  assert.equal(await dossier.count(), 0);
  await page.waitForFunction(() => document.activeElement?.closest('li')?.textContent.includes('Fictional Guardian'));
  assert.equal(await search.inputValue(), 'Dobby');
  assert.equal(await matches.count(), 2);
  await button(page, 'Choose patient Dobby (PAT-00101)').click();
  await dossier.getByRole('heading', { name: 'Dobby', exact: true }).waitFor();
  const recorder = dossier.getByLabel('Clinical notes');
  assert.equal(await recorder.inputValue(), '');
  assert.equal(await dossier.locator('[data-linked-visit]').count(), 0);
  await button(dossier, 'Edit visit details').click();
  assert.equal(await dossier.getByLabel('Actual visit time').inputValue(), '2026-11-19T09:00');
  await button(dossier, 'Cancel').click();
  await button(page, 'Cancel patient selection').click();
  await button(page, 'Open patient Dobby (PAT-00101)').click();
  assert.equal(await recorder.isVisible(), false);
  await button(dossier, 'Close dossier').click();
  assert.equal(await downloadPdf(page, button(page, 'Export PDF')), patientsBefore);
  await go('Inventory');
  assert.equal(await downloadPdf(page, button(page, 'Export PDF')), stockBefore);

  await go('Patients');
  await button(page, 'Record visit').click();
  await search.fill('Dobby');
  await button(clinicSearch, 'Search').click();
  await button(page, 'Choose patient Dobby (PAT-00101)').click();
  await recorder.fill('Fictional completed visit');
  await button(dossier, 'Save visit').click();
  await dossier.locator('article').filter({ hasText: 'Fictional completed visit' }).waitFor();
  await button(dossier, 'Close dossier').click();
  await button(page, 'Open patient Dobby (PAT-00101)').waitFor();
});

journey('intake hides the loaded patient filter and restores its value on return', async ({ page, button, go }) => {
  await go('Patients');
  const filter = page.getByRole('searchbox', { name: 'Filter loaded records' });
  await filter.fill('Max');
  await button(page, 'Add patient').click();
  assert.equal(await filter.isVisible(), false);
  await button(page, 'Back to patient directory').click();
  assert.equal(await filter.inputValue(), 'Max');
  await button(page, 'Max').waitFor();
});

journey('an empty filtered patient tab leads to matches in the other loaded tab before clinic search', async ({ page, button, go }) => {
  await go('Patients');
  await button(page, 'Discharged (0)').click();
  const filter = page.getByRole('searchbox', { name: 'Filter loaded records' });
  await filter.fill('Max');
  await page.getByText(/No matching loaded discharged patients/i).waitFor();
  await button(page, 'Show active matches').click();
  await button(page, 'Max').waitFor();
  assert.equal(await filter.inputValue(), 'Max');
  const clinicSearch = page.getByRole('searchbox', { name: 'Patient name, owner name, or patient ID' });
  await filter.fill('no fictional match');
  await page.getByText(/No matching loaded active patients/i).waitFor();
  await button(page, 'Go to clinic search').click();
  assert.equal(await focused(clinicSearch), true);
  assert.equal(await clinicSearch.inputValue(), '');
  assert.equal(await page.getByText(/patients checked/).count(), 0);
});

journey('an unfinished admission does not survive sign-out', async ({ page, button, go }) => {
  await go('Patients');
  await button(page, 'Add patient').click();
  const patientName = page.getByLabel('Patient Name *');
  await patientName.fill('Fictional Unfinished');
  await button(page, 'Toggle navigation').click();
  await button(page, 'Logout').click();
  await page.getByPlaceholder('you@example.com').fill('admin@binanvet.com');
  await page.getByPlaceholder('Enter your password').fill('admin123');
  await button(page, 'Sign In').click();
  await go('Patients');
  assert.equal(await patientName.isVisible(), false);
  await button(page, 'Add patient').click();
  assert.equal(await patientName.inputValue(), '');
});

journey('phone catalog exposes item details and stock without a sideways scroll', async ({ page, button, go }) => {
  await go('Inventory');
  await capture(page, 'inventory');
  assert.equal(await page.getByRole('form', { name: 'New inventory item' }).count(), 0);
  const item = button(page, 'Vetmedin Vet');
  assert.equal(await inViewport(item), true);
  await button(page, 'Service').click();
  const catalog = page.getByRole('table');
  assert.doesNotMatch(await catalog.innerText(), /\b999\b/);
  await button(page, 'All').click();
  await item.click();
  await page.getByRole('dialog').getByRole('group', { name: 'Expiry date', exact: true })
    .getByText('Not recorded', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await focused(item), true);
  const loadedFilter = page.getByRole('searchbox', { name: 'Filter loaded items' });
  await loadedFilter.fill('Vetmedin');
  await button(page, 'Add item or service').click();
  assert.equal(await focused(page.getByRole('textbox', { name: /Name \/ Procedure Description/ })), true);
  assert.equal(await loadedFilter.isVisible(), false);
  await button(page, 'Back to catalog').click();
  assert.equal(await loadedFilter.inputValue(), 'Vetmedin');
});

journey('the first named stock action is fully visible at 320px', async ({ page, button, go }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await go('Inventory');
  const item = button(page, 'Vetmedin Vet');
  assert.equal(await inViewport(item), true);
  assert.equal(await item.evaluate(node => node.getBoundingClientRect().bottom <= node.closest('main').getBoundingClientRect().bottom), true);
});

journey('removing a demo batch keeps starting stock and the exported real inventory', async ({ page, button, go }) => {
  await go('Inventory');
  const exportButton = button(page, 'Export PDF');
  const before = await downloadPdf(page, exportButton);
  assert.match(before, /Inventory cost value:/);
  const item = button(page, 'Vetmedin Vet');
  await item.click();
  const batches = page.getByRole('region', { name: 'Stock batches' });
  await batches.getByText('Preview total: 40 units').waitFor();
  const startingStock = batches.getByRole('listitem').filter({ hasText: 'Existing stock' });
  assert.equal(await startingStock.getByRole('button').count(), 0);
  await button(batches, 'Remove example delivery').click();
  await batches.getByText('Preview total: 25 units').waitFor();
  await startingStock.getByText('25 units').waitFor();
  await page.keyboard.press('Escape');
  await item.locator('xpath=ancestor::tr').getByText('25 units').waitFor();
  assert.equal(await downloadPdf(page, exportButton), before);
});

for (const [timezoneId, expectedLocalDate] of [
  ['America/Los_Angeles', '2026-11-19'], ['Asia/Manila', '2026-11-20'],
]) {
  journey(`booking defaults to the device date in ${timezoneId}; queue uses Manila`, async ({ page, button, go }) => {
    await page.getByRole('button', { name: /^Book an appointment/ }).click();
    const form = page.getByRole('form', { name: 'Appointment details' });
    assert.equal(await form.getByLabel('Scheduled date & time').inputValue(), `${expectedLocalDate}T09:00`);
    await form.getByText(new RegExp(timezoneId)).waitFor();
    await button(form, 'Discard form').click();
    await go('Overview');
    await button(page, 'Follow-up queue').click();
    await page.getByText(/Through 2026-11-20 Manila/).waitFor();
  }, { timezoneId });
}

journey('booking review, saved booking, copied reminder and edit cancel have distinct outcomes', async ({ page, button, go }) => {
  const exportButton = button(page, 'Export PDF');
  await go('Patients');
  const patientsBefore = await downloadPdf(page, exportButton);
  await go('Inventory');
  const stockBefore = await downloadPdf(page, exportButton);
  await go('Appointments');
  const create = button(page, 'New appointment');
  await create.focus();
  await page.keyboard.press('Enter');
  const form = page.getByRole('form', { name: 'Appointment details' });
  const patient = form.getByRole('combobox', { name: 'Patient' });
  assert.equal(await focused(patient), true);
  await patient.selectOption('PAT-00101');
  await form.getByLabel('Duration (minutes)').fill('45');
  await form.getByLabel('Scheduling notes').fill('Fictional scheduling note');
  const save = button(form, 'Review & save appointment');
  let review;
  page.once('dialog', async dialog => { review = dialog.message(); await dialog.dismiss(); });
  await save.click();
  assert.match(review, /as scheduled[\s\S]*Duration: 45 minutes[\s\S]*Fictional scheduling note[\s\S]*Booking only/);
  assert.equal(await page.getByRole('article').count(), 0);
  assert.equal(await form.isVisible(), true);
  page.once('dialog', dialog => dialog.accept());
  await save.click();
  await page.getByRole('status').getByText(/Appointment saved/).waitFor();
  const row = page.getByRole('article').filter({ hasText: 'Dobby · Checkup' });
  await row.waitFor();
  const edit = button(row, 'Edit appointment for Dobby');
  assert.equal(await focused(edit), true);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await button(row, 'Copy reminder').click();
  await page.getByRole('status').getByText(/Reminder copied.*send manually/).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Dobby/);
  await edit.click();
  assert.equal(await focused(form.getByLabel('Scheduled date & time')), true);
  await form.getByLabel('Duration (minutes)').fill('75');
  await button(form, 'Discard form').click();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Edit appointment for Dobby');
  assert.match(await row.innerText(), /45 min/);
  assert.doesNotMatch(await row.innerText(), /75 min/);
  await edit.click();
  await form.getByLabel('Duration (minutes)').fill('60');
  page.once('dialog', dialog => dialog.accept());
  await save.click();
  await row.getByText(/60 min/).waitFor();
  assert.equal(await focused(edit), true);
  await edit.click();
  await form.getByRole('combobox', { name: 'Appointment status' }).selectOption('cancelled');
  page.once('dialog', dialog => dialog.accept());
  await save.click();
  await row.waitFor({ state: 'hidden' });
  assert.equal(await focused(page.getByRole('heading', { name: 'Appointments & reminders' })), true);
  await page.getByRole('status').getByText(/Appointment saved/).waitFor();
  assert.equal(page.context().pages().length, 1, 'booking and copy do not open a send window');
  await go('Patients');
  assert.equal(await downloadPdf(page, exportButton), patientsBefore, 'booking does not change visits or balances');
  await go('Inventory');
  assert.equal(await downloadPdf(page, exportButton), stockBefore, 'booking does not change stock');
});
