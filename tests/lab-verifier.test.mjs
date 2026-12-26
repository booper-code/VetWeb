import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { normalizeAnalyteCode, verifyLabExtraction } = loadSource('../../lib/lab-verifier.ts');

test('normalizes common veterinary aliases while preserving % vs # differentials (Review Focus #1)', () => {
  assert.equal(normalizeAnalyteCode('SGPT').canonicalCode, 'ALT');
  assert.equal(normalizeAnalyteCode('PCV').canonicalCode, 'HCT');
  assert.equal(normalizeAnalyteCode('UREA').canonicalCode, 'BUN');
  assert.equal(normalizeAnalyteCode('CRE').canonicalCode, 'CREA');
  assert.equal(normalizeAnalyteCode('NEU', '%').displayKey, 'NEU%');
  assert.equal(normalizeAnalyteCode('NEU', '10^9/L').displayKey, 'NEU#');
  assert.notEqual(normalizeAnalyteCode('NEU', '%').displayKey, normalizeAnalyteCode('NEU', '10^9/L').displayKey);
});

test('recomputes H/L/N mathematically and flags printed-vs-computed contradictions', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'CBC',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
      { code: 'RBC', valueRaw: '7.0', numericValue: 7.0, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, printedFlag: 'H', confidence: 'high' },
      { code: 'PLT', valueRaw: '180', numericValue: 180, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'L', confidence: 'low' },
    ],
  });
  assert.equal(result.rows[0].effectiveFlag, 'H');
  assert.equal(result.rows[0].needsReview, false);
  // Contradiction: 7.0 is inside 5.5-8.5, but slip/OCR said 'H'
  assert.equal(result.rows[1].computedFlag, 'N');
  assert.equal(result.rows[1].needsReview, true);
  assert.match(result.rows[1].reviewReasons.join(' '), /flag mismatch/i);
  // Low confidence always requires manual check
  assert.equal(result.rows[2].needsReview, true);
  assert.equal(result.flaggedCount, 2);
  assert.equal(result.reviewCount, 2);
});

test('flags decimal / order-of-magnitude anomalies even if printedFlag is N', () => {
  const result = verifyLabExtraction({
    panelType: 'Blood Chemistry',
    suggestedPanelName: 'Chem',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'BUN', valueRaw: '1450', numericValue: 1450, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'N', confidence: 'high' },
    ],
  });
  assert.equal(result.rows[0].needsReview, true);
  assert.match(result.rows[0].reviewReasons.join(' '), /decimal|range|mismatch/i);
});

test('deduplicates repeated same-code rows with distinct suffixes instead of overwriting', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'CBC',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'NEU', valueRaw: '72', numericValue: 72, unit: '%', refLow: 60, refHigh: 77, printedFlag: 'N', confidence: 'high' },
      { code: 'NEU', valueRaw: '16.1', numericValue: 16.1, unit: '10^9/L', refLow: 3.0, refHigh: 11.5, printedFlag: 'H', confidence: 'high' },
    ],
  });
  assert.deepEqual(Array.from(result.rows, r => r.displayKey), ['NEU%', 'NEU#']);
});

test('handles identical duplicate displayKey by numbering and marking needsReview', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'CBC',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '10.0', numericValue: 10.0, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'N', confidence: 'high' },
      { code: 'WBC', valueRaw: '10.5', numericValue: 10.5, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'N', confidence: 'high' },
    ],
  });
  assert.deepEqual(Array.from(result.rows, r => r.displayKey), ['WBC', 'WBC #2']);
  assert.equal(result.rows[0].needsReview, true);
  assert.equal(result.rows[1].needsReview, true);
});

test('preserves % vs # on MON, BAS, GRA, MID, RETIC and keeps PCT intact (Review Finding #5)', () => {
  assert.equal(normalizeAnalyteCode('PCT').displayKey, 'PCT');
  assert.equal(normalizeAnalyteCode('MON%').displayKey, 'MONO%');
  assert.equal(normalizeAnalyteCode('MON#').displayKey, 'MONO#');
  assert.equal(normalizeAnalyteCode('BAS%').displayKey, 'BASO%');
  assert.equal(normalizeAnalyteCode('BAS#').displayKey, 'BASO#');
  assert.equal(normalizeAnalyteCode('MID%').displayKey, 'MID%');
  assert.equal(normalizeAnalyteCode('MID#').displayKey, 'MID#');
  assert.equal(normalizeAnalyteCode('RETIC', '%').displayKey, 'RETIC%');
  assert.equal(normalizeAnalyteCode('RETIC', 'K/uL').displayKey, 'RETIC#');

  const result = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'CBC',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'MID%', valueRaw: '5.2', numericValue: 5.2, unit: '%', refLow: 2, refHigh: 9, printedFlag: 'N', confidence: 'high' },
      { code: 'MID#', valueRaw: '0.6', numericValue: 0.6, unit: '10^9/L', refLow: 0.2, refHigh: 1.5, printedFlag: 'N', confidence: 'high' },
      { code: 'RETIC%', valueRaw: '1.1', numericValue: 1.1, unit: '%', refLow: 0.5, refHigh: 1.5, printedFlag: 'N', confidence: 'high' },
      { code: 'RETIC#', valueRaw: '70', numericValue: 70, unit: 'K/uL', refLow: 10, refHigh: 110, printedFlag: 'N', confidence: 'high' },
    ],
  });
  assert.deepEqual(Array.from(result.rows, r => r.displayKey), ['MID%', 'MID#', 'RETIC%', 'RETIC#']);
  assert.equal(result.reviewCount, 0);
});

test('flags numericValue === 0 as plausibility warning when refLow > 0, while allowing legitimate zero when refLow === 0', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'CBC',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '0', numericValue: 0, unit: '10^9/L', refLow: 6.0, refHigh: 17.0, printedFlag: 'L', confidence: 'high' },
      { code: 'BASO#', valueRaw: '0.0', numericValue: 0, unit: '10^9/L', refLow: 0.0, refHigh: 0.1, printedFlag: 'N', confidence: 'high' },
    ],
  });
  assert.equal(result.rows[0].needsReview, true);
  assert.match(result.rows[0].reviewReasons.join(' '), /zero value/i);
  assert.equal(result.rows[1].needsReview, false);
  assert.equal(result.reviewCount, 1);
});
