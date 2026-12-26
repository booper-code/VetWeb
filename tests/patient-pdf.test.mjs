import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const { outputFiles: [bundle] } = await build({
  entryPoints: ['lib/pdf.ts'], bundle: true, packages: 'external',
  platform: 'node', format: 'cjs', write: false,
});
const pdfModule = { exports: {} };
new Function('require', 'module', 'exports', bundle.text)(createRequire(import.meta.url), pdfModule, pdfModule.exports);
const { exportPatientsPdf } = pdfModule.exports;

const pat = { id: 'A-1', name: 'Pat', species: 'Canine', breed: 'Fictional breed', gender: 'Unknown',
  weight: 1, ownerName: 'Fictional guardian', ownerContact: '', status: 'Confined', balance: 75.5 };
const visit = { id: 'legacy-visit', patient: 'Pat', date: '2026-11-20', type: 'Checkup', status: 'Completed' };

async function exportText(options) {
  const directory = await mkdtemp(join(tmpdir(), 'patient-pdf-'));
  const cwd = process.cwd();
  try {
    process.chdir(directory);
    await exportPatientsPdf({ clinicName: 'Fictional clinic', ...options });
    const [file] = await readdir(directory);
    const pdf = await readFile(file, 'latin1');
    assert.match(pdf, /^%PDF-/);
    const [summary, charts] = pdf.split('Patient charts');
    assert.ok(charts, 'the generated PDF contains chart pages');
    return { summary, charts };
  } finally {
    process.chdir(cwd);
    await rm(directory, { recursive: true, force: true });
  }
}

test('a partial patient PDF omits unlinked visits and keeps exact ID matches after a rename', async () => {
  const { summary, charts } = await exportText({
    patients: [pat], patientsLimited: true,
    consultations: [
      { ...visit, notes: 'Unlinked note for an omitted same-name patient' },
      { ...visit, id: 'linked-visit', patientId: pat.id, patient: 'Former name', notes: 'Renamed patient linked note' },
      { ...visit, id: 'omitted-visit', patientId: 'B-2', notes: 'Linked note for omitted patient' },
    ],
  });
  assert.match(summary, /Balances for loaded patient records only/);
  assert.match(summary, /Unverified opening balance.*PHP 75\.50/);
  assert.doesNotMatch(charts, /Unlinked note for an omitted|Linked note for omitted patient/);
  assert.match(charts, /Unlinked legacy visits were omitted/);
  assert.doesNotMatch(charts, /Consultation history includes loaded records only/);
  assert.equal(charts.match(/Renamed patient linked note/g)?.length, 1);
  assert.match(charts, /Pat · A-1[\s\S]*Renamed patient linked note/);
});

test('a complete patient PDF omits unlinked visits even when the current name is unique', async () => {
  const { summary, charts } = await exportText({
    patients: [pat, { ...pat, id: 'B-2' }, { ...pat, id: 'C-3', name: 'Unique patient' }],
    consultationsLimited: true,
    consultations: [
      { ...visit, notes: 'Ambiguous legacy note' },
      { ...visit, id: 'linked-b', patientId: 'B-2', notes: 'Exact ID note' },
      { ...visit, id: 'unique-legacy', patient: 'Unique patient', notes: 'Unique legacy note' },
    ],
  });
  assert.match(summary, /Balances for included patient records/);
  assert.match(charts, /Consultation history includes loaded records only/);
  assert.doesNotMatch(charts, /Ambiguous legacy note|Unique legacy note/);
  const [first, rest] = charts.split('Pat · B-2');
  const [second, third] = rest.split('Unique patient · C-3');
  assert.doesNotMatch(first, /Exact ID note|Unique legacy note/);
  assert.match(second, /Exact ID note/);
  assert.doesNotMatch(second, /Unique legacy note/);
  assert.doesNotMatch(third, /Exact ID note/);
});

test('patient PDF exports cleanly when a patient includes legacy lab metrics or new AI-extracted aiSummary without metrics', async () => {
  const labPatient = {
    ...pat,
    labResults: [
      {
        id: 'lab-legacy-1',
        date: '12/25/2026',
        testName: 'Complete Blood Count (Legacy)',
        metrics: {
          WBC: '22.4 10^9/L (Ref 6–17) [High]',
          RBC: '6.9 10^12/L (Ref 5.5–8.5) [Normal]',
        },
      },
      {
        id: 'lab-ai-1',
        date: '12/26/2026',
        testName: 'Complete Blood Count (CBC)',
        aiSummary: 'Complete Blood Count (CBC) — printed 12/26/2026 — 2 parameters extracted.\n\nThis CBC has 1 of 2 parameters outside the printed reference ranges.\n\nFlagged vs. printed range:\n• HIGH — WBC: 22.4 10^9/L (ref 6–17)',
        aiSource: 'other-byok',
        aiReviewed: true,
        aiFlaggedCount: 1,
      },
    ],
  };
  const { charts } = await exportText({
    patients: [labPatient],
    consultations: [],
  });
  assert.match(charts, /Pat · A-1/);
});
