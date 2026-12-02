import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const messages = [];
let answer = true;
const { registerUnsavedDraft, dirtyDraftLabels, hasUnsavedDrafts, confirmDiscardUnsavedDrafts } =
  loadSource('../../lib/unsaved-drafts.ts', {}, {
    window: { confirm: message => { messages.push(message); return answer; } },
  });

test('dirty draft guards describe only unsaved work and ask before discarding it', () => {
  const clean = registerUnsavedDraft({ key: 'clean', description: 'clean draft', isDirty: () => false });
  const admission = registerUnsavedDraft({ key: 'admission', description: 'patient admission draft', isDirty: () => true });
  assert.equal(hasUnsavedDrafts(), true);
  assert.deepEqual([...dirtyDraftLabels()], ['patient admission draft']);

  answer = false;
  assert.equal(confirmDiscardUnsavedDrafts(), false);
  assert.equal(hasUnsavedDrafts(), true);
  assert.match(messages.at(-1), /patient admission draft/i);

  answer = true;
  assert.equal(confirmDiscardUnsavedDrafts(), true);
  assert.match(messages.at(-1), /Your changes will be lost/i);

  clean();
  admission();
  assert.equal(hasUnsavedDrafts(), false);
  assert.equal(confirmDiscardUnsavedDrafts(), true);
});
