import assert from 'node:assert/strict';
import test from 'node:test';
import { withStaticDemoBrowser } from './helpers/static-demo-browser.mjs';

const display = (locator) => locator.evaluate(node => getComputedStyle(node).display);

test('the inventory catalog adopts the Daybook surface, table and phone row without changing its workflow', { timeout: 40000 }, () =>
  withStaticDemoBrowser(async ({ page, button, go }) => {
    await go('Inventory');
    const heading = page.getByRole('heading', { name: 'Inventory', exact: true });
    await heading.waitFor();
    assert.match(await heading.evaluate(node => getComputedStyle(node).fontFamily), /Georgia/i);
    assert.equal(await page.locator('.vc-page-heading .vc-kicker').textContent(), 'Clinic supplies / Catalog');

    const table = page.getByRole('table', { name: 'Inventory catalog' });
    assert.match(await table.getAttribute('class'), /vc-table/);
    assert.match(await table.getAttribute('class'), /daybook-directory/);

    const lowStock = page.getByRole('row').filter({ hasText: '3 Way Test (CPV/CCV/GIA)' });
    await lowStock.waitFor();
    assert.match(await lowStock.locator('.vc-badge').getAttribute('class'), /vc-badge-amber/);
    assert.match(await lowStock.locator('.vc-badge').innerText(), /2 units/);
    assert.match(await lowStock.innerText(), /Low stock/);

    const head = page.locator('.daybook-directory thead');
    assert.equal(await head.evaluate(node => node.getBoundingClientRect().height < 2), true,
      'the table headings are visually hidden on a phone');
    assert.equal(await display(lowStock), 'flex', 'catalog rows reflow for touch');
    assert.equal(await lowStock.locator('p').filter({ hasText: 'ITM-00141' }).isVisible(), true,
      'the item code stays with the identity on a phone');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(50);
    assert.equal(await display(lowStock), 'table-row');
    assert.equal(await lowStock.locator('td').nth(1).innerText(), 'ITM-00141');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Vetmedin Vet', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Inventory item details' });
    await drawer.waitFor();
    assert.match(await drawer.getAttribute('class'), /daybook-dialog/);
    const header = drawer.locator('header');
    await header.waitFor();
    assert.notEqual(await drawer.evaluate(node => getComputedStyle(node).backgroundColor),
      await header.evaluate(node => getComputedStyle(node).backgroundColor),
      'the identity header keeps the Daybook wash');
    await drawer.getByText('Item Code: ITM-00140 | Medicine', { exact: true }).waitFor();
    const box = await drawer.boundingBox();
    assert.equal(Math.round(box.width), 390, 'the drawer fills a phone viewport');

    await button(drawer, 'Close inventory item').click();
    await button(page, 'Add item or service').click();
    const form = page.getByRole('form', { name: 'New inventory item' });
    await form.waitFor();
    assert.equal(await form.locator('label.vc-label').count() > 0, true);
    assert.match(await form.getByLabel('Name / Procedure Description *').getAttribute('class'), /vc-input/);
    await button(page, 'Back to catalog').click();

    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(await page.locator('main').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  }));
