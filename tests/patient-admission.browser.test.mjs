import test from 'node:test';
import assert from 'node:assert/strict';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

test('admission requires only patient name while still validating optional weight when entered', { timeout: 120000 }, async () => {
  await withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Patients');
    await button(page, 'Add patient').click();
    const submit = button(page, 'Admit Patient to Directory');
    await submit.click();

    // Missing name is rejected
    const nameError = page.getByRole('alert').filter({ hasText: /patient name/i });
    await nameError.waitFor();

    // Entering only the patient name with optional fields blank succeeds
    await page.getByPlaceholder('e.g. Buster').fill('Name Only Pup');
    await nameError.waitFor({ state: 'hidden' });

    // Optional weight is validated if provided
    const weight = page.getByRole('spinbutton', { name: /weight/i });
    assert.equal(await weight.getAttribute('required'), null);
    await weight.fill('201');
    const weightError = page.getByRole('alert').filter({ hasText: /0\.1.*200/ });
    await weightError.waitFor();
    await weight.fill('');
    await weightError.waitFor({ state: 'hidden' });

    await submit.click();
    await page.getByRole('row').filter({ hasText: 'Name Only Pup' }).waitFor();
  });
});
