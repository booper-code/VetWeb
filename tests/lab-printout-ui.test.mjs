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
      '@/lib/lab-summary': {
        rebuildSummaryFromMetrics: () => '',
      },
    }, { window: harness.window, document: harness.window.document, AbortController });

    await act(() => {
      harness.root.render(React.createElement(LabPrintoutAIAssist, {
        clinicId: 'clinic-1',
        patientId: 'pat-1',
        species: 'Canine',
        aiEnabled: false,
        online: true,
        hasImage: true,
        lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel', metrics: {} },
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
        lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel', metrics: {} },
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

test('LabPrintoutAIAssist shows privacy disclosure, populates AI draft without auto-saving, and protects manual summary edits (Review Focus #4)', async () => {
  const harness = domHarness();
  try {
    const appliedDrafts = [];
    const { LabPrintoutAIAssist } = loadSource('../../components/LabPrintoutAIAssist.tsx', {
      '@/lib/lab-ai-client': {
        hasSavedLabAIConfig: () => true,
        extractLabPrintoutWithAI: async () => ({
          kind: 'ok',
          source: 'deepseek',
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
          metrics: { WBC: '22.4 10^9/L (Ref 6–17) [High]' },
          summary: 'Complete Blood Count (CBC) · 1 parameter extracted\nFlagged vs. printed range:\n• WBC: 22.4 10^9/L (Ref 6–17, High) — white blood cell marker\nNeeds manual check:\n• Blurry footer\nAI-extracted readout from uploaded printout — not a diagnosis or treatment recommendation. Vet review required.',
        }),
      },
      '@/lib/lab-summary': loadSource('../../lib/lab-summary.ts'),
    }, { window: harness.window, document: harness.window.document, AbortController });

    let currentLab = { id: 'lab-1', date: '', testName: 'New Diagnostic Panel', metrics: {} };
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
    }));

    await act(() => { renderAssist(); });
    assert.match(harness.window.document.body.textContent, /Owner contact details are not sent/i);

    const readBtn = harness.window.document.querySelector('button[data-action="read-printout"]');
    assert.ok(readBtn);
    await act(async () => { readBtn.click(); });

    assert.equal(appliedDrafts.length, 1);
    assert.equal(currentLab.testName, 'Complete Blood Count (CBC)');
    assert.equal(currentLab.date, '2026-12-20');
    assert.equal(currentLab.aiSource, 'deepseek');
    assert.equal(currentLab.aiReviewed, false);
    assert.match(harness.window.document.body.textContent, /AI Draft — verify/i);

    // Vet manually edits the AI summary textarea
    const textarea = harness.window.document.querySelector('textarea[aria-label="AI Printout Summary"]');
    assert.ok(textarea);
    const nativeSetter = Object.getOwnPropertyDescriptor(harness.window.HTMLTextAreaElement.prototype, 'value').set;
    await act(() => {
      nativeSetter.call(textarea, 'Vet custom verified summary');
      textarea.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
    });
    assert.equal(currentLab.aiSummary, 'Vet custom verified summary');

    // Now metric row changes externally -> must NOT clobber vet's manual summary, should show Refresh button
    currentLab = { ...currentLab, metrics: { WBC: '10.0 10^9/L (Ref 6–17) [Normal]' } };
    await act(() => { renderAssist(); });
    assert.equal(currentLab.aiSummary, 'Vet custom verified summary');
    const refreshBtn = harness.window.document.querySelector('button[data-action="refresh-summary"]');
    assert.ok(refreshBtn);
    await act(() => { refreshBtn.click(); });
    assert.match(currentLab.aiSummary, /Within printed range: 1 parameter \(WBC\)/);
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
      lab: { id: 'lab-1', date: '12/25/2026', testName: 'New Diagnostic Panel', metrics: {} },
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
        source: 'deepseek',
        verified: { panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, rows: [], unreadableNotes: [], flaggedCount: 0, reviewCount: 0 },
        metrics: { WBC: '22.4 [High]' },
        summary: 'Late result',
      });
    });
    assert.equal(applied, 0);
  } finally {
    await harness.close();
  }
});

test('DossierLabCard renders saved aiSummary with AI-assisted verified label', async () => {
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
          metrics: { WBC: '22.4 10^9/L (Ref 6–17) [High]' },
          aiSummary: 'Complete Blood Count (CBC) · 1 parameter extracted',
          aiSource: 'deepseek',
          aiReviewed: true,
          aiFlaggedCount: 1,
        },
      }));
    });
    const text = harness.window.document.body.textContent;
    assert.match(text, /AI-assisted readout · Staff verified/i);
    assert.match(text, /Complete Blood Count \(CBC\) · 1 parameter extracted/);
  } finally {
    await harness.close();
  }
});
