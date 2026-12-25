'use client';

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, RotateCw, Sparkles } from 'lucide-react';
import type { LabResult } from '@/types';
import { extractLabPrintoutWithAI, hasSavedLabAIConfig } from '@/lib/lab-ai-client';
import { countFlaggedMetrics, rebuildSummaryFromMetrics } from '@/lib/lab-summary';

type LabImagePrepArgs = {
  rotateDegrees: 0 | 90 | 180 | 270;
  cropTopPercent: number;
};

export type LabPrintoutAIAssistProps = {
  clinicId: string;
  patientId: string;
  species: string;
  aiEnabled: boolean;
  online: boolean;
  hasImage: boolean;
  lab: LabResult;
  prepareImage: (options: LabImagePrepArgs) => Promise<{ base64: string; mimeType: string; bytes: number }>;
  getIdToken: () => Promise<string>;
  onApplyDraft: (updater: (prev: LabResult) => LabResult) => void;
  onBusyChange?: (busy: boolean) => void;
};

const CROP_OPTIONS = [
  { value: 0, label: 'No header crop (0%)' },
  { value: 10, label: 'Trim top 10% (header PII)' },
  { value: 15, label: 'Trim top 15% (header PII)' },
  { value: 20, label: 'Trim top 20% (header PII)' },
] as const;

export function LabPrintoutAIAssist({
  clinicId,
  patientId,
  species,
  aiEnabled,
  online,
  hasImage,
  lab,
  prepareImage,
  getIdToken,
  onApplyDraft,
  onBusyChange,
}: LabPrintoutAIAssistProps) {
  const id = useId();
  const isDemo = clinicId === 'demo-clinic';
  const configured = isDemo || hasSavedLabAIConfig();

  // Scope covers clinic, patient, lab record, current photo, and AI toggle so
  // removing/replacing a photo or toggling AI mid-flight immediately aborts.
  const scopeKey = `${clinicId}::${patientId}::${lab.id}::${lab.imageUrl ?? ''}::${aiEnabled ? '1' : '0'}`;
  const draftKey = `${clinicId}::${patientId}::${lab.id}`;
  const metricsKey = useMemo(() => JSON.stringify(lab.metrics ?? {}), [lab.metrics]);

  // Scope transient state to scopeKey/draftKey so switching scope without unmount never leaks stale UI.
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ scope: string; message: string } | null>(null);
  const [rotateDegrees, setRotateDegrees] = useState<0 | 90 | 180 | 270>(0);
  const [cropTopPercent, setCropTopPercent] = useState<number>(0);
  const [notesState, setNotesState] = useState<{ draft: string; notes: string[] }>({ draft: draftKey, notes: [] });
  const [manualLock, setManualLock] = useState<{ draft: string; metricsKey: string } | null>(() =>
    lab.aiReviewed ? { draft: draftKey, metricsKey } : null,
  );

  const busy = busyScope === scopeKey;
  const error = errorState?.scope === scopeKey ? errorState.message : '';
  const unreadableNotes = useMemo(
    () => (notesState.draft === draftKey ? notesState.notes : []),
    [notesState, draftKey],
  );
  const activeManualLockKey = manualLock?.draft === draftKey
    ? manualLock.metricsKey
    : (lab.aiReviewed ? metricsKey : null);
  const summaryStale = activeManualLockKey !== null && (
    activeManualLockKey !== metricsKey || !(lab.aiSummary ?? '').trim()
  );

  const abortRef = useRef<AbortController | null>(null);
  const scopeRef = useRef(scopeKey);
  const lastSyncRef = useRef<{ draft: string; metricsKey: string }>({ draft: draftKey, metricsKey });

  const notifyBusy = useEffectEvent((nextBusy: boolean) => {
    onBusyChange?.(nextBusy);
  });

  const syncSummaryFromRows = useEffectEvent((nextSummary: string, flaggedCount: number) => {
    onApplyDraft(prev => ({ ...prev, aiSummary: nextSummary, aiFlaggedCount: flaggedCount }));
  });

  // Abort any in-flight request whenever scope changes (including photo swap or aiEnabled flip) or on unmount.
  useEffect(() => {
    scopeRef.current = scopeKey;
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      notifyBusy(false);
    };
  }, [scopeKey]);

  // Live-sync summary & flagged count offline when staff edit rows, while protecting manual or saved-reviewed summaries.
  useEffect(() => {
    if (lastSyncRef.current.draft !== draftKey) {
      lastSyncRef.current = { draft: draftKey, metricsKey };
      return;
    }
    if (metricsKey === lastSyncRef.current.metricsKey) return;
    lastSyncRef.current = { draft: draftKey, metricsKey };
    if (lab.aiSummary === undefined && !lab.aiSource) return;
    if (activeManualLockKey !== null) return;

    const nextSummary = rebuildSummaryFromMetrics(lab.testName, lab.metrics ?? {}, unreadableNotes);
    const nextFlagged = countFlaggedMetrics(lab.metrics);
    if (nextSummary !== lab.aiSummary || nextFlagged !== lab.aiFlaggedCount) {
      syncSummaryFromRows(nextSummary, nextFlagged);
    }
  }, [draftKey, metricsKey, lab.aiSummary, lab.aiSource, lab.aiFlaggedCount, lab.metrics, lab.testName, activeManualLockKey, unreadableNotes]);

  if (!aiEnabled) return null;

  if (!configured) {
    return (
      <div className="rounded-xl border border-outline-soft bg-panel-subtle p-3 text-xs text-content-secondary">
        <p className="font-semibold text-content-heading flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-brand-text" aria-hidden="true" />
          AI Printout Reader available
        </p>
        <p className="mt-1">
          Save your DeepSeek (or other provider) API key in <strong>Clinic Setup</strong> to read uploaded lab printouts into draft rows and summaries. Manual entry works as usual.
        </p>
      </div>
    );
  }

  async function runExtraction() {
    if (busy || !hasImage) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const expectedScope = scopeKey;
    const isCurrent = () =>
      abortRef.current === controller
      && !controller.signal.aborted
      && scopeRef.current === expectedScope;

    setBusyScope(expectedScope);
    setErrorState(null);
    onBusyChange?.(true);

    try {
      const prepared = await prepareImage({ rotateDegrees, cropTopPercent });
      if (!isCurrent()) return;

      const outcome = await extractLabPrintoutWithAI({
        clinicId,
        species,
        imageBase64: prepared.base64,
        mimeType: prepared.mimeType,
        getIdToken,
        signal: controller.signal,
      });

      if (!isCurrent()) return;

      if (outcome.kind === 'error') {
        setErrorState({ scope: expectedScope, message: outcome.message });
        return;
      }

      setNotesState({ draft: draftKey, notes: outcome.verified.unreadableNotes });
      setManualLock(null);
      lastSyncRef.current = { draft: draftKey, metricsKey: JSON.stringify(outcome.metrics) };

      onApplyDraft(prev => {
        const isDefaultName = !prev.testName.trim() || prev.testName.trim() === 'New Diagnostic Panel';
        const nextName = isDefaultName && outcome.verified.suggestedPanelName
          ? outcome.verified.suggestedPanelName
          : prev.testName;
        const nextDate = !prev.date.trim() && outcome.verified.printedDate
          ? outcome.verified.printedDate
          : prev.date;
        return {
          ...prev,
          testName: nextName,
          date: nextDate,
          metrics: outcome.metrics,
          aiSummary: outcome.summary,
          aiSource: outcome.source,
          aiReviewed: false,
          aiFlaggedCount: outcome.verified.flaggedCount,
        };
      });
    } catch (err) {
      if (isCurrent()) {
        setErrorState({
          scope: expectedScope,
          message: err instanceof Error ? err.message : 'Could not prepare the lab printout photo for AI.',
        });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusyScope(prev => (prev === expectedScope ? null : prev));
        onBusyChange?.(false);
      }
    }
  }

  function cancelExtraction() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusyScope(null);
    onBusyChange?.(false);
  }

  function refreshSummaryFromRows() {
    const nextSummary = rebuildSummaryFromMetrics(lab.testName, lab.metrics ?? {}, unreadableNotes);
    const nextFlagged = countFlaggedMetrics(lab.metrics);
    setManualLock(null);
    lastSyncRef.current = { draft: draftKey, metricsKey };
    onApplyDraft(prev => ({ ...prev, aiSummary: nextSummary, aiFlaggedCount: nextFlagged }));
  }

  const showSummaryPanel = lab.aiSummary !== undefined || Boolean(lab.aiSource);
  const offlineBlocked = !isDemo && !online;

  return (
    <div className="space-y-3 rounded-xl border border-feature-stroke bg-feature-wash/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-feature-icon" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-feature-text-max">
            AI Printout Reader {isDemo ? '(Offline Demo)' : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasImage && !busy && (
            <>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                title="Rotate photo before AI reads it"
                onClick={() => setRotateDegrees(prev => ((prev + 90) % 360) as 0 | 90 | 180 | 270)}
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                Rotate {rotateDegrees ? `${rotateDegrees}°` : ''}
              </button>
              <label className="sr-only" htmlFor={`${id}-crop`}>Trim top header PII</label>
              <select
                id={`${id}-crop`}
                className="vc-input !py-1 !text-xs"
                value={cropTopPercent}
                onChange={e => setCropTopPercent(Number(e.target.value))}
              >
                {CROP_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </>
          )}

          {busy ? (
            <button type="button" className="vc-btn vc-btn-sm" onClick={cancelExtraction}>
              Cancel read
            </button>
          ) : (
            <button
              type="button"
              data-action="read-printout"
              className="vc-btn vc-btn-sm vc-btn-primary"
              disabled={!hasImage || offlineBlocked}
              onClick={() => void runExtraction()}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {showSummaryPanel ? 'Re-read printout' : 'Read printout with AI'}
            </button>
          )}
        </div>
      </div>

      <p className="text-[11px] text-content-secondary">
        {isDemo
          ? 'Offline demo mode: inserts a fictional CBC sample only. No image leaves your browser.'
          : 'Sends only this lab image and pet species to your configured AI provider. Owner contact details are not sent.'}
      </p>

      {offlineBlocked && (
        <p role="status" className="text-xs font-medium text-warning-text-deep">
          Reconnect to read printout with AI; manual entry still works.
        </p>
      )}

      {busy && (
        <p role="status" className="flex items-center gap-2 text-xs font-semibold text-feature-text-max">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Reading machine printout and verifying ranges…
        </p>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-danger-stroke bg-danger-wash p-2 text-xs text-danger-text-deep">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {showSummaryPanel && (
        <div className="space-y-2 border-t border-feature-stroke/60 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-md border border-warning-stroke bg-warning-wash px-2 py-0.5 text-[11px] font-bold text-warning-text-deep">
              {lab.aiReviewed ? 'Staff-verified AI readout' : 'AI Draft — verify highlighted values against the photo before saving'}
            </span>
            {summaryStale && (
              <button
                type="button"
                data-action="refresh-summary"
                className="vc-btn vc-btn-sm"
                onClick={refreshSummaryFromRows}
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Refresh summary from rows
              </button>
            )}
          </div>

          <label className="vc-label">
            AI Printout Summary (Editable · Non-Diagnostic)
            <textarea
              aria-label="AI Printout Summary"
              rows={5}
              className="vc-input w-full font-mono text-xs leading-relaxed"
              value={lab.aiSummary ?? ''}
              onChange={e => {
                setManualLock({ draft: draftKey, metricsKey });
                const next = e.target.value;
                onApplyDraft(prev => ({ ...prev, aiSummary: next }));
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
}
