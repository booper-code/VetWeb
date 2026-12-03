import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);

async function renderDashboard(props) {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { DashboardHome } from './components/DashboardHome';
        export const render = props => renderToStaticMarkup(React.createElement(DashboardHome, props));
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
  });
  const file = join(tmpdir(), `dashboard-expiry-${process.pid}-${Math.random().toString(36).slice(2)}.cjs`);
  await writeFile(file, outputFiles[0].text);
  try {
    delete require.cache[file];
    return require(file).render(props);
  } finally {
    await rm(file, { force: true });
  }
}

const item = (itemCode, itemName, stock, expiryDate) => ({
  itemCode, itemName, category: 'Medicine', stock, threshold: 0,
  buyingPrice: 0, sellingPrice: 1, expiryDate,
});

test('Overview renders actionable expiry rows and hides the day-eight and depleted stock', async () => {
  const html = await renderDashboard({
    patients: [],
    inventory: [
      item('A', 'Expired med', 4, '2026-12-01'),
      item('B', 'Today med', 2, '2026-12-02'),
      item('C', 'Day seven med', 3, '2026-12-09'),
      item('D', 'Day eight med', 1, '2026-12-10'),
      item('E', 'Depleted med', 0, '2026-12-01'),
    ],
    consultations: [],
    onToggleStatus() {},
    expiryToday: '2026-12-02',
    mode: 'quick',
  });
  assert.match(html, /4 units · expired 2026-12-01/);
  assert.match(html, /2 units · expires today \(2026-12-02\)/);
  assert.match(html, /3 units · expires 2026-12-09 · 7 days/);
  assert.match(html, />Expired</);
  assert.doesNotMatch(html, /Day eight med/);
  assert.doesNotMatch(html, /Depleted med/);
});

test('Overview uses the Manila business day and labels the device timezone used by visits', async () => {
  const html = await renderDashboard({
    patients: [], inventory: [], consultations: [], onToggleStatus() {}, mode: 'advanced',
  });
  assert.match(html, /Business day [^<]*\(Asia\/Manila\)/);
  assert.match(html, /Visit entry uses the clinic clock by default; manually entered visit times and visit review use this device.s timezone/);
});
