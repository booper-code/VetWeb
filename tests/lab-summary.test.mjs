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
      /diagnos|prescrib|dosage|antibiotic|parvo|distemper|renal failure|recommend.*treat/i,
    );
  }
});

test('buildLabSummary outputs flagged values with context, normal count, unclear callouts, and mandatory footer', () => {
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
  assert.match(summary, /Blood Chemistry Panel/);
  assert.match(summary, /BUN: 42 mg\/dL.*High.*kidney/i);
  assert.match(summary, /XYZ: 99 U.*High/);
  assert.match(summary, /Within printed range:/i);
  assert.match(summary, /Needs manual check:/i);
  assert.match(summary, /ALT.*check photo/i);
  assert.match(summary, /Bottom right lipase value cut off/);
  assert.ok(summary.includes(LAB_SUMMARY_FOOTER));
});

test('buildMetricsMap and rebuildSummaryFromMetrics keep edits live-synced offline', () => {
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
  assert.match(updated, /Within printed range: 2 parameters \(WBC, PLT\)/);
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
  assert.match(summary, /No readable parameters extracted/i);
  assert.match(summary, /Image is too dark and blurry/);
  assert.ok(summary.includes(LAB_SUMMARY_FOOTER));
});

test('rebuildSummaryFromMetrics replaces stale [Normal] tag when edited number exceeds range and countFlaggedMetrics stays exact (Review Findings #4 & #8)', () => {
  const editedMetrics = {
    WBC: '22.4 10^9/L (Ref 6–17) [Normal]',
    RBC: '6.8 10^12/L (Ref 5.5–8.5) [Normal]',
  };
  assert.equal(countFlaggedMetrics(editedMetrics), 1);
  const summary = rebuildSummaryFromMetrics('CBC', editedMetrics);
  assert.match(summary, /• WBC: 22\.4 10\^9\/L \(Ref 6–17\) \[High\] — white blood cell marker/);
  assert.doesNotMatch(summary, /WBC:.*\[Normal\]/);
});
