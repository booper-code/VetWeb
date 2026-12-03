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

test('Daybook register uses completed occurrence times across Manila midnight, never audit or legacy dates', async () => {
  const visit = { id: 'linked', patientId: 'P-1', patient: 'Sample', client: 'Guardian', type: 'Review',
    status: 'Completed', date: '2026-12-03', recordedAt: '2026-12-03T08:00:00Z' };
  const html = await renderDashboard({ patients: [], inventory: [], partialData: true, canOpenClose: true,
    expiryToday: '2026-12-03', consultations: [
      { ...visit, occurredAt: '2026-12-02T16:00:00Z' },
      { ...visit, id: 'unlinked', patientId: undefined, patient: 'Unlinked sample', occurredAt: '2026-12-02T17:00:00Z' },
      { ...visit, id: 'yesterday', patient: 'Previous day', occurredAt: '2026-12-02T15:59:59Z' },
      { ...visit, id: 'unknown', patient: 'Unknown occurrence' },
      { ...visit, id: 'date-only', patient: 'Ambiguous day', occurredAt: '2026-12-03' },
      { ...visit, id: 'no-offset', patient: 'Ambiguous clock', occurredAt: '2026-12-03T10:00:00' },
      { ...visit, id: 'draft', patient: 'Draft sample', status: 'Draft', occurredAt: '2026-12-02T16:45:00Z' },
    ] });
  const register = html.match(/<section[^>]*aria-label="Visit register"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(register, /Unlinked sample/);
  assert.match(register, /P-1/);
  assert.doesNotMatch(register, /Previous day|Unknown occurrence|Draft sample|Ambiguous/);
  assert.match(html, /Loaded-page summary/);
  assert.match(html, /View report/);
});

test('Daybook does not present empty unavailable pages as zeros or offer an unauthorized report', async () => {
  const unavailable = { loaded: false, busy: false, error: 'Read failed', hasMore: false };
  const html = await renderDashboard({ patients: [], inventory: [], consultations: [],
    partialData: true, stockPage: unavailable, visitPage: unavailable });
  assert.match(html, /may be cached/i);
  assert.match(html, /Read incomplete/);
  assert.doesNotMatch(html, /class="vc-metric">0<|View report/);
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
