import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const bundle = async path => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true, write: false, format: 'esm', logLevel: 'silent',
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};
const load = () => bundle('../lib/inventory-expiry-notices.ts');
const today = '2026-12-02';

const item = (overrides = {}) => ({
  itemCode: 'MED-A', itemName: 'Fictional medicine', category: 'Medicine',
  stock: 10, threshold: 2, buyingPrice: 1, sellingPrice: 2, ...overrides,
});
const lot = (id, remaining, expiry, extra = {}) => ({
  id, remaining, received: remaining, receivedAtMs: 1, expiry, ...extra,
});
const dated = date => ({ kind: 'dated', date });

test('expiry review covers yesterday, today, the next seven Manila days and excludes day eight', async () => {
  const { expiryNoticeStatus } = await load();
  assert.deepEqual(expiryNoticeStatus('2026-12-01', today), { status: 'expired', days: -1 });
  assert.deepEqual(expiryNoticeStatus(today, today), { status: 'expires-today', days: 0 });
  assert.deepEqual(expiryNoticeStatus('2026-12-03', today), { status: 'expiring-soon', days: 1 });
  assert.deepEqual(expiryNoticeStatus('2026-12-09', today), { status: 'expiring-soon', days: 7 });
  assert.equal(expiryNoticeStatus('2026-12-10', today), null);
  assert.equal(expiryNoticeStatus('2026-02-29', today), null);
});

test('individual batches keep their own quantity and expiry, and depleted stock is excluded', async () => {
  const { buildInventoryExpiryNotices } = await load();
  const notices = buildInventoryExpiryNotices(
    [item({ inventoryLotVersion: 1, expiryDate: '2026-12-09' })],
    {
      'MED-A': [
        lot('receipt-old', 4, dated('2026-12-01')),
        lot('receipt-today', 2, dated(today), { name: 'Morning delivery' }),
        lot('receipt-soon', 3, dated('2026-12-09')),
        lot('receipt-later', 5, dated('2026-12-10')),
        lot('receipt-spent', 0, dated('2026-11-01')),
      ],
    },
    today,
  );
  assert.deepEqual(notices.map(notice => [notice.batchId, notice.status, notice.quantity, notice.expiryDate]), [
    ['receipt-old', 'expired', 4, '2026-12-01'],
    ['receipt-today', 'expires-today', 2, today],
    ['receipt-soon', 'expiring-soon', 3, '2026-12-09'],
  ]);
  assert.equal(notices[1].batchName, 'Morning delivery');
});

test('legacy and non-lot stock fall back to the catalog summary and keep on-hand quantity', async () => {
  const { buildInventoryExpiryNotices } = await load();
  const notices = buildInventoryExpiryNotices([
    item({ itemCode: 'MED-LEGACY', stock: 12, expiryDate: '2026-12-01' }),
    item({ itemCode: 'MED-BATCH', stock: 9, inventoryLotVersion: 1, expiryDate: '2026-12-08' }),
    item({ itemCode: 'SUP-NONE', category: 'Supplies', stock: 5, expiryDate: '2026-12-20' }),
    item({ itemCode: 'SRV-VISIT', category: 'Service', stock: 999, expiryDate: '2026-12-01' }),
    item({ itemCode: 'MED-GONE', stock: 0, expiryDate: '2026-12-01' }),
    item({ itemCode: 'MED-RETIRED', stock: 3, inventoryRetired: true, expiryDate: '2026-12-01' }),
  ], {}, today);
  assert.deepEqual(notices.map(notice => [notice.itemCode, notice.status, notice.quantity]), [
    ['MED-LEGACY', 'expired', 12],
    ['MED-BATCH', 'expiring-soon', 9],
  ]);
  assert.equal(notices[0].batchId, undefined);
});

test('legacy warning dates on tracked lots are reviewed per batch', async () => {
  const { buildInventoryExpiryNotices } = await load();
  const notices = buildInventoryExpiryNotices(
    [item({ inventoryLotVersion: 1, stock: 5, expiryDate: '2026-11-30' })],
    { 'MED-A': [lot('opening', 5, { kind: 'unknown' }, { legacyExpiry: '2026-11-30' })] },
    today,
  );
  assert.deepEqual(notices.map(notice => [notice.status, notice.batchId, notice.expiryDate]), [
    ['expired', 'opening', '2026-11-30'],
  ]);
});

test('a failed batch read cannot hide an item-level expiry', async () => {
  const { buildInventoryExpiryNotices } = await load();
  const notices = buildInventoryExpiryNotices(
    [item({ inventoryLotVersion: 1, stock: 6, expiryDate: '2026-12-04' })],
    {},
    today,
  );
  assert.deepEqual(notices.map(notice => [notice.itemCode, notice.status, notice.batchId]), [
    ['MED-A', 'expiring-soon', undefined],
  ]);
});

test('Manila midnight, not the device clock, chooses the review day', async () => {
  const { manilaStockDay } = await bundle('../lib/stock-alert-values.ts');
  const { buildInventoryExpiryNotices } = await load();
  const beforeMidnight = manilaStockDay(new Date('2026-12-02T15:59:59Z'));
  const afterMidnight = manilaStockDay(new Date('2026-12-02T16:00:00Z'));
  assert.equal(beforeMidnight, '2026-12-02');
  assert.equal(afterMidnight, '2026-12-03');
  assert.deepEqual(buildInventoryExpiryNotices([item({ expiryDate: '2026-12-03' })], {}, beforeMidnight)
    .map(notice => notice.status), ['expiring-soon']);
  assert.deepEqual(buildInventoryExpiryNotices([item({ expiryDate: '2026-12-03' })], {}, afterMidnight)
    .map(notice => notice.status), ['expires-today']);
});
