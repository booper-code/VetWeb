import test from 'node:test';
import assert from 'node:assert/strict';
import { React, act, deferred, domHarness, loadSource } from './helpers/tsx-harness.mjs';

test('prepareLabImageForAI rejects invalid cropTopPercent without throwing unhandled errors (Review Focus #5)', async () => {
  const { prepareLabImageForAI } = loadSource('../../lib/images.ts');
  const dummyBlob = new Blob(['fake'], { type: 'image/jpeg' });
  await assert.rejects(
    () => prepareLabImageForAI(dummyBlob, { cropTopPercent: 55 }),
    /crop/i,
  );
  await assert.rejects(
    () => prepareLabImageForAI(dummyBlob, { cropTopPercent: -5 }),
    /crop/i,
  );
});

test('LabPrintoutAIAssist stays hidden when aiEnabled is false or no BYOK key saved', async () => {
  const harness = domHarness();
  try {
    const { LabPrintoutAIAssist } = loadSource('../../components/LabPrintoutAIAssist.tsx', {
      '@/lib/lab-ai-client': {
        hasSavedLabAIConfig: () => false,
        extractLabPrintoutWithAI: async () => { throw new Error('should not run'); },
      },
      '@/lib/lab-summary': loadSource('../../lib/lab-summary.ts'),
    }, { window: harness.window, document: harness.window.document, AbortController });

    await act(() => {
      harness.root.render(React.createElement(LabPrintoutAIAssist, {
        clinicId: 'clinic-1',
        patientId: 'pat-1',
        species: 'Canine',
        aiEnabled: false,
        online: true,
        hasImage: true,
        lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel' },
        prepareImage: async () => ({ base64: 'AA==', mimeType: 'image/jpeg', bytes: 2 }),
        getIdToken: async () => 'tok',
        onApplyDraft: () => {},
        onBusyChange: () => {},
      }));
    });
    assert.equal(harness.window.document.body.textContent.trim(), '');

    // Enabled clinic but no saved key on browser -> shows gentle Clinic Setup note, no extraction button
    await act(() => {
      harness.root.render(React.createElement(LabPrintoutAIAssist, {
        clinicId: 'clinic-1',
        patientId: 'pat-1',
        species: 'Canine',
        aiEnabled: true,
        online: true,
        hasImage: true,
        lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel' },
        prepareImage: async () => ({ base64: 'AA==', mimeType: 'image/jpeg', bytes: 2 }),
        getIdToken: async () => 'tok',
        onApplyDraft: () => {},
        onBusyChange: () => {},
      }));
    });
    assert.match(harness.window.document.body.textContent, /Clinic Setup/i);
    assert.equal(harness.window.document.querySelector('button[data-action="read-printout"]'), null);
  } finally {
    await harness.close();
  }
});

test('LabPrintoutAIAssist shows updated privacy disclosure, omits LabResult.metrics, keeps summary editable/clearable, and emits rotate/crop prep changes', async () => {
  const harness = domHarness();
  try {
    const appliedDrafts = [];
    const prepUpdates = [];
    const { LabPrintoutAIAssist } = loadSource('../../components/LabPrintoutAIAssist.tsx', {
      '@/lib/lab-ai-client': {
        hasSavedLabAIConfig: () => true,
        extractLabPrintoutWithAI: async () => ({
          kind: 'ok',
          source: 'other-byok',
          verified: {
            panelType: 'CBC',
            suggestedPanelName: 'Complete Blood Count (CBC)',
            printedDate: '2026-12-20',
            rows: [
              { code: 'WBC', canonicalCode: 'WBC', displayKey: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', computedFlag: 'H', effectiveFlag: 'H', confidence: 'high', needsReview: false, reviewReasons: [] },
            ],
            unreadableNotes: ['Blurry footer'],
            flaggedCount: 1,
            reviewCount: 0,
          },
          summary: 'Complete Blood Count (CBC) — printed 2026-12-20 — 1 parameter extracted.\n\nThis CBC has 1 of 1 parameter outside the printed reference range.\n\nFlagged vs. printed range:\n• HIGH — WBC: 22.4 10^9/L (ref 6–17)\n\nAI-extracted readout from the uploaded printout — not a diagnosis or treatment recommendation. Confirm highlighted values against the photo before saving.',
        }),
      },
      '@/lib/lab-summary': loadSource('../../lib/lab-summary.ts'),
    }, { window: harness.window, document: harness.window.document, AbortController });

    let currentLab = { id: 'lab-1', date: '', testName: 'New Diagnostic Panel' };
    const renderAssist = () => harness.root.render(React.createElement(LabPrintoutAIAssist, {
      clinicId: 'clinic-1',
      patientId: 'pat-1',
      species: 'Canine',
      aiEnabled: true,
      online: true,
      hasImage: true,
      lab: currentLab,
      prepareImage: async () => ({ base64: 'AA==', mimeType: 'image/jpeg', bytes: 2 }),
      getIdToken: async () => 'tok',
      onApplyDraft: (updater) => {
        currentLab = updater(currentLab);
        appliedDrafts.push(currentLab);
        renderAssist();
      },
      onBusyChange: () => {},
      onImagePrepChange: (prep) => prepUpdates.push(prep),
    }));

    await act(() => { renderAssist(); });
    const privacyText = harness.window.document.body.textContent;
    assert.doesNotMatch(privacyText, /Owner contact details are not sent/i);
    assert.match(privacyText, /selected image crop and pet species/i);
    assert.match(privacyText, /Trim top header PII/i);

    // Rotate & crop controls emit prep updates for live thumbnail preview
    const rotateBtn = Array.from(harness.window.document.querySelectorAll('button')).find(b => /Rotate/i.test(b.textContent ?? ''));
    assert.ok(rotateBtn);
    await act(() => { rotateBtn.click(); });
    const cropSelect = harness.window.document.querySelector('select');
    assert.ok(cropSelect);
    await act(() => {
      cropSelect.value = '15';
      cropSelect.dispatchEvent(new harness.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual({ ...prepUpdates.at(-1) }, { rotateDegrees: 90, cropTopPercent: 15 });

    const readBtn = harness.window.document.querySelector('button[data-action="read-printout"]');
    assert.ok(readBtn);
    await act(async () => { readBtn.click(); });

    assert.equal(appliedDrafts.length, 1);
    assert.equal(currentLab.testName, 'Complete Blood Count (CBC)');
    assert.equal(currentLab.date, '2026-12-20');
    assert.equal(currentLab.aiSource, 'other-byok');
    assert.equal(currentLab.aiReviewed, false);
    assert.equal(currentLab.aiFlaggedCount, 1);
    assert.equal(currentLab.metrics, undefined);
    assert.equal(harness.window.document.querySelector('button[data-action="refresh-summary"]'), null);
    assert.match(harness.window.document.body.textContent, /AI Draft — verify/i);

    // Vet manually edits and clears the AI summary textarea without unmounting it
    const textarea = harness.window.document.querySelector('textarea[aria-label="AI Printout Summary"]');
    assert.ok(textarea);
    const nativeSetter = Object.getOwnPropertyDescriptor(harness.window.HTMLTextAreaElement.prototype, 'value').set;
    await act(() => {
      nativeSetter.call(textarea, 'Vet custom verified summary');
      textarea.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
    });
    assert.equal(currentLab.aiSummary, 'Vet custom verified summary');

    await act(() => {
      nativeSetter.call(textarea, '');
      textarea.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
    });
    assert.equal(currentLab.aiSummary, '');
    assert.ok(harness.window.document.querySelector('textarea[aria-label="AI Printout Summary"]'));
  } finally {
    await harness.close();
  }
});

test('switching patientId mid-request aborts in-flight extraction and ignores late result (Review Focus #3)', async () => {
  const harness = domHarness();
  try {
    const pending = deferred();
    let aborted = false;
    let applied = 0;

    const { LabPrintoutAIAssist } = loadSource('../../components/LabPrintoutAIAssist.tsx', {
      '@/lib/lab-ai-client': {
        hasSavedLabAIConfig: () => true,
        extractLabPrintoutWithAI: async ({ signal }) => {
          signal.addEventListener('abort', () => { aborted = true; });
          return pending.promise;
        },
      },
      '@/lib/lab-summary': loadSource('../../lib/lab-summary.ts'),
    }, { window: harness.window, document: harness.window.document, AbortController });

    const renderWithPatient = (patientId) => harness.root.render(React.createElement(LabPrintoutAIAssist, {
      clinicId: 'clinic-1',
      patientId,
      species: 'Canine',
      aiEnabled: true,
      online: true,
      hasImage: true,
      lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel' },
      prepareImage: async () => ({ base64: 'AA==', mimeType: 'image/jpeg', bytes: 2 }),
      getIdToken: async () => 'tok',
      onApplyDraft: () => { applied++; },
      onBusyChange: () => {},
    }));

    await act(() => { renderWithPatient('pat-1'); });
    const readBtn = harness.window.document.querySelector('button[data-action="read-printout"]');
    await act(async () => { readBtn.click(); });

    // Switch patient before promise resolves
    await act(() => { renderWithPatient('pat-2'); });
    assert.equal(aborted, true);

    await act(async () => {
      pending.resolve({
        kind: 'ok',
        source: 'other-byok',
        verified: { panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, rows: [], unreadableNotes: [], flaggedCount: 0, reviewCount: 0 },
        summary: 'Late result',
      });
    });
    assert.equal(applied, 0);
  } finally {
    await harness.close();
  }
});

test('DossierLabCard renders saved aiSummary and loads legacy records with metrics without rendering a metrics grid', async () => {
  const harness = domHarness();
  try {
    const { DossierLabCard } = loadSource('../../components/PatientDossierActivity.tsx', {
      '@/lib/appointments': { subscribePatientBookings: async () => () => {} },
      '@/lib/imageStore': { openStoredImage: async () => {} },
      '@/components/StoredImage': { StoredImage: () => null },
      '@/components/ClinicalActivity': { visitDateLabel: () => '', visitLabel: () => '' },
    }, { window: harness.window, document: harness.window.document, AbortController });

    await act(() => {
      harness.root.render(React.createElement(DossierLabCard, {
        id: 'dossier-lab-0',
        triggerToast: () => {},
        lab: {
          id: 'lab-1',
          date: '12/25/2026',
          testName: 'Complete Blood Count (CBC)',
          metrics: { LEGACY_METRIC: '22.4 10^9/L (Ref 6–17) [High]' },
          aiSummary: 'Complete Blood Count (CBC) — printed 12/25/2026 — 1 parameter extracted.',
          aiSource: 'other-byok',
          aiReviewed: true,
          aiFlaggedCount: 1,
        },
      }));
    });
    const text = harness.window.document.body.textContent;
    assert.match(text, /AI-assisted readout · Staff verified/i);
    assert.match(text, /Complete Blood Count \(CBC\) — printed 12\/25\/2026 — 1 parameter extracted\./);
    assert.equal(harness.window.document.querySelector('dl'), null);
    assert.doesNotMatch(text, /LEGACY_METRIC/);
  } finally {
    await harness.close();
  }
});

test('removing or replacing image mid-flight aborts extraction and clears busy state on scope change (Review Findings #1 & #2)', async () => {
  const harness = domHarness();
  try {
    const pending = deferred();
    let aborted = false;
    let applied = 0;

    const { LabPrintoutAIAssist } = loadSource('../../components/LabPrintoutAIAssist.tsx', {
      '@/lib/lab-ai-client': {
        hasSavedLabAIConfig: () => true,
        extractLabPrintoutWithAI: async ({ signal }) => {
          signal.addEventListener('abort', () => { aborted = true; });
          return pending.promise;
        },
      },
      '@/lib/lab-summary': loadSource('../../lib/lab-summary.ts'),
    }, { window: harness.window, document: harness.window.document, AbortController });

    const renderWithImage = (imageUrl) => harness.root.render(React.createElement(LabPrintoutAIAssist, {
      clinicId: 'clinic-1',
      patientId: 'pat-1',
      species: 'Canine',
      aiEnabled: true,
      online: true,
      hasImage: Boolean(imageUrl),
      lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel', imageUrl },
      prepareImage: async () => ({ base64: 'AA==', mimeType: 'image/jpeg', bytes: 2 }),
      getIdToken: async () => 'tok',
      onApplyDraft: () => { applied++; },
      onBusyChange: () => {},
    }));

    await act(() => { renderWithImage('clinics/c1/wrong-photo.jpg'); });
    const readBtn = harness.window.document.querySelector('button[data-action="read-printout"]');
    await act(async () => { readBtn.click(); });

    // User removes wrong photo and uploads right photo while first request is still in-flight
    await act(() => { renderWithImage('clinics/c1/right-photo.jpg'); });
    assert.equal(aborted, true);
    // Busy spinner must NOT stay stuck on the new photo
    assert.ok(harness.window.document.querySelector('button[data-action="read-printout"]'));

    await act(async () => {
      pending.resolve({
        kind: 'ok',
        source: 'other-byok',
        verified: { panelType: 'CBC', suggestedPanelName: 'Wrong Pet CBC', printedDate: null, rows: [], unreadableNotes: [], flaggedCount: 1, reviewCount: 0 },
        summary: 'Wrong pet summary',
      });
    });
    assert.equal(applied, 0);
  } finally {
    await harness.close();
  }
});
