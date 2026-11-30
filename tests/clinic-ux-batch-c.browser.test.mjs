import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const evidence = process.env.BATCH_C_SCREENSHOTS;
const baseline = process.env.BATCH_C_BASELINE === '1';
const capture = (page, name) => evidence && page.screenshot({
  path: join(evidence, `${name}-${baseline ? 'before' : 'after'}.png`),
  animations: 'disabled',
});
const inViewport = locator => locator.evaluate(node => {
  const { top, bottom, left, right } = node.getBoundingClientRect();
  return top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth;
});
const journey = (name, run) => test(name, { timeout: 35000 }, () => withStaticDemoBrowser(run));

async function openSetup(page, button) {
  await button(page, 'Toggle navigation').click();
  await button(page.getByRole('navigation', { name: 'Administration' }), 'Clinic setup').click();
}

journey('the mobile report starts with the date and collections even with the fictional clerk enabled', async ({ page, button, go }) => {
  await openSetup(page, button);
  await page.getByRole('switch', { name: 'Enable AI features' }).check();
  await go('Overview');
  await button(page, baseline ? 'End-of-Day Close' : 'End-of-day report').click();
  const date = page.getByLabel('Business day (Asia/Manila)');
  const collections = page.getByRole('region', { name: 'Recorded collections' });
  await collections.getByText('Cash', { exact: true }).waitFor();
  await capture(page, 'daily-report');
  assert.equal(await inViewport(date), true);
  assert.equal(await inViewport(collections.getByRole('heading')), true);
  assert.equal(await date.inputValue(), '2026-11-20');
  const clerk = page.getByRole('region', { name: 'AI Clerk preview' });
  assert.equal(await clerk.isVisible(), false);
  const before = await collections.locator('dl').innerText();
  await button(page, 'Refresh report').click();
  await collections.getByText('Cash', { exact: true }).waitFor();
  assert.equal(await collections.locator('dl').innerText(), before);
  await collections.getByText(/Last read:.*Manila/).waitFor();
  await page.getByText('Fictional AI Clerk preview', { exact: true }).click();
  await clerk.waitFor();
});

journey('CSV selection can be cancelled without adding inventory items', async ({ page, button, go }) => {
  await openSetup(page, button);
  const file = {
    name: 'fictional-preview.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Item Code,Item Name,Category,Stock\n,Preview Gauze,Supplies,12\nTEST-BANDAGE,Preview Bandage,Supplies,2\nTEST-BANDAGE,Repeated Code,Supplies,3\nNO-NAME,,Supplies,1'),
  };
  const upload = page.locator('#inventoryCsvUpload');
  if (baseline) {
    await page.getByRole('heading', { name: 'Legacy Data Migration' })
      .evaluate(heading => heading.scrollIntoView({ block: 'center' }));
    await capture(page, 'csv');
  }
  await upload.setInputFiles(file);
  if (baseline) {
    await page.getByRole('status', { name: 'Inventory CSV import result' }).getByText(/Imported 2/).waitFor();
    await go('Inventory');
    assert.equal(await button(page, 'Preview Gauze').count(), 0);
  }
  const review = page.getByRole('region', { name: 'Review inventory CSV' });
  await review.getByText('fictional-preview.csv', { exact: true }).waitFor();
  await review.scrollIntoViewIfNeeded();
  await capture(page, 'csv');
  await review.getByText(/2 new.*1 duplicate.*1 skipped/i).waitFor();
  await review.getByText(/file and loaded catalog/i).waitFor();
  await button(review, 'Cancel').click();
  await go('Inventory');
  assert.equal(await button(page, 'Preview Gauze').count(), 0);

  await openSetup(page, button);
  await upload.setInputFiles(file);
  await review.getByText('See new items', { exact: true }).click();
  const previewLine = await review.getByRole('listitem').filter({ hasText: 'Preview Gauze' }).innerText();
  const generatedCode = previewLine.match(/\((ITM-CSV-[0-9a-f-]+)\)/i)?.[1];
  assert.ok(generatedCode);
  await button(review, 'Import 2 items').dblclick();
  await page.getByRole('status', { name: 'Inventory CSV import result' }).getByText(/Imported 2/).waitFor();
  await go('Inventory');
  await button(page, 'Preview Gauze').waitFor();
  assert.equal(await button(page, 'Preview Gauze').count(), 1);
  assert.equal(await button(page, 'Repeated Code').count(), 0);
  await button(page, 'Preview Gauze').click();
  await page.getByRole('dialog', { name: 'Inventory item details' }).getByText(`Item Code: ${generatedCode} | Supplies`, { exact: true }).waitFor();
});

journey('CSV preview names a rejected row before confirmation and identifies the safe prefix', async ({ page, button }) => {
  await openSetup(page, button);
  await page.locator('#inventoryCsvUpload').setInputFiles({
    name: 'fictional-validation.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`Item Code,Item Name,Category,Stock\nVALID,Fictional Gauze,Supplies,1\nTOO-LONG,${'X'.repeat(201)},Supplies,2\nLATER,Another Supply,Supplies,3`),
  });
  const review = page.getByRole('region', { name: 'Review inventory CSV' });
  await review.getByText(/CSV row 3.*import stops/i).waitFor();
  await button(review, 'Import 1 item').click();
  await page.getByRole('status', { name: 'Inventory CSV import result' })
    .getByText(/Confirmed saved: 1.*Rejected before save: row 3.*Not attempted: 1/).waitFor();
});

journey('the mobile roster keeps each employee and edit action reachable without sideways scrolling', async ({ page, button }) => {
  await button(page, 'Toggle navigation').click();
  await button(page.getByRole('navigation', { name: 'Clinic operations' }), 'Staff & Payroll').click();
  const edit = page.getByRole('button', { name: baseline ? 'Edit' : 'Edit Dr. Ana Reyes', exact: true });
  const firstEdit = baseline ? edit.first() : edit;
  await firstEdit.waitFor();
  await capture(page, 'roster');
  assert.equal(await inViewport(firstEdit), true);
  await firstEdit.click();
  assert.equal(await page.getByLabel('Full name', { exact: true }).inputValue(), 'Dr. Ana Reyes');
});
