import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { parseLabExtractionPayload } = loadSource('../../lib/lab-extraction-schema.ts');
const { verifyLabExtraction } = loadSource('../../lib/lab-verifier.ts');
const { LAB_SUMMARY_FOOTER, buildLabSummary, buildMetricsMap } = loadSource('../../lib/lab-summary.ts');

const DIAGNOSTIC_BAN_RE = /\b(diagnos\w*|prescrib\w*|dosage|antibiotic\w*|parvo\w*|distemper|renal failure|pancreatitis|leukocytosis|thrombocytopenia|anemia|azotemia|infection|recommend\w*\s+treat\w*)\b/i;

function runPipeline(rawObject) {
  const parsed = parseLabExtractionPayload(JSON.stringify(rawObject));
  assert.equal(parsed.ok, true, `expected valid payload: ${parsed.ok ? '' : parsed.problem}`);
  const verified = verifyLabExtraction(parsed.value);
  const metrics = buildMetricsMap(verified.rows);
  const summary = buildLabSummary(verified);
  return { verified, metrics, summary };
}

const GOLDEN_CASES = [
  {
    name: '1. Clean canine CBC (all normal)',
    payload: {
      panelType: 'CBC', suggestedPanelName: 'Complete Blood Count (CBC)', printedDate: '2026-12-20', unreadableNotes: [],
      rows: [
        { code: 'WBC', valueRaw: '11.2', numericValue: 11.2, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'N', confidence: 'high' },
        { code: 'RBC', valueRaw: '7.1', numericValue: 7.1, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, printedFlag: 'N', confidence: 'high' },
        { code: 'HGB', valueRaw: '15.2', numericValue: 15.2, unit: 'g/dL', refLow: 12, refHigh: 18, printedFlag: 'N', confidence: 'high' },
        { code: 'HCT', valueRaw: '44', numericValue: 44, unit: '%', refLow: 37, refHigh: 55, printedFlag: 'N', confidence: 'high' },
        { code: 'PLT', valueRaw: '310', numericValue: 310, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'N', confidence: 'high' },
      ],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.flaggedCount, 0);
      assert.equal(verified.reviewCount, 0);
      assert.match(summary, /All 5 extracted parameters are within their printed reference ranges\./);
      assert.doesNotMatch(summary, /Within printed range:/i);
    },
  },
  {
    name: '2. Canine CBC with High WBC, High NEU#, Low PLT',
    payload: {
      panelType: 'CBC', suggestedPanelName: 'Complete Blood Count (CBC)', printedDate: '2026-12-20', unreadableNotes: [],
      rows: [
        { code: 'WBC', valueRaw: '24.6', numericValue: 24.6, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
        { code: 'NEU#', valueRaw: '18.2', numericValue: 18.2, unit: '10^9/L', refLow: 3, refHigh: 11.5, printedFlag: 'H', confidence: 'high' },
        { code: 'PLT', valueRaw: '112', numericValue: 112, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'L', confidence: 'high' },
      ],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.flaggedCount, 3);
      assert.match(summary, /• HIGH — WBC: 24\.6 10\^9\/L \(ref 6–17\)/);
      assert.match(summary, /• HIGH — NEU#: 18\.2 10\^9\/L \(ref 3–11\.5\)/);
      assert.match(summary, /• LOW — PLT: 112 10\^9\/L \(ref 200–500\)/);
    },
  },
  {
    name: '3. CBC preserving NEU%/NEU# and LYM%/LYM# separately',
    payload: {
      panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: [],
      rows: [
        { code: 'NEU', valueRaw: '78', numericValue: 78, unit: '%', refLow: 60, refHigh: 77, printedFlag: 'H', confidence: 'high' },
        { code: 'NEU', valueRaw: '12.5', numericValue: 12.5, unit: '10^9/L', refLow: 3, refHigh: 11.5, printedFlag: 'H', confidence: 'high' },
        { code: 'LYM', valueRaw: '15', numericValue: 15, unit: '%', refLow: 12, refHigh: 30, printedFlag: 'N', confidence: 'high' },
        { code: 'LYM', valueRaw: '2.4', numericValue: 2.4, unit: '10^9/L', refLow: 1, refHigh: 4.8, printedFlag: 'N', confidence: 'high' },
      ],
    },
    check: ({ metrics, summary }) => {
      assert.ok('NEU%' in metrics && 'NEU#' in metrics);
      assert.ok('LYM%' in metrics && 'LYM#' in metrics);
      assert.match(summary, /neutrophil percentage and absolute neutrophil count/i);
      assert.match(summary, /• HIGH — NEU%: 78% \(ref 60–77\)/);
      assert.match(summary, /• HIGH — NEU#: 12\.5 10\^9\/L \(ref 3–11\.5\)/);
      assert.match(summary, /remaining 2 parameters are within their printed reference ranges/i);
    },
  },
  {
    name: '4. Feline chemistry with elevated BUN/CREA/PHOS',
    payload: {
      panelType: 'Blood Chemistry', suggestedPanelName: 'Feline Renal & Chem', printedDate: '2026-12-21', unreadableNotes: [],
      rows: [
        { code: 'BUN', valueRaw: '58', numericValue: 58, unit: 'mg/dL', refLow: 16, refHigh: 36, printedFlag: 'H', confidence: 'high' },
        { code: 'CREA', valueRaw: '3.8', numericValue: 3.8, unit: 'mg/dL', refLow: 0.8, refHigh: 2.4, printedFlag: 'H', confidence: 'high' },
        { code: 'PHOS', valueRaw: '8.1', numericValue: 8.1, unit: 'mg/dL', refLow: 3.1, refHigh: 7.5, printedFlag: 'H', confidence: 'high' },
      ],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.flaggedCount, 3);
      assert.match(summary, /blood urea nitrogen is above range at 58 mg\/dL/i);
      assert.match(summary, /• HIGH — BUN: 58 mg\/dL \(ref 16–36\)/);
      assert.match(summary, /• HIGH — CREA: 3\.8 mg\/dL \(ref 0\.8–2\.4\)/);
    },
  },
  {
    name: '5. Blood chemistry with legacy alias labels (SGPT, SGOT, ALKP, PCV, UREA, CRE)',
    payload: {
      panelType: 'Blood Chemistry', suggestedPanelName: 'Chemistry', printedDate: null, unreadableNotes: [],
      rows: [
        { code: 'SGPT', valueRaw: '210', numericValue: 210, unit: 'U/L', refLow: 10, refHigh: 125, printedFlag: 'H', confidence: 'high' },
        { code: 'SGOT', valueRaw: '45', numericValue: 45, unit: 'U/L', refLow: 0, refHigh: 50, printedFlag: 'N', confidence: 'high' },
        { code: 'ALKP', valueRaw: '340', numericValue: 340, unit: 'U/L', refLow: 23, refHigh: 212, printedFlag: 'H', confidence: 'high' },
        { code: 'PCV', valueRaw: '32', numericValue: 32, unit: '%', refLow: 37, refHigh: 55, printedFlag: 'L', confidence: 'high' },
        { code: 'UREA', valueRaw: '18', numericValue: 18, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'N', confidence: 'high' },
        { code: 'CRE', valueRaw: '1.1', numericValue: 1.1, unit: 'mg/dL', refLow: 0.5, refHigh: 1.8, printedFlag: 'N', confidence: 'high' },
      ],
    },
    check: ({ metrics, summary }) => {
      assert.ok('ALT' in metrics && 'AST' in metrics && 'ALP' in metrics && 'HCT' in metrics && 'BUN' in metrics && 'CREA' in metrics);
      assert.match(summary, /• HIGH — ALT: 210 U\/L \(ref 10–125\)/);
      assert.match(summary, /• LOW — HCT: 32% \(ref 37–55\)/);
    },
  },
  {
    name: '6. Slip with OCR flag contradiction (printed H on in-range value)',
    payload: {
      panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: [],
      rows: [{ code: 'RBC', valueRaw: '6.5', numericValue: 6.5, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, printedFlag: 'H', confidence: 'high' }],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.rows[0].needsReview, true);
      assert.match(summary, /Needs manual check:[\s\S]*RBC.*Flag mismatch/i);
    },
  },
  {
    name: '7. Slip with missing-decimal anomaly (1450 on 7-27 range)',
    payload: {
      panelType: 'Blood Chemistry', suggestedPanelName: 'Chem', printedDate: null, unreadableNotes: [],
      rows: [{ code: 'BUN', valueRaw: '1450', numericValue: 1450, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'N', confidence: 'high' }],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.rows[0].needsReview, true);
      assert.match(summary, /Possible decimal error/i);
    },
  },
  {
    name: '8. Blurry/glare slip with low confidence rows + unreadableNotes',
    payload: {
      panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: ['Glare covers bottom two rows'],
      rows: [{ code: 'PLT', valueRaw: '185', numericValue: 185, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'L', confidence: 'low' }],
    },
    check: ({ verified, metrics, summary }) => {
      assert.equal(verified.reviewCount, 1);
      assert.match(metrics.PLT, /⚠ Check photo/);
      assert.match(summary, /Glare covers bottom two rows/);
    },
  },
  {
    name: '9. Slip missing reference ranges',
    payload: {
      panelType: 'Blood Chemistry', suggestedPanelName: 'External Chem', printedDate: null, unreadableNotes: [],
      rows: [{ code: 'GLU', valueRaw: '108', numericValue: 108, unit: 'mg/dL', refLow: null, refHigh: null, printedFlag: null, confidence: 'high' }],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.rows[0].effectiveFlag, 'unknown');
      assert.match(summary, /No printed range detected: 1 \(GLU\)/);
    },
  },
  {
    name: '10. Mixed CBC + Chemistry combined printout',
    payload: {
      panelType: 'Mixed', suggestedPanelName: 'CBC + Chemistry', printedDate: '2026-12-22', unreadableNotes: [],
      rows: [
        { code: 'WBC', valueRaw: '19.5', numericValue: 19.5, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
        { code: 'ALT', valueRaw: '195', numericValue: 195, unit: 'U/L', refLow: 10, refHigh: 125, printedFlag: 'H', confidence: 'high' },
        { code: 'GLU', valueRaw: '99', numericValue: 99, unit: 'mg/dL', refLow: 70, refHigh: 143, printedFlag: 'N', confidence: 'high' },
      ],
    },
    check: ({ verified }) => {
      assert.equal(verified.flaggedCount, 2);
    },
  },
  {
    name: '11. Urinalysis / non-CBC qualitative values',
    payload: {
      panelType: 'Urinalysis', suggestedPanelName: 'Urinalysis', printedDate: null, unreadableNotes: [],
      rows: [
        { code: 'USG', valueRaw: '1.035', numericValue: 1.035, unit: '', refLow: 1.015, refHigh: 1.045, printedFlag: 'N', confidence: 'high' },
        { code: 'PRO', valueRaw: '2+', numericValue: null, unit: '', refLow: null, refHigh: null, printedFlag: 'H', confidence: 'high' },
        { code: 'KET', valueRaw: 'Negative', numericValue: null, unit: '', refLow: null, refHigh: null, printedFlag: 'N', confidence: 'high' },
      ],
    },
    check: ({ summary }) => {
      assert.match(summary, /urine protein is above range at 2\+/i);
      assert.match(summary, /• HIGH — PRO: 2\+/);
    },
  },
  {
    name: '12. Completely unreadable / dark photo',
    payload: {
      panelType: 'Unreadable', suggestedPanelName: 'Unreadable Printout', printedDate: null,
      unreadableNotes: ['Photo is too blurry and underexposed to read'], rows: [],
    },
    check: ({ verified, summary }) => {
      assert.equal(verified.rows.length, 0);
      assert.match(summary, /No readable parameters extracted/i);
    },
  },
  {
    name: '13. Unknown/custom analyzer parameter code above range',
    payload: {
      panelType: 'Other', suggestedPanelName: 'Custom Panel', printedDate: null, unreadableNotes: [],
      rows: [{ code: 'XYZ', valueRaw: '88', numericValue: 88, unit: 'IU/L', refLow: 10, refHigh: 40, printedFlag: 'H', confidence: 'high' }],
    },
    check: ({ summary }) => {
      assert.match(summary, /XYZ is above range at 88 IU\/L \(ref 10–40\)/);
      assert.match(summary, /• HIGH — XYZ: 88 IU\/L \(ref 10–40\)/);
    },
  },
];

for (const fixture of GOLDEN_CASES) {
  test(`Golden case ${fixture.name}`, () => {
    const out = runPipeline(fixture.payload);
    fixture.check(out);
    assert.ok(out.summary.includes(LAB_SUMMARY_FOOTER));
    assert.doesNotMatch(out.summary, /Within printed range:/i);
    // 14. Zero diagnostic/treatment language in the summary body (excluding the disclaimer footer itself)
    const body = out.summary.replace(LAB_SUMMARY_FOOTER, '');
    assert.doesNotMatch(body, DIAGNOSTIC_BAN_RE);
  });
}

test('Golden case 15. Serialized 25-row LabResult with aiSummary (no written metrics) stays well under 8 KB (Firestore 900 KB guard)', () => {
  const codes = [
    'WBC', 'NEU%', 'NEU#', 'LYM%', 'LYM#', 'MONO%', 'EOS%', 'RBC', 'HGB', 'HCT',
    'MCV', 'MCH', 'MCHC', 'RDW', 'PLT', 'MPV', 'BUN', 'CREA', 'PHOS', 'ALT',
    'AST', 'ALP', 'GGT', 'GLU', 'TP',
  ];
  const rows = codes.map((code, idx) => ({
    code,
    valueRaw: String(10 + idx),
    numericValue: 10 + idx,
    unit: 'U/L',
    refLow: 5,
    refHigh: idx % 5 === 0 ? 8 : 50,
    printedFlag: idx % 5 === 0 ? 'H' : 'N',
    confidence: 'high',
  }));
  const { summary, verified } = runPipeline({
    panelType: 'Mixed',
    suggestedPanelName: 'Comprehensive CBC & Chemistry',
    printedDate: '2026-12-25',
    unreadableNotes: [],
    rows,
  });
  const labRecord = {
    id: 'lab-25-rows',
    date: '12/25/2026',
    testName: verified.suggestedPanelName,
    imageUrl: 'clinics/clinic-1/patients/pat-1/lab-123.jpg',
    aiSummary: summary,
    aiSource: 'other-byok',
    aiReviewed: true,
    aiFlaggedCount: verified.flaggedCount,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(labRecord)).length;
  assert.ok(bytes < 8192, `Expected < 8192 bytes, got ${bytes}`);
  assert.doesNotMatch(summary.replace(LAB_SUMMARY_FOOTER, ''), DIAGNOSTIC_BAN_RE);
});
