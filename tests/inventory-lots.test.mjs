import assert from 'node:assert/strict';
import test from 'node:test';

const load = () => import('../lib/inventory-lots.ts');
const date = '2026-11-30';
const lot = (id, remaining, expiry, extra = {}) => ({
  id, remaining, received: remaining, receivedAtMs: 1, expiry, ...extra,
});
const dated = date => ({ kind: 'dated', date });

test('FEFO spans eligible lots in expiry, receipt, and ID order before non-expiring and unknown stock', async () => {
  const { allocateLots } = await load();
  const lots = [
    lot('unknown', 10, { kind: 'unknown' }),
    lot('durable', 2, { kind: 'none' }),
    lot('late', 2, dated('2027-02-01')),
    lot('b', 2, dated(date)),
    lot('a', 1, dated(date)),
    lot('first', 1, dated(date), { receivedAtMs: 0 }),
    lot('expired', 20, dated('2026-11-29')),
    lot('held', 20, dated(date), { held: true }),
  ];
  assert.deepEqual(allocateLots(lots, 9, date), [
    { lotId: 'first', quantity: 1 }, { lotId: 'a', quantity: 1 }, { lotId: 'b', quantity: 2 },
    { lotId: 'late', quantity: 2 }, { lotId: 'durable', quantity: 2 }, { lotId: 'unknown', quantity: 1 },
  ]);
  assert.equal(lots[0].remaining, 10);
});

test('legacy stock past its recorded expiry is held until reconciliation', async () => {
  const { allocateLots, legacyOpeningLot, summarizeLots } = await load();
  const opening = legacyOpeningLot({ stock: 5, expiryDate: '2026-11-29' }, date);
  assert.equal(opening.expiry.kind, 'unknown');
  assert.deepEqual(summarizeLots([opening]), { stock: 5, expiryDate: '2026-11-29' });
  assert.throws(() => allocateLots([opening], 1, date), /reconcil/i);
  assert.equal(legacyOpeningLot({ stock: 2 }, date).remaining, 2);
  assert.throws(() => legacyOpeningLot({ stock: 1.5 }, date), /whole/i);
});

test('expired and held lots remain on hand but cannot cover a dispense', async () => {
  const { allocateLots, summarizeLots } = await load();
  const lots = [lot('spent', 0, dated('2025-01-01')), lot('expired', 2, dated('2026-11-29')), lot('held', 4, { kind: 'unknown' }, { held: true })];
  assert.deepEqual(summarizeLots(lots), { stock: 6, expiryDate: '2026-11-29' });
  assert.throws(() => allocateLots(lots, 1, date), /0.*available/i);
});

test('dispensable count excludes held and expired stock and includes the Manila expiry day', async () => {
  const { dispensableStock } = await load();
  const lots = [lot('today', 2, dated(date)), lot('expired', 4, dated('2026-11-29')),
    lot('hold', 5, { kind: 'unknown' }, { held: true }), lot('none', 1, { kind: 'none' })];
  assert.equal(dispensableStock(lots, date), 3);
  assert.equal(dispensableStock(lots, '2026-12-01'), 1);
});
