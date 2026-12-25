import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { getProvider } = loadSource('../../lib/ai.ts');
const {
  MAX_EXTRACTED_LAB_ROWS,
  buildLabExtractionPrompt,
  parseLabExtractionPayload,
} = loadSource('../../lib/lab-extraction-schema.ts');

test('DeepSeek default provider model is vision-capable deepseek-flash', () => {
  assert.equal(getProvider('deepseek').model, 'deepseek-flash');
});

test('buildLabExtractionPrompt includes species only and forbids diagnosis', () => {
  const prompt = buildLabExtractionPrompt('Canine');
  assert.match(prompt, /Canine/);
  assert.match(prompt, /do not diagnose/i);
  assert.doesNotMatch(prompt, /owner/i);
});

test('buildLabExtractionPrompt appends repair guidance when provided', () => {
  const prompt = buildLabExtractionPrompt('Feline', 'rows must be an array');
  assert.match(prompt, /Feline/);
  assert.match(prompt, /rows must be an array/);
});

test('parseLabExtractionPayload accepts valid JSON (including fenced JSON) and trims values', () => {
  const raw = '```json\n' + JSON.stringify({
    panelType: 'CBC',
    suggestedPanelName: '  Complete Blood Count (CBC)  ',
    printedDate: '2026-12-20',
    rows: [{
      code: ' WBC ',
      rawLabel: 'WBC ',
      valueRaw: ' 22.4 ',
      numericValue: 22.4,
      unit: ' 10^9/L ',
      refLow: 6.0,
      refHigh: 17.0,
      refRaw: '6.0 - 17.0',
      printedFlag: 'H',
      confidence: 'high',
      note: '',
    }],
    unreadableNotes: ['  PLT line partially smudged  '],
  }) + '\n```';

  const parsed = parseLabExtractionPayload(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.suggestedPanelName, 'Complete Blood Count (CBC)');
  assert.equal(parsed.value.rows.length, 1);
  assert.equal(parsed.value.rows[0].code, 'WBC');
  assert.equal(parsed.value.rows[0].valueRaw, '22.4');
  assert.equal(parsed.value.rows[0].unit, '10^9/L');
  assert.deepEqual(Array.from(parsed.value.unreadableNotes), ['PLT line partially smudged']);
});

test('parseLabExtractionPayload rejects non-JSON, invalid panelType, >60 rows, and bad confidence', () => {
  assert.equal(parseLabExtractionPayload('not json').ok, false);
  assert.equal(
    parseLabExtractionPayload(JSON.stringify({ panelType: 'MRI', suggestedPanelName: 'MRI', printedDate: null, rows: [], unreadableNotes: [] })).ok,
    false,
  );

  const tooMany = Array.from({ length: MAX_EXTRACTED_LAB_ROWS + 1 }, (_, i) => ({
    code: `M${i}`,
    valueRaw: '1',
    numericValue: 1,
    unit: '',
    refLow: null,
    refHigh: null,
    printedFlag: null,
    confidence: 'high',
  }));
  assert.equal(
    parseLabExtractionPayload(JSON.stringify({
      panelType: 'CBC',
      suggestedPanelName: 'CBC',
      printedDate: null,
      rows: tooMany,
      unreadableNotes: [],
    })).ok,
    false,
  );

  assert.equal(
    parseLabExtractionPayload(JSON.stringify({
      panelType: 'CBC',
      suggestedPanelName: 'CBC',
      printedDate: null,
      rows: [{
        code: 'WBC',
        valueRaw: '12.3',
        numericValue: 12.3,
        unit: '10^9/L',
        refLow: 6,
        refHigh: 17,
        printedFlag: 'N',
        confidence: 'certain',
      }],
      unreadableNotes: [],
    })).ok,
    false,
  );
});
