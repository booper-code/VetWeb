import test from 'node:test';
import assert from 'node:assert/strict';
import { React, act, domHarness, loadSource } from './helpers/tsx-harness.mjs';

test('the patient Overview names pending visit charges and does not imply collectible debt', async () => {
  const app = domHarness();
  const { PatientDossierOverview } = loadSource('../../components/PatientDossierActivity.tsx', {
    react: React,
    '@/lib/appointments': { subscribePatientBookings: async () => () => {} },
    '@/components/StoredImage': { StoredImage: () => null },
    '@/lib/imageStore': { openStoredImage: async () => {} },
    '@/components/ClinicalActivity': {
      visitDateLabel: () => 'Visit date', visitLabel: () => 'Consultation',
    },
  });
  const patient = {
    id: 'pet-1', name: 'Bella', ownerName: 'Fictional owner', ownerContact: '',
    species: 'Canine', breed: '', gender: 'Unknown', weight: 0, balance: 1500,
    admissionTypes: [], reason: '', status: 'Waiting',
  };
  try {
    await act(async () => app.root.render(React.createElement(PatientDossierOverview, {
      patient, historyItems: [], partialHistory: false, pending: [], partialPending: false,
      onOpen: () => {}, demoBookings: [], clinicId: 'demo-clinic', uid: 'demo-user',
      online: true, showAppointments: false,
    })));
    const text = app.window.document.body.textContent;
    assert.match(text, /Pending visit charges/);
    assert.doesNotMatch(text, /Billing attention/);
    assert.match(text, /No pending visit charges\./);
  } finally {
    await app.close();
  }
});
