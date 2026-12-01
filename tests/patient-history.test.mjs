import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { patientDossierHistory } = loadSource('../../components/PatientDossierActivity.tsx', {
  '@/lib/firebase': {}, '@/lib/imageStore': {},
});
const milo = { id: 'milo-first', name: 'Fictional Milo' };
const otherMilo = { id: 'milo-second', name: ' fictional MILO ' };
const legacy = {
  id: 'legacy', patient: milo.name, date: '2026-11-20', type: 'Checkup',
  status: 'Completed', notes: 'Fictional Milo legacy clinical note',
};
const notes = history => Array.from(history.items, item => item.visit.notes);

test('duplicate fictional Milos never see the ambiguous legacy note in either dossier', () => {
  for (const patient of [milo, otherMilo]) {
    const history = patientDossierHistory(patient, [legacy]);
    assert.deepEqual(notes(history), []);
  }
});

test('an exact patient ID survives renames and a linked note cannot follow its name to another patient', () => {
  const exact = { ...legacy, id: 'exact', patientId: milo.id, patient: 'Former name', notes: 'Exact ID note' };
  const other = { ...legacy, id: 'other', patientId: otherMilo.id, notes: 'Other patient note' };
  const history = patientDossierHistory(milo, [exact, other]);
  assert.deepEqual(notes(history), ['Exact ID note']);
});

test('a reused name does not transfer a legacy note to the sole current Milo', () => {
  const renamed = { ...milo, name: 'Former Milo' };
  const replacement = { ...otherMilo, name: milo.name };
  const linked = { ...legacy, patientId: milo.id, notes: 'Linked original note' };
  assert.deepEqual(notes(patientDossierHistory(replacement, [legacy, linked])), []);
  assert.deepEqual(notes(patientDossierHistory(renamed, [legacy, linked])), ['Linked original note']);
});
