import assert from 'node:assert/strict';
import test from 'node:test';
import { React, act, deferred, domHarness, loadSource } from './helpers/tsx-harness.mjs';

test('a pending register lookup cannot navigate after leaving the Daybook', async () => {
  const app = domHarness();
  const lookup = deferred();
  const { DashboardHome } = loadSource('../../components/DashboardHome.tsx',
    { './DaybookIllustration': { DaybookIllustration: () => null } },
    { window: app.window, document: app.window.document });
  let opened = false;
  try {
    await act(() => app.root.render(React.createElement(DashboardHome, {
      patients: [], inventory: [], expiryToday: '2026-12-03',
      consultations: [{ id: 'v', patientId: 'P-1', patient: 'Sample', status: 'Completed', occurredAt: '2026-12-03T03:00:00Z' }],
      onOpenPatient: async (_id, stillOpen = () => true) => { await lookup.promise; opened = stillOpen(); },
    })));
    await act(() => app.window.document.querySelector('[aria-label="Visit register"] button').click());
    await act(() => app.root.render(null));
    await act(() => lookup.resolve());
    assert.equal(opened, false);
  } finally { await app.close(); }
});
