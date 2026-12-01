import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { patientDossierHistory } = loadSource('../../components/PatientDossierActivity.tsx', {
  '@/lib/firebase': {}, '@/lib/imageStore': {},
});
const { indexPatientNames } = loadSource('../../lib/consultation-values.ts');
const milo = { id: 'milo-first', name: 'Fictional Milo' };
const otherMilo = { id: 'milo-second', name: ' fictional MILO ' };
const legacy = {
  id: 'legacy', patient: milo.name, date: '2026-11-20', type: 'Checkup',
  status: 'Completed', notes: 'Fictional Milo legacy clinical note',
};
const notes = history => Array.from(history.items, item => item.visit.notes);

test('duplicate fictional Milos never see the ambiguous legacy note in either dossier', () => {
  for (const patient of [milo, otherMilo]) {
    const history = patientDossierHistory(patient, [legacy], false, indexPatientNames([milo, otherMilo]));
    assert.deepEqual(notes(history), []);
    assert.equal(history.uncertain, true);
  }
});

test('an exact patient ID survives renames and a linked note cannot follow its name to another patient', () => {
  const exact = { ...legacy, id: 'exact', patientId: milo.id, patient: 'Former name', notes: 'Exact ID note' };
  const other = { ...legacy, id: 'other', patientId: otherMilo.id, notes: 'Other patient note' };
  const history = patientDossierHistory(milo, [exact, other], false, undefined);
  assert.deepEqual(notes(history), ['Exact ID note']);
  assert.equal(history.uncertain, false);
});

test('a normalized legacy name is attributable when exactly one patient in the complete clinic directory matches', () => {
  const history = patientDossierHistory(milo, [{ ...legacy, patient: ' FICTIONAL Milo ' }], false, indexPatientNames([milo]));
  assert.deepEqual(notes(history), ['Fictional Milo legacy clinical note']);
  assert.equal(history.uncertain, false);
});

test('an incomplete patient list with one visible Milo cannot establish a unique match', () => {
  const history = patientDossierHistory(milo, [legacy], false, undefined);
  assert.deepEqual(notes(history), []);
  assert.equal(history.uncertain, true);
});
