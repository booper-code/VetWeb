import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { removedLabPanels, normalizeLabPanels } = loadSource('../../lib/lab-values.ts');
const lab = (id, testName = id) => ({ id, date: '06/22/2026', testName, metrics: {} });
const saved = [lab('LAB-1', 'Complete Blood Count'), lab('LAB-2', 'Chemistry')];

test('only panels removed from the saved record are reported', () => {
  assert.equal(removedLabPanels(saved, saved).length, 0);
  assert.deepEqual(Array.from(removedLabPanels(saved, [saved[1]]), entry => entry.id), ['LAB-1']);
  assert.equal(removedLabPanels(saved, [lab('LAB-3', 'New panel'), ...saved]).length, 0);
  assert.equal(removedLabPanels(undefined, saved).length, 0);
});

test('legacy panels keep their identity while their contents are edited', () => {
  const legacyA = { date: '06/22/2026', testName: 'Legacy panel A', metrics: {} };
  const legacyB = { date: '06/22/2026', testName: 'Legacy panel B', metrics: {} };
  const legacySaved = [legacyA, legacyB];
  const opened = normalizeLabPanels(legacySaved);
  const edited = [{ ...opened[0], testName: 'Legacy panel A revised' }, opened[1]];
  assert.equal(removedLabPanels(opened, edited).length, 0);

  assert.deepEqual(Array.from(removedLabPanels(opened, [opened[1]]), entry => entry.testName), ['Legacy panel A']);
  assert.deepEqual(Array.from(removedLabPanels(opened, []), entry => entry.testName),
    ['Legacy panel A', 'Legacy panel B']);
});

test('removing one saved panel is detected when legacy and duplicate ids collide', () => {
  const opened = normalizeLabPanels([
    lab(undefined, 'Missing ID'),
    lab('legacy-lab-0', 'Existing legacy ID'),
    lab('LAB-1', 'First use of ID'),
    lab('LAB-1', 'Duplicate ID'),
  ]);
  const edited = opened.map(panel => ({ ...panel, testName: `${panel.testName} revised` }));
  assert.equal(removedLabPanels(opened, edited).length, 0);

  for (const [index, panel] of opened.entries()) {
    const draft = edited.filter((_, draftIndex) => draftIndex !== index);
    assert.deepEqual(Array.from(removedLabPanels(opened, draft), removed => removed.testName), [panel.testName]);
  }
});
