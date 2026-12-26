import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { verifyLabExtraction } = loadSource('../../lib/lab-verifier.ts');
const { lookupAnalyteInfo, VET_ANALYTE_DICTIONARY } = loadSource('../../lib/lab-dictionary.ts');
const {
  LAB_SUMMARY_FOOTER,
  buildLabSummary,
  buildMetricsMap,
  countFlaggedMetrics,
  formatMetricCell,
  rebuildSummaryFromMetrics,
  syncSummaryPanelName,
} = loadSource('../../lib/lab-summary.ts');

test('dictionary returns neutral non-diagnostic marker labels for CBC and Chemistry analytes', () => {
  const bun = lookupAnalyteInfo('BUN');
  assert.ok(bun);
  assert.match(bun.neutralContext, /kidney/i);
  assert.doesNotMatch(bun.neutralContext, /diagnos|treat|disease|failure|prescrib/i);

  // Every dictionary entry must remain strictly non-diagnostic
  for (const entry of Object.values(VET_ANALYTE_DICTIONARY)) {
    assert.doesNotMatch(
      `${entry.label} ${entry.neutralContext}`,
      /diagnos|prescrib|dosage|antibiotic|parvo|distemper|renal failure|recommend.*treat|leukocytosis|thrombocytopenia/i,
    );
  }
});

test('buildLabSummary matches the exact approved layout for the 20-analyte synthetic canine CBC', () => {
  const verified = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'Complete Blood Count (CBC)',
    printedDate: '12/26/2026',
    unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '21.8', numericValue: 21.8, unit: '10^9/L', refLow: 6.0, refHigh: 17.0, refRaw: '6.0-17.0', printedFlag: 'H', confidence: 'high' },
      { code: 'NEU%', valueRaw: '78', numericValue: 78, unit: '%', refLow: 60, refHigh: 77, refRaw: '60-77', printedFlag: 'H', confidence: 'high' },
      { code: 'NEU#', valueRaw: '17.0', numericValue: 17.0, unit: '10^9/L', refLow: 3.0, refHigh: 11.5, refRaw: '3.0-11.5', printedFlag: 'H', confidence: 'high' },
      { code: 'LYM%', valueRaw: '15', numericValue: 15, unit: '%', refLow: 12, refHigh: 30, refRaw: '12-30', printedFlag: 'N', confidence: 'high' },
      { code: 'LYM#', valueRaw: '3.3', numericValue: 3.3, unit: '10^9/L', refLow: 1.0, refHigh: 4.8, refRaw: '1.0-4.8', printedFlag: 'N', confidence: 'high' },
      { code: 'MONO%', valueRaw: '4', numericValue: 4, unit: '%', refLow: 3, refHigh: 10, refRaw: '3-10', printedFlag: 'N', confidence: 'high' },
      { code: 'MONO#', valueRaw: '0.9', numericValue: 0.9, unit: '10^9/L', refLow: 0.2, refHigh: 1.4, refRaw: '0.2-1.4', printedFlag: 'N', confidence: 'high' },
      { code: 'EOS%', valueRaw: '2', numericValue: 2, unit: '%', refLow: 2, refHigh: 10, refRaw: '2-10', printedFlag: 'N', confidence: 'high' },
      { code: 'EOS#', valueRaw: '0.4', numericValue: 0.4, unit: '10^9/L', refLow: 0.1, refHigh: 1.2, refRaw: '0.1-1.2', printedFlag: 'N', confidence: 'high' },
      { code: 'BASO%', valueRaw: '1', numericValue: 1, unit: '%', refLow: 0, refHigh: 1, refRaw: '0-1', printedFlag: 'N', confidence: 'high' },
      { code: 'BASO#', valueRaw: '0.2', numericValue: 0.2, unit: '10^9/L', refLow: 0.0, refHigh: 0.1, refRaw: '0.0-0.1', printedFlag: 'H', confidence: 'high' },
      { code: 'RBC', valueRaw: '6.9', numericValue: 6.9, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, refRaw: '5.5-8.5', printedFlag: 'N', confidence: 'high' },
      { code: 'HGB', valueRaw: '15.4', numericValue: 15.4, unit: 'g/dL', refLow: 12.0, refHigh: 18.0, refRaw: '12.0-18.0', printedFlag: 'N', confidence: 'high' },
      { code: 'HCT', valueRaw: '45.2', numericValue: 45.2, unit: '%', refLow: 37.0, refHigh: 55.0, refRaw: '37.0-55.0', printedFlag: 'N', confidence: 'high' },
      { code: 'MCV', valueRaw: '65.5', numericValue: 65.5, unit: 'fL', refLow: 60.0, refHigh: 77.0, refRaw: '60.0-77.0', printedFlag: 'N', confidence: 'high' },
      { code: 'MCH', valueRaw: '22.3', numericValue: 22.3, unit: 'pg', refLow: 19.5, refHigh: 24.5, refRaw: '19.5-24.5', printedFlag: 'N', confidence: 'high' },
      { code: 'MCHC', valueRaw: '34.1', numericValue: 34.1, unit: 'g/dL', refLow: 32.0, refHigh: 36.0, refRaw: '32.0-36.0', printedFlag: 'N', confidence: 'high' },
      { code: 'RDW', valueRaw: '14.2', numericValue: 14.2, unit: '%', refLow: 12.0, refHigh: 17.5, refRaw: '12.0-17.5', printedFlag: 'N', confidence: 'high' },
      { code: 'PLT', valueRaw: '165', numericValue: 165, unit: '10^9/L', refLow: 200, refHigh: 500, refRaw: '200-500', printedFlag: 'L', confidence: 'high' },
      { code: 'MPV', valueRaw: '9.8', numericValue: 9.8, unit: 'fL', refLow: 7.0, refHigh: 12.9, refRaw: '7.0-12.9', printedFlag: 'N', confidence: 'high' },
    ],
  });

  const expected = [
    'Complete Blood Count (CBC) — printed 12/26/2026 — 20 parameters extracted.',
    'This CBC has 5 of 20 parameters outside the printed reference ranges. The total white blood cell count is above range at 21.8 10^9/L (ref 6.0–17.0), with the neutrophil percentage and absolute neutrophil count also above range (78%, ref 60–77; 17.0 10^9/L, ref 3.0–11.5). The basophil absolute count is above range at 0.2 10^9/L (ref 0.0–0.1), while the platelet count is below range at 165 10^9/L (ref 200–500). The remaining 15 parameters are within their printed reference ranges.',
    [
      'Flagged vs. printed range:',
      '• HIGH — WBC: 21.8 10^9/L (ref 6.0–17.0)',
      '• HIGH — NEU%: 78% (ref 60–77)',
      '• HIGH — NEU#: 17.0 10^9/L (ref 3.0–11.5)',
      '• HIGH — BASO#: 0.2 10^9/L (ref 0.0–0.1)',
      '• LOW — PLT: 165 10^9/L (ref 200–500)',
    ].join('\n'),
    LAB_SUMMARY_FOOTER,
  ].join('\n\n');

  const summary = buildLabSummary(verified);
  assert.equal(summary, expected);
  assert.doesNotMatch(summary, /Within printed range:/i);
});

test('buildLabSummary outputs narrative, flagged bullets, manual checks, no-range section, and mandatory footer', () => {
  const verified = verifyLabExtraction({
    panelType: 'Blood Chemistry',
    suggestedPanelName: 'Blood Chemistry Panel',
    printedDate: '2026-12-20',
    unreadableNotes: ['Bottom right lipase value cut off'],
    rows: [
      { code: 'BUN', valueRaw: '42', numericValue: 42, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'H', confidence: 'high' },
      { code: 'GLU', valueRaw: '95', numericValue: 95, unit: 'mg/dL', refLow: 70, refHigh: 143, printedFlag: 'N', confidence: 'high' },
      { code: 'ALT', valueRaw: '68', numericValue: 68, unit: 'U/L', refLow: 10, refHigh: 125, printedFlag: 'N', confidence: 'low' },
      { code: 'XYZ', valueRaw: '99', numericValue: 99, unit: 'U', refLow: 10, refHigh: 50, printedFlag: 'H', confidence: 'high' },
    ],
  });
  const summary = buildLabSummary(verified);
  assert.match(summary, /^Blood Chemistry Panel — printed 2026-12-20 — 4 parameters extracted\./);
  assert.match(summary, /2 of 4 parameters outside the printed reference ranges/);
  assert.match(summary, /• HIGH — BUN: 42 mg\/dL \(ref 7–27\)/);
  assert.match(summary, /• HIGH — XYZ: 99 U \(ref 10–50\)/);
  assert.match(summary, /remaining 2 parameters are within their printed reference ranges/i);
  assert.doesNotMatch(summary, /Within printed range:/i);
  assert.match(summary, /Needs manual check:/i);
  assert.match(summary, /ALT.*check photo/i);
  assert.match(summary, /Bottom right lipase value cut off/);
  assert.ok(summary.includes(LAB_SUMMARY_FOOTER));
});

test('buildMetricsMap and rebuildSummaryFromMetrics omit raw in-range enumeration', () => {
  const verified = verifyLabExtraction({
    panelType: 'CBC',
    suggestedPanelName: 'Complete Blood Count (CBC)',
    printedDate: null,
    unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
      { code: 'PLT', valueRaw: '180', numericValue: 180, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'L', confidence: 'low' },
    ],
  });
  const metrics = buildMetricsMap(verified.rows);
  assert.match(formatMetricCell(verified.rows[0]), /22\.4.*10\^9\/L.*Ref 6–17.*\[High\]/);
  assert.match(metrics.PLT, /⚠ Check photo/);

  const updated = rebuildSummaryFromMetrics('Complete Blood Count (CBC)', {
    WBC: '10.2 10^9/L (Ref 6–17) [Normal]',
    PLT: '250 10^9/L (Ref 200–500) [Normal]',
  });
  assert.doesNotMatch(updated, /Flagged vs\. printed range:/);
  assert.doesNotMatch(updated, /Within printed range:/i);
  assert.doesNotMatch(updated, /\(WBC, PLT\)/);
  assert.match(updated, /All 2 extracted parameters are within their printed reference ranges\./);
  assert.ok(updated.includes(LAB_SUMMARY_FOOTER));
});

test('buildLabSummary handles Unreadable image with zero rows cleanly', () => {
  const verified = verifyLabExtraction({
    panelType: 'Unreadable',
    suggestedPanelName: 'Unreadable Printout',
    printedDate: null,
    unreadableNotes: ['Image is too dark and blurry to read values'],
    rows: [],
  });
  const summary = buildLabSummary(verified);
  assert.match(summary, /^Unreadable Printout\./);
  assert.match(summary, /No readable parameters extracted/i);
  assert.match(summary, /Image is too dark and blurry/);
  assert.ok(summary.includes(LAB_SUMMARY_FOOTER));
});

test('rebuildSummaryFromMetrics recomputes flags from numbers and countFlaggedMetrics stays exact', () => {
  const editedMetrics = {
    WBC: '22.4 10^9/L (Ref 6–17) [Normal]',
    RBC: '6.8 10^12/L (Ref 5.5–8.5) [Normal]',
  };
  assert.equal(countFlaggedMetrics(editedMetrics), 1);
  const summary = rebuildSummaryFromMetrics('CBC', editedMetrics);
  assert.match(summary, /• HIGH — WBC: 22\.4 10\^9\/L \(ref 6–17\)/);
  assert.doesNotMatch(summary, /WBC:.*\[Normal\]/);
  assert.doesNotMatch(summary, /Within printed range:/i);
});

test('syncSummaryPanelName updates generated header line without clobbering manual rewrites', () => {
  const generated = 'Complete Blood Count (CBC) — printed 12/26/2026 — 20 parameters extracted.\n\nBody text.';
  const synced = syncSummaryPanelName(generated, 'Complete Blood Count (CBC)', 'Pre-Op Canine CBC');
  assert.equal(synced, 'Pre-Op Canine CBC — printed 12/26/2026 — 20 parameters extracted.\n\nBody text.');

  const manual = 'Custom clinic header line.\n\nBody text.';
  assert.equal(syncSummaryPanelName(manual, 'Complete Blood Count (CBC)', 'Pre-Op Canine CBC'), manual);
});
