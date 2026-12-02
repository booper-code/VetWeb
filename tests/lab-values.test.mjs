import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { removedLabPanels } = loadSource('../../lib/lab-values.ts');
const lab = (id, testName = id) => ({ id, date: '06/22/2026', testName, metrics: {} });
const saved = [lab('LAB-1', 'Complete Blood Count'), lab('LAB-2', 'Chemistry')];

test('only panels removed from the saved record are reported', () => {
  assert.equal(removedLabPanels(saved, saved).length, 0);
  assert.deepEqual(Array.from(removedLabPanels(saved, [saved[1]]), entry => entry.id), ['LAB-1']);
  assert.equal(removedLabPanels(saved, [lab('LAB-3', 'New panel'), ...saved]).length, 0);
  assert.equal(removedLabPanels(undefined, saved).length, 0);
});

test('legacy panels without ids still match by content before being called removed', () => {
  const legacy = { date: '06/22/2026', testName: 'Legacy panel', metrics: {} };
  assert.equal(removedLabPanels([legacy], [legacy]).length, 0);
  assert.deepEqual(Array.from(removedLabPanels([legacy], []), entry => entry.testName), ['Legacy panel']);
});
