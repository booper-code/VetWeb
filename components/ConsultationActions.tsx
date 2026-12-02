"use client";

import { useRef, useState } from 'react';
import type { Consultation, ConsultationChange, PatientRecord } from '@/types';
import { formatBillingAmount } from '@/lib/billing-values';
import { CONSULTATION_TYPES, consultationChangeError } from '@/lib/consultation-values';
import { canPostVisitCharge } from '@/lib/visit-billing-values';

export function ConsultationActions({ visit, patient, onChangeVisit, billingOnly = false, onReviewBilling, onOpenBilling, onReturnStock }: {
  visit: Consultation;
  patient: PatientRecord;
  onChangeVisit?: (visit: Consultation, change: ConsultationChange) => Promise<boolean>;
  billingOnly?: boolean;
  onReviewBilling?: () => void;
  onOpenBilling?: () => void;
  onReturnStock?: (visit: Consultation) => Promise<boolean>;
}) {
  const [reviewedVisit, setReviewedVisit] = useState<Consultation | null>(null);
  const [mode, setMode] = useState<'billing' | 'waive' | 'correct' | 'return' | null>(null);
  const [type, setType] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const quote = visit.visitBilling;
  const pending = quote?.status === 'pending';
  const posted = quote?.status === 'posted';
  const ready = canPostVisitCharge(patient.billing, patient.legacyBillingBalance === undefined ? patient.balance : patient.legacyBillingBalance);
  const withinOpening = patient.billing?.cutoffKind === 'reviewed' && Date.parse(visit.occurredAt ?? '') <= patient.billing.cutoffMs;
  const editable = !!onChangeVisit && visit.status === 'Completed' && !!visit.patientId;
  const amount = quote ? formatBillingAmount(quote.amountMinor) : '';
  const stale = reviewedVisit && reviewedVisit.revision !== visit.revision;

  function open(next: 'billing' | 'correct' | 'return') {
    setReviewedVisit(visit);
    setType(visit.type);
    setNotes(visit.notes);
    setReason('');
    setError('');
    setMode(next);
  }

  async function submit(change?: ConsultationChange) {
    if (!reviewedVisit || inFlight.current || stale) return;
    const error = change ? consultationChangeError(reviewedVisit, change) : '';
    if (error) {
      setError(error);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = change ? await onChangeVisit?.(reviewedVisit, change) : await onReturnStock?.(reviewedVisit);
      if (saved) setMode(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The change was not confirmed. Try again.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  if (!quote && !editable) return null;
  return (
    <div className="mt-3 space-y-2">
      {quote && <p className="text-xs font-semibold text-content-copy">
        {quote.status === 'waived' ? `Closed without charging · ${quote.reason}`
          : `${pending ? 'Billing pending' : 'Charge originally posted'} · ${amount}`}
      </p>}
      {posted && onOpenBilling && <button type="button" className="vc-btn vc-btn-sm" onClick={onOpenBilling}>View billing</button>}
      {!billingOnly && visit.stockReturnedAt && <p className="text-xs text-content-copy">Physical stock return recorded.</p>}
      {editable && !mode && <div className="flex flex-wrap items-center gap-2">
        {pending && <button type="button" className="vc-btn vc-btn-primary" onClick={onReviewBilling ?? (() => open('billing'))}>Review billing</button>}
        {!billingOnly && <button type="button" className="vc-btn vc-btn-sm" onClick={() => open('correct')}>Correct visit</button>}
        {!billingOnly && onReturnStock && !!visit.stockMoves?.length && !visit.stockReturnedAt &&
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => open('return')}>Return visit stock</button>}
      </div>}
      {editable && mode && (
        <fieldset disabled={saving} className="min-w-0 space-y-3 rounded-lg border border-outline-soft bg-panel-subtle p-3">
          <legend className="sr-only">{mode === 'correct' ? 'Correct visit details' : mode === 'return' ? 'Confirm physical return' : 'Review pending visit charge'}</legend>
          {mode === 'correct' ? <>
            <p className="text-xs text-content-hint">Correct the visit type or notes here. Use the notes to clarify any misrecorded item. This keeps the original stock and billing entries intact.</p>
            <label className="vc-label">Corrected visit type
              <select className="vc-input" value={type} onChange={event => setType(event.target.value)}>
                {!CONSULTATION_TYPES.some(option => option === type) && <option value={type}>{type}</option>}
                {CONSULTATION_TYPES.map(option => <option key={option}>{option}</option>)}
              </select>
            </label>
            <label className="vc-label">Corrected clinical notes
              <textarea className="vc-input" value={notes} maxLength={5000} onChange={event => setNotes(event.target.value)} />
            </label>
          </> : mode === 'return' ? <p className="text-sm">Confirm that all stock dispensed during this visit was physically returned. This does not change billing.</p> : <>
            <p className="text-xs font-semibold text-content-copy">{amount} at the saved visit prices</p>
            <ul className="text-xs text-content-copy">
              {quote?.lines.map(line => <li key={line.itemCode}>{line.itemName} × {line.quantity}</li>)}
            </ul>
            {!ready && <p className="text-xs text-content-hint">Verify the opening balance in Patient billing when you’re ready to post this charge.</p>}
            {withinOpening && <p className="text-xs text-warning-text">The opening balance may already include this visit. Check your source before posting.</p>}
          </>}
          {(mode === 'correct' || mode === 'waive') && <label className="vc-label">{mode === 'correct' ? 'Reason for correction' : 'Reason for closing without a charge'}
            <textarea className="vc-input" value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
          </label>}
          {(error || stale) && <p role="alert" className="text-xs text-danger-text">
            {stale ? 'This visit changed. Close this review and reopen it to see the latest details.' : error}
          </p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="vc-btn" onClick={() => setMode(null)}>Close</button>
            {mode === 'billing' && <>
              <button type="button" className="vc-btn" disabled={!!stale}
                onClick={() => setMode('waive')}>Close without charging</button>
              <button type="button" className="vc-btn vc-btn-primary" disabled={!ready || !!stale}
                onClick={() => void submit({ kind: 'post-charge', expectedPatientRevision: patient.revision ?? 0 })}>Post {amount} charge</button>
            </>}
            {mode === 'waive' && <button type="button" className="vc-btn vc-btn-primary" disabled={!!stale}
              onClick={() => void submit({ kind: 'waive-charge', reason })}>Confirm no charge</button>}
            {mode === 'correct' && <button type="button" className="vc-btn vc-btn-primary" disabled={!!stale}
              onClick={() => void submit({ kind: 'correct', type, notes, reason })}>Save correction</button>}
            {mode === 'return' && <button type="button" className="vc-btn vc-btn-primary" disabled={!!stale}
              onClick={() => void submit()}>Confirm physical return</button>}
          </div>
        </fieldset>
      )}
    </div>
  );
}
