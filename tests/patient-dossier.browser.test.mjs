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

test('Overview opens source records and History filters preserve the visit draft', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    const dossier = page.getByRole('dialog', { name: 'Patient Clinical Dossier' });
    const navigation = dossier.getByRole('navigation', { name: 'Patient dossier views' });
    await dossier.getByRole('link', { name: '0917-123-4567' }).waitFor();
    assert.equal(await button(navigation, 'Overview').getAttribute('aria-current'), 'page');
    await button(dossier, 'Open lab result').click();
    await dossier.getByRole('heading', { name: 'Complete Blood Count (CBC)', exact: true }).waitFor();
    await dossier.getByText('Logged: 06/22/2026', { exact: true }).waitFor();
    const filter = dossier.getByLabel('Filter history');
    assert.equal(await filter.inputValue(), 'all');
    await filter.selectOption('labs');
    assert.equal(await view(page, 'History').getByText(/Patient showing leg discomfort/).isVisible(), false);
    await button(dossier, 'Show all').click();
    await view(page, 'History').getByText(/Patient showing leg discomfort/).waitFor();
    assert.equal(await filter.inputValue(), 'all');

    await button(dossier, 'Record visit for this patient').click();
    await dossier.getByLabel('Clinical notes').fill('Draft kept while checking another view.');
    await button(navigation, 'Billing').click();
    await dossier.getByRole('region', { name: 'Patient billing' }).waitFor();
    await button(navigation, 'Profile').click();
    await dossier.getByText('kiel@example.com', { exact: true }).waitFor();
    await button(dossier, 'Record visit for this patient').click();
    assert.equal(await dossier.getByLabel('Clinical notes').inputValue(), 'Draft kept while checking another view.');
    await button(dossier, 'Save visit').click();
    await button(navigation, 'Overview').click();
    await button(dossier, 'Open visit').click();
    await dossier.locator('article').filter({ hasText: 'Draft kept while checking another view.' }).waitFor();

    await filter.selectOption('labs');
    await button(dossier, 'Close dossier').click();
    await page.getByRole('row').filter({ hasText: 'Max' }).click();
    assert.equal(await button(navigation, 'Overview').getAttribute('aria-current'), 'page');
    await button(navigation, 'History').click();
    assert.equal(await filter.inputValue(), 'all');
    await page.keyboard.press('Escape');
    await dossier.waitFor({ state: 'hidden' });
  }));

test('Overview opens the next scheduled booking even outside the loaded schedule range', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button, go } = app;
    await go('Appointments');
    for (const [date, type, status, notes] of [
      ['2026-12-30T09:00', 'Checkup', 'scheduled', 'A later booking'],
      ['2026-12-20T09:00', 'Vaccination', 'cancelled', 'A cancelled booking'],
      ['2026-12-24T09:00', 'Follow-up', 'scheduled', 'Bring prior records to the booking'],
    ]) {
      await button(page, 'New appointment').click();
      const form = page.getByRole('form', { name: 'Appointment details' });
      await form.getByRole('combobox', { name: 'Patient', exact: true }).selectOption('PAT-00101');
      await form.getByRole('combobox', { name: 'Type', exact: true }).selectOption(type);
      await form.getByRole('combobox', { name: 'Appointment status', exact: true }).selectOption(status);
      await form.getByLabel('Scheduled date & time').fill(date);
      await form.getByLabel('Scheduling notes').fill(notes);
      page.once('dialog', dialog => dialog.accept());
      await button(form, 'Review & save appointment').click();
      await form.waitFor({ state: 'hidden' });
    }
    await openDobby(app);
    const overview = view(page, 'Overview');
    await overview.getByText('Follow-up', { exact: true }).waitFor();
    assert.equal(await overview.locator('time').getAttribute('datetime'), '2026-12-24T17:00:00.000Z');
    await overview.getByText('Open appointment details', { exact: true }).click();
    await overview.getByText('Bring prior records to the booking').waitFor();
    assert.equal(await overview.getByText('A cancelled booking').count(), 0);
  }));

test('clinical notes save a notes-only visit without a catalog selection', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Clinical notes').fill('Fictional notes-only visit.');
    await page.getByText(/No charge.*No stock changes/).waitFor();
    await button(page, 'Save visit').click();
    const visit = page.locator('article').filter({ hasText: 'Fictional notes-only visit.' });
    await visit.getByRole('heading', { name: 'Consultation', exact: true }).waitFor();
    assert.equal(await visit.getByText(/×/).count(), 0);
  }));

test('saved treatment and service names lead the visit card while preserving its visit type', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    const row = await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    const item = page.getByLabel('Add item or service');
    await item.selectOption('SRV-00101');
    await button(page, 'More options for Professional Fee').click();
    await page.getByLabel('Note for Professional Fee').fill('Fictional service detail.');
    await item.selectOption('ITM-00142');
    await page.getByLabel('Quantity for Amoxicillin Clavulanate').fill('2');
    await page.getByLabel('Instructions for Amoxicillin Clavulanate').fill('Fictional dose');
    await page.getByLabel('Clinical notes').fill('Fictional visit with medicine and a service.');
    await button(page, 'Save visit').click();

    const visit = page.locator('article').filter({ hasText: 'Fictional visit with medicine and a service.' });
    const verifyVisit = async () => {
      await visit.getByRole('heading', { name: /Professional Fee/ }).waitFor();
      await visit.getByText(/Visit type: Consultation/).waitFor();
      await visit.getByText(/Professional Fee × 1/).waitFor();
      await visit.getByText(/Fictional service detail/).waitFor();
      await visit.getByText(/Amoxicillin Clavulanate × 2 · Fictional dose/).waitFor();
    };
    await verifyVisit();
    await button(page, 'Close dossier').click();
    await row.click();
    await openView(page, 'History');
    await verifyVisit();

    await button(page, 'Record visit for this patient').click();
    const remaining = await item.locator('option[value="ITM-00142"]').textContent();
    assert.match(remaining, /3 left/);
    await button(page, 'Edit visit details').click();
    await page.getByLabel('Visit type').selectOption('Follow-up');
    await page.getByLabel('Clinical notes').fill('Fictional notes-only follow-up.');
    await button(page, 'Save visit').click();
    await page.locator('article').filter({ hasText: 'Fictional notes-only follow-up.' })
      .getByRole('heading', { name: 'Follow-up', exact: true }).waitFor();
  }));

test('fractional quantities are rejected without rounding down', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Add item or service').selectOption('ITM-00142');
    const quantity = page.getByLabel('Quantity for Amoxicillin Clavulanate');
    await quantity.fill('1.5');
    await page.getByRole('alert').filter({ hasText: /whole positive quantity/ }).waitFor();
    assert.equal(await quantity.inputValue(), '1.5');
  }));

test('a missing visit time is rejected without losing the treatment draft', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Add item or service').selectOption('ITM-00142');
    await page.getByLabel('Quantity for Amoxicillin Clavulanate').fill('2');
    await button(page, 'Edit visit details').click();
    const time = page.getByLabel('Actual visit time');
    await time.fill('');
    await button(page, 'Save visit').click();
    await page.getByRole('alert').filter({ hasText: /valid visit date and time/ }).waitFor();
    await time.fill('2026-11-19T08:00');
    await button(page, 'Save visit').click();
    await page.locator('article').getByText(/Amoxicillin Clavulanate × 2/).waitFor();
  }));

test('the dossier editor preserves a billing balance and does not offer a direct ledger edit', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await openView(page, 'Profile');
    await button(page, 'Edit Dossier Details').click();
    const balance = 'Unverified opening balance: PHP 1,500.00';
    const ledger = page.getByText(balance, { exact: true }).locator('..');
    assert.equal(await ledger.locator('input').count(), 0);
    await ledger.waitFor();
    await button(page, 'Save Changes to Dossier').click();
    await button(page, 'Edit Dossier Details').waitFor();
    await page.getByText(balance, { exact: true }).waitFor();
  }));

test('double confirmation records one visit and dispenses stock only once', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Add item or service').selectOption('ITM-00142');
    await page.getByLabel('Clinical notes').fill('Fictional duplicate-submit check.');
    await button(page, 'Save visit').evaluate(save => { save.click(); save.click(); });
    const visits = page.locator('article').filter({ hasText: 'Fictional duplicate-submit check.' });
    await visits.first().waitFor();
    assert.equal(await visits.count(), 1);
    await button(page, 'Record visit for this patient').click();
    assert.match(await page.getByLabel('Add item or service').locator('option[value="ITM-00142"]').textContent(), /4 left/);
  }));

test('a pending visit charge does not block another visit and can be deliberately posted', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await button(page, 'Edit visit details').click();
    await page.getByLabel('Visit type').selectOption('Grooming');
    await page.getByLabel('Add item or service').selectOption('SRV-00101');
    await page.getByLabel('Clinical notes').fill('Fictional grooming visit.');
    await button(page, 'Save visit').click();
    const visit = page.locator('article').filter({ hasText: 'Fictional grooming visit.' });
    await visit.getByText(/Billing pending.*PHP 500\.00/).waitFor();

    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Clinical notes').fill('Fictional follow-up while billing waits.');
    await button(page, 'Save visit').click();
    await page.locator('article').getByText('Fictional follow-up while billing waits.').waitFor();

    const billing = page.getByRole('region', { name: 'Patient billing' });
    await openView(page, 'Billing');
    await button(billing, 'Verify opening balance').click();
    const opening = page.getByRole('dialog', { name: 'Verify opening balance' });
    await button(opening, 'Yes, it matches').click();
    await opening.getByLabel('Checked against').selectOption('Paper ledger');
    await opening.getByLabel('Balance as of (Asia/Manila)').fill('2026-11-20T01:00');
    await button(opening, 'Review update').click();
    await button(opening, 'Confirm PHP 1,500.00').click();
    await opening.waitFor({ state: 'hidden' });
    await billing.getByText('PHP 1,500.00', { exact: true }).waitFor();
    await openView(page, 'Overview');
    await view(page, 'Overview').getByRole('button', { name: /Professional Fee.*PHP 500.00 pending/ }).click();
    const pending = view(page, 'Billing').getByRole('group', { name: 'Professional Fee' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'group'
      && document.activeElement.querySelector('h5')?.textContent === 'Professional Fee');
    await button(pending, 'Review billing').click();
    await pending.getByText(/may already include this visit/).waitFor();
    await button(pending, 'Post PHP 500.00 charge').click();
    await billing.getByText('PHP 2,000.00', { exact: true }).waitFor();
    await billing.getByText('From clinical activity').waitFor();
    await openView(page, 'History');
    await visit.getByText(/Charge originally posted.*PHP 500\.00/).waitFor();
  }));

test('staff can defer a ready charge and close it without increasing the balance', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button, go } = app;
    await go('Patients');
    await page.getByRole('row').filter({ hasText: 'Max' }).click();
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Add item or service').selectOption('SRV-00101');
    await page.getByText(/Will post.*PHP 500\.00/).first().waitFor();
    await page.getByLabel('Review billing later').check();
    await page.getByLabel('Clinical notes').fill('Billing review can wait.');
    await button(page, 'Save visit').click();
    const visit = page.locator('article').filter({ hasText: 'Billing review can wait.' });
    await visit.getByText(/Billing pending.*PHP 500\.00/).waitFor();
    await button(visit, 'Review billing').click();
    const pending = view(page, 'Billing').getByRole('group', { name: 'Professional Fee' });
    await button(pending, 'Review billing').click();
    await button(pending, 'Close without charging').click();
    await pending.getByLabel('Reason for closing without a charge').fill('Already paid outside the workspace.');
    await openView(page, 'History');
    await openView(page, 'Billing');
    assert.equal(await pending.getByLabel('Reason for closing without a charge').inputValue(), 'Already paid outside the workspace.');
    await button(pending, 'Confirm no charge').click();
    const billing = page.getByRole('region', { name: 'Patient billing' });
    await billing.getByText('PHP 0.00', { exact: true }).waitFor();
    assert.equal(await billing.getByText('From clinical activity').count(), 0);
    await openView(page, 'History');
    await visit.getByText(/Closed without charging.*Already paid/).waitFor();
  }));

test('an authorized clinical correction shows Modified and keeps the original visit', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Clinical notes').fill('Fictional consultation notes.');
    await button(page, 'Save visit').click();
    const visit = page.locator('article').filter({ hasText: 'Fictional consultation notes.' });
    await button(visit, 'Correct visit').click();
    await visit.getByLabel('Corrected visit type').selectOption('Follow-up');
    await button(visit, 'Save correction').click();
    await visit.getByRole('alert').getByText(/Enter a reason/).waitFor();
    await visit.getByLabel('Reason for correction').fill('Selected the wrong visit type.');
    await view(page, 'History').getByLabel('Filter history').selectOption('labs');
    await button(view(page, 'History'), 'Show all').click();
    assert.equal(await visit.getByLabel('Reason for correction').inputValue(), 'Selected the wrong visit type.');
    await button(visit, 'Save correction').click();
    await visit.getByText('Modified', { exact: true }).waitFor();
    await visit.getByRole('heading', { name: 'Follow-up', exact: true }).waitFor();
    await visit.getByText('Selected the wrong visit type.').waitFor();
    assert.equal(await visit.count(), 1);
  }));

test('demo sign-out clears the ledger without leaving a posted label on a retained visit', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button, go } = app;
    await page.setViewportSize({ width: 1280, height: 900 });
    const openMax = async () => {
      await go('Patients');
      await page.getByRole('row').filter({ hasText: 'Max' }).click();
    };
    await openMax();
    await button(page, 'Record visit for this patient').click();
    await page.getByLabel('Add item or service').selectOption('ITM-00142');
    await page.getByLabel('Clinical notes').fill('Demo session billing example.');
    await button(page, 'Save visit').click();
    const visit = page.locator('article').filter({ hasText: 'Demo session billing example.' });
    await visit.getByText(/Charge originally posted.*PHP 15\.00/).waitFor();

    await button(page, 'Close dossier').click();
    await button(page, 'Logout').click();
    await page.getByPlaceholder('you@example.com').fill('admin@binanvet.com');
    await page.getByPlaceholder('Enter your password').fill('admin123');
    await button(page, 'Sign In').click();
    await openMax();
    await openView(page, 'History');
    await visit.getByText(/Billing pending.*PHP 15\.00/).waitFor();
    await openView(page, 'Billing');
    await page.getByRole('region', { name: 'Patient billing' }).getByText('PHP 0.00', { exact: true }).waitFor();
    await button(page, 'Record visit for this patient').click();
    assert.match(await page.getByLabel('Add item or service').locator('option[value="ITM-00142"]').textContent(), /4 left/);
  }));

test('dossier edits can be canceled, and saved contact, notes and manual lab results reopen intact', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    const row = await openDobby(app);
    await openView(page, 'Profile');
    const edit = button(page, 'Edit Dossier Details');
    const notes = page.getByPlaceholder(/Attending veterinarian clinical observations/);

    await edit.click();
    await notes.fill('Fictional canceled edit.');
    page.once('dialog', dialog => dialog.accept());
    await button(page, 'Cancel Editing').click();
    assert.equal(await page.getByText('Fictional canceled edit.', { exact: true }).count(), 0);

    await edit.click();
    await page.locator('fieldset input[type=email]').fill('dossier-test@example.com');
    await notes.fill('Fictional saved patient notes.');
    await openView(page, 'Overview');
    await openView(page, 'Profile');
    assert.equal(await notes.inputValue(), 'Fictional saved patient notes.');
    await button(page, '+ Add Lab Printout').click();
    await page.getByPlaceholder('Panel Name (e.g. Complete Blood Count)').last().fill('Fictional lab panel');
    page.once('dialog', dialog => dialog.accept('QA-MARKER'));
    await button(page, '+ Add Metric Row').last().click();
    await page.getByPlaceholder('e.g. Normal, High, 12.5').last().fill('Fictional result');
    await button(page, 'Save Changes to Dossier').click();

    const verify = async () => {
      await openView(page, 'Profile');
      for (const text of ['dossier-test@example.com', 'Fictional saved patient notes.']) {
        await view(page, 'Profile').getByText(text, { exact: true }).waitFor();
      }
      await openView(page, 'History');
      for (const text of ['Fictional lab panel', 'QA-MARKER', 'Fictional result']) {
        await view(page, 'History').getByText(text, { exact: true }).waitFor();
      }
    };
    await verify();
    await button(page, 'Close dossier').click();
    await row.click();
    await verify();
  }));

test('dossier header and treatment controls fit inside the phone and desktop layouts', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    await openDobby(app);
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const close = button(page, 'Close dossier');
      const fits = await close.evaluate(element => {
        const panel = element.closest('dialog');
        return element.getBoundingClientRect().right <= panel.getBoundingClientRect().right
          && panel.scrollWidth <= panel.clientWidth + 1;
      });
      assert.equal(fits, true, `close button clipped at ${width}px`);
      await button(page, 'Record visit for this patient').click();
      await button(page, 'Edit visit details').click();
      const field = page.getByLabel('Actual visit time');
      const fitsField = await field.evaluate(element => {
        const column = element.closest('.overflow-y-auto');
        return element.getBoundingClientRect().right <= column.getBoundingClientRect().right;
      });
      assert.equal(fitsField, true, `visit time clipped at ${width}px`);
      await button(page, 'Cancel').click();
    }
  }));

test('inline profile and lab images persist, and the lab thumbnail opens at full size', { timeout: 30000 }, () =>
  withStaticDemoBrowser(async app => {
    const { page, button } = app;
    const row = await openDobby(app);
    const pixels = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
    const image = { name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(pixels, 'base64') };
    await openView(page, 'Profile');
    await button(page, 'Edit Dossier Details').click();
    await page.locator('#editPatientProfilePictureUpload').setInputFiles(image);
    await page.waitForFunction(() => document.querySelector('img[alt="Dobby profile"]')?.naturalWidth > 0);
    await page.getByText('Upload Lab Printout', { exact: true }).locator('..').locator('input[type=file]').setInputFiles(image);
    await page.waitForFunction(() => document.querySelector('img[alt="Lab Printout"]')?.naturalWidth > 0);
    await button(page, 'Save Changes to Dossier').click();
    await button(page, 'Close dossier').click();
    await row.click();
    await page.waitForFunction(() => document.querySelector('img[alt="Dobby"]')?.naturalWidth > 0);
    await openView(page, 'History');
    const thumbnail = button(page, 'Enlarge Complete Blood Count (CBC)');
    await thumbnail.waitFor();
    const newTab = page.context().waitForEvent('page', { timeout: 5000 });
    await thumbnail.press('Enter');
    const fullSize = await newTab;
    try {
      await fullSize.waitForFunction(() => document.querySelector('img')?.naturalWidth > 0, { timeout: 5000 });
    } finally { await fullSize.close(); }
  }));

test('Escape and Close dossier confirm discarding an unsaved visit at desktop and mobile widths', { timeout: 40000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(viewport);
      await go('Patients');
      const row = page.getByRole('row').filter({ hasText: 'Dobby' });
      const dossier = page.getByRole('dialog', { name: 'Patient Clinical Dossier' });

      await row.click();
      await dossier.waitFor();
      await page.keyboard.press('Escape');
      await dossier.waitFor({ state: 'hidden' });

      await row.click();
      await dossier.waitFor();
      await button(dossier, 'Record visit for this patient').click();
      const notes = dossier.getByLabel('Clinical notes');
      const draft = `Unsaved ${viewport.width}px visit notes`;
      await notes.fill(draft);
      await page.keyboard.press('Escape');
      await dossier.getByRole('heading', { name: 'Discard unsaved visit?' }).waitFor();
      assert.equal(await notes.inputValue(), draft);

      await button(dossier, 'Keep editing').click();
      assert.equal(await notes.isVisible(), true);
      assert.equal(await notes.inputValue(), draft);

      await button(dossier, 'Close dossier').click();
      await dossier.getByRole('heading', { name: 'Discard unsaved visit?' }).waitFor();
      await button(dossier, 'Discard visit and close').click();
      await dossier.waitFor({ state: 'hidden' });

      await row.click();
      await dossier.waitFor();
      await button(dossier, 'Record visit for this patient').click();
      assert.equal(await dossier.getByLabel('Clinical notes').inputValue(), '');
      await button(dossier, 'Close dossier').click();
      await dossier.waitFor({ state: 'hidden' });
    }
  }));
