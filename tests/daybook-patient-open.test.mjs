import assert from 'node:assert/strict';
import test from 'node:test';
import { React, act, deferred, domHarness, loadSource } from './helpers/tsx-harness.mjs';

test('a pending patient review lookup cannot navigate after leaving the Daybook', async () => {
  const app = domHarness();
  const lookup = deferred();
  const { DashboardHome } = loadSource('../../components/DashboardHome.tsx',
    {},
    { window: app.window, document: app.window.document });
  let opened = false;
  try {
    await act(() => app.root.render(React.createElement(DashboardHome, {
      patients: [], inventory: [], expiryToday: '2026-12-03',
      consultations: [],
      patientReviewItems: [{
        patientId: 'P-1', patientName: 'Sample', addedToday: true,
        paymentTotalMinor: 0, paymentCount: 0, chargeTotalMinor: 0, chargeCount: 0,
        latestAtMs: Date.parse('2026-12-03T03:00:00Z'),
      }],
      onOpenPatient: async (_id, stillOpen = () => true) => { await lookup.promise; opened = stillOpen(); },
    })));
    const openBtn = [...app.window.document.querySelectorAll('[aria-label="Things to review"] button')]
      .find(btn => btn.textContent?.trim() === 'Open patient');
    assert.ok(openBtn, 'Open patient button should be rendered in Things to review');
    await act(() => openBtn.click());
    await act(() => app.root.render(null));
    await act(() => lookup.resolve());
    assert.equal(opened, false);
  } finally { await app.close(); }
});
