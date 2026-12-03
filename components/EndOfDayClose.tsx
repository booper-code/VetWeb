'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Printer, RefreshCw } from 'lucide-react';
import { billingLocalTime, formatBillingAmount, PAYMENT_METHODS, type PaymentMethod } from '@/lib/billing-values';
import { formatCloseMinor, summarizeBalances, summarizeCollections } from '@/lib/end-of-day-values';
import { useEndOfDay, type CloseSection } from '@/lib/useEndOfDay';

type ViewProps = {
  report: ReturnType<typeof useEndOfDay>;
  onOpenPatient: (id: string, stillOpen: () => boolean) => Promise<void>;
  onReviewBilling?: (id: string, stillOpen: () => boolean) => Promise<void>;
  showAppointments?: boolean;
  onBack: () => void;
  clerkPreview?: ReactNode;
};

const methods: Record<PaymentMethod, string> = { cash: 'Cash', 'e-wallet': 'E-wallet', 'bank-transfer': 'Bank transfer', card: 'Card', other: 'Other' };
const localTime = (ms: number) => `${billingLocalTime(ms).replace('T', ' ')} Manila`;

function ClosePanel({ title, state, onMore, moreLabel, children }: {
  title: string; state: CloseSection<unknown>; onMore?: () => void; moreLabel?: string; children: ReactNode;
}) {
  const id = useId();
  return <section aria-labelledby={id} className="vc-card vc-section min-w-0">
    <div className="vc-section-head">
      <h2 id={id}>{title}</h2>
      {state.status === 'partial' && <span className="vc-badge vc-badge-amber">Partial coverage</span>}
      {state.status === 'offline' && <span className="vc-badge vc-badge-amber">Offline</span>}
    </div>
    {state.status === 'idle' && <p className="vc-empty">Choose a business day to load this section.</p>}
    {state.status === 'loading' && <p role="status" className="vc-note">Loading report data…</p>}
    {state.status === 'error' && <p role="alert" className="text-sm text-danger-text">{state.error}</p>}
    {state.status === 'partial' && <p role="status" className="text-sm text-warning-text-deep">Incomplete coverage. Load more to see the full result.</p>}
    {state.status === 'complete' && children}
    {(state.status === 'complete' || state.status === 'partial') && state.refreshedAtMs !== null &&
      <p className="vc-note">Last read: {localTime(state.refreshedAtMs)}</p>}
    {state.status === 'partial' && onMore && <button type="button" className="vc-btn vc-btn-sm justify-self-start" onClick={onMore}>{moreLabel}</button>}
  </section>;
}

export function WorkspaceEndOfDayClose({ onOpenPatient, onReviewBilling, showAppointments, onBack, clerkPreview, ...options }: Omit<ViewProps, 'report'> & Parameters<typeof useEndOfDay>[0]) {
  const report = useEndOfDay({ ...options, showAppointments });
  return <EndOfDayClose report={report} onOpenPatient={onOpenPatient} onReviewBilling={onReviewBilling}
    showAppointments={showAppointments} onBack={onBack} clerkPreview={clerkPreview} />;
}

export function EndOfDayClose({ report, onOpenPatient, onReviewBilling, showAppointments = true, onBack, clerkPreview }: ViewProps) {
  const { day, dayError, sections } = report;
  const patientRequest = useRef(0);
  const [patientError, setPatientError] = useState('');
  const [opening, setOpening] = useState(false);
  const offline = sections.entries.status === 'offline';
  useEffect(() => () => { patientRequest.current++; }, [day, offline]);

  const cancelPatientOpen = () => { patientRequest.current++; setPatientError(''); setOpening(false); };
  const openRecord = async (id: string, open: (id: string, stillOpen: () => boolean) => Promise<void>, label = 'patient') => {
    const request = ++patientRequest.current;
    const stillOpen = () => patientRequest.current === request;
    setOpening(true);
    setPatientError('');
    try { await open(id, stillOpen); }
    catch { if (stillOpen()) setPatientError(`Could not open this ${label}. Refresh the report and try again.`); }
    finally { if (stillOpen()) setOpening(false); }
  };
  const openPatient = (id: string) => openRecord(id, onOpenPatient);
  const openBilling = (id: string) => openRecord(id, onReviewBilling ?? onOpenPatient, 'billing review');

  const entries = sections.entries.status === 'complete' ? sections.entries.rows : [];
  const totals = summarizeCollections(entries);
  const collectedTotal = Object.values(totals).reduce((sum, amount) => sum + amount, BigInt(0));
  const balances = summarizeBalances(sections.balances.status === 'complete' ? sections.balances.rows : []);
  const settlements = entries.filter(({ entry }) => entry.kind === 'unitemized-settlement');
  const unmatched = sections.visits.rows.filter(visit => !visit.linkedTreatment);
  const pendingCharges = sections.pending.rows;
  const clinicalVisits = sections.clinicalVisits.rows;
  return <div data-eod-report className="min-w-0 space-y-4">
    <style>{`
      @media print {
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) #workspace-navigation,
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) header,
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) #workspace-toast,
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) [data-eod-controls] {
          display: none !important;
        }
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) {
          display: block !important;
          height: auto !important;
          overflow: visible !important;
          background: #fff !important;
        }
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) > div,
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) > div > div {
          display: block !important;
          height: auto !important;
          min-height: 0 !important;
          overflow: visible !important;
        }
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) main {
          display: block !important;
          overflow: visible !important;
          padding: 0 !important;
        }
        body:has([data-eod-report]):not(:has(#patient-dossier[open])) main > div {
          max-width: none !important;
        }
        [data-eod-report] .vc-card {
          box-shadow: none;
          break-inside: avoid;
        }
      }
    `}</style>
    <div className="vc-page-heading">
      <div>
        <p className="vc-kicker">Administration / read-only report</p>
        <h1>End-of-day report</h1>
        <p>Refresh reads the latest records. It does not lock the day, post transactions, or save a snapshot.</p>
        <p className="hidden print:block">Business day: {day} · Asia/Manila</p>
      </div>
      <div className="vc-lead-action flex flex-wrap gap-2" data-eod-controls>
        <button type="button" className="vc-btn" onClick={() => { cancelPatientOpen(); onBack(); }}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to overview
        </button>
      </div>
    </div>
    <section className="vc-card vc-section">
      <div className="flex flex-wrap items-end gap-3" data-eod-controls>
        <label className="vc-label min-w-0">Business day (Asia/Manila)
          <input className="vc-input min-w-0 max-w-full" type="date" value={day} max={report.latestDay}
            onChange={event => { cancelPatientOpen(); report.setDay(event.target.value); }} />
        </label>
        <button type="button" className="vc-btn" disabled={offline || !!dayError}
          onClick={() => { cancelPatientOpen(); report.refresh(); }}>
          <RefreshCw size={15} aria-hidden="true" /> Refresh report
        </button>
        <button type="button" className="vc-btn" onClick={() => window.print()}>
          <Printer size={15} aria-hidden="true" /> Print report
        </button>
      </div>
      <p className="vc-note">Collections use the received date. Corrections appear on their recording day. Outstanding balances and pending visit charges are current and are not limited to the selected day.</p>
    </section>
    {dayError && <p role="alert" className="text-sm text-danger-text">{dayError}</p>}
    {patientError && <p role="alert" className="text-sm text-danger-text">{patientError}</p>}
    {offline ? <p role="status" className="rounded-[11px] border border-warning-stroke bg-warning-wash p-4 text-warning-text-deep">
      Offline. Reconnect for the latest clinic figures. Cached data is not shown as a complete report.
    </p> : <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <ClosePanel title="Recorded collections" state={sections.entries} onMore={() => report.loadMore('entries')} moreLabel="Load more collections and settlements">
        <p className="vc-note">Payments by the day received, after reversals. Charges, opening balances and unitemized installments are excluded.</p>
        <dl className="vc-clean-list">
          {PAYMENT_METHODS.map(method => <div key={method} className="vc-clean-row">
            <dt className="vc-clean-item">{methods[method]}</dt>
            <dd className="font-semibold tabular-nums">{formatCloseMinor(totals[method])}</dd>
          </div>)}
          <div className="vc-clean-row border-t-2 border-line pt-2">
            <dt className="vc-clean-item font-semibold">Total recorded collections</dt>
            <dd className="font-semibold tabular-nums">= {formatCloseMinor(collectedTotal)}</dd>
          </div>
        </dl>
      </ClosePanel>
      <ClosePanel title="Corrections recorded this day" state={sections.corrections} onMore={() => report.loadMore('corrections')} moreLabel="Load more corrections">
        <p className="vc-note">Reversals update the original entry. They are not refunds or a second deduction from collections.</p>
        {sections.corrections.rows.length ? <ul className="vc-clean-list">
          {sections.corrections.rows.map(({ entry, original }) => <li key={entry.id} className="vc-clean-row">
            <div className="vc-clean-item break-words">
              <strong>{original.kind === 'payment' ? 'Payment reversal' : 'Settlement reversal'} · {formatBillingAmount(entry.amountMinor)}</strong>
              {original.kind !== 'charge' && <p className="vc-note">Original business day: {billingLocalTime(original.businessDayMs).slice(0, 10)} Manila · Patient {entry.patientId}</p>}
            </div>
            <span className="vc-badge vc-badge-amber">Correction</span>
          </li>)}
        </ul> : <p className="vc-note">No payment or settlement corrections recorded this day.</p>}
      </ClosePanel>
      <ClosePanel title="Paid in full — not itemized" state={sections.entries} onMore={() => report.loadMore('entries')} moreLabel="Load more payments and settlements">
        <p className="text-sm text-warning-text-deep">Installment dates and methods weren’t itemized. These amounts are not included in daily collections.</p>
        {settlements.length ? <ul className="vc-clean-list">
          {settlements.map(({ entry, reversed }) => <li key={entry.id} className="vc-clean-row">
            <div className="vc-clean-item break-words">
              <strong>{formatBillingAmount(entry.amountMinor)}{reversed ? ' · Reversed' : ''}</strong>
              <p className="vc-note">Patient {entry.patientId}</p>
            </div>
            {!reversed && <span className="vc-badge vc-badge-amber">Not in collections</span>}
          </li>)}
        </ul> : <p className="vc-note">No unitemized settlements dated this day.</p>}
      </ClosePanel>
      <ClosePanel title="Current outstanding balances" state={sections.balances} onMore={() => report.loadMore('balances')} moreLabel="Load more balances">
        <p className="vc-note">Current clinic balances, not balances as of the selected day.</p>
        <dl className="vc-clean-list">
          <div className="vc-clean-row">
            <dt className="vc-clean-item">Current ledger debt</dt>
            <dd className="font-semibold tabular-nums">{formatCloseMinor(balances.ledgerMinor)}</dd>
          </div>
          <div className="vc-clean-row">
            <dt className="vc-clean-item">Unverified opening balance (not a confirmed debt) ({balances.unverifiedCount})</dt>
            <dd className="font-semibold tabular-nums text-warning-text-deep">{formatCloseMinor(balances.unverifiedMinor)}</dd>
          </div>
          <div className="vc-clean-row">
            <dt className="vc-clean-item">Patients with unknown balances</dt>
            <dd className="font-semibold tabular-nums text-warning-text-deep">{balances.unknownCount}</dd>
          </div>
        </dl>
      </ClosePanel>
      <ClosePanel title="Pending visit charges" state={sections.pending} onMore={() => report.loadMore('pending')} moreLabel="Load more pending visit charges">
        <p className="vc-note">Clinic-wide visits saved with billing pending. Open a patient&rsquo;s Billing tab to review and post or close the saved charge. Amounts are the saved visit charges, not current balances.</p>
        {pendingCharges.length ? <ul className="vc-clean-list">
          {pendingCharges.map(charge => <li key={charge.id} className="vc-clean-row">
            <div className="vc-clean-item min-w-0 break-words">
              <strong>{charge.patientName}</strong>
              <p className="vc-note">{charge.occurredAtMs === null ? 'Visit date not recorded' : localTime(charge.occurredAtMs)}</p>
              <p className="text-sm font-semibold text-warning-text-deep">{formatBillingAmount(charge.amountMinor)} pending</p>
            </div>
            <div className="vc-clean-actions">
              <span className="vc-badge vc-badge-amber">Pending</span>
              {charge.patientId && <button type="button" className="vc-btn vc-btn-sm" disabled={opening} onClick={() => void openBilling(charge.patientId)}>Review billing</button>}
            </div>
          </li>)}
        </ul> : <p className="vc-note">No pending visit charges.</p>}
      </ClosePanel>
      {showAppointments && <ClosePanel title="Completed appointments" state={sections.visits} onMore={() => report.loadMore('visits')} moreLabel="Load more completed appointments">
        <p className="vc-note">Completed appointments use the actual visit time. An unlinked or older treatment record may still exist. Saved clinical visits, including walk-ins, are reported separately.</p>
        {unmatched.length ? <ul className="vc-clean-list">
          {unmatched.map(visit => <li key={visit.id} className="vc-clean-row">
            <div className="vc-clean-item min-w-0 break-words">
              <strong>{visit.patientName}</strong>
              <p className="vc-note">{localTime(visit.occurredAtMs)}</p>
              <p className="text-sm font-semibold text-warning-text-deep">No linked treatment</p>
            </div>
            <div className="vc-clean-actions">
              <span className="vc-badge vc-badge-red">Unlinked</span>
              <button type="button" className="vc-btn vc-btn-sm" disabled={opening} onClick={() => void openPatient(visit.patientId)}>Open patient {visit.patientName}</button>
            </div>
          </li>)}
        </ul> : <p className="vc-note">{sections.visits.rows.length ? 'All completed appointments have linked treatment.' : 'No completed appointments this day.'}</p>}
      </ClosePanel>}
      <ClosePanel title="Saved clinical visits" state={sections.clinicalVisits} onMore={() => report.loadMore('clinicalVisits')} moreLabel="Load more saved clinical visits">
        <p className="vc-note">Clinical visits saved for this business day using the actual visit time, including walk-ins. Drafts are excluded.</p>
        {clinicalVisits.length ? <ul className="vc-clean-list">
          {clinicalVisits.map(visit => <li key={visit.id} className="vc-clean-row">
            <div className="vc-clean-item min-w-0 break-words">
              <strong>{visit.patientName}{visit.walkIn ? ' · Walk-in' : ''}</strong>
              <p className="vc-note">{localTime(visit.occurredAtMs)} · {visit.type}</p>
            </div>
            <div className="vc-clean-actions">
              {visit.walkIn && <span className="vc-badge vc-badge-blue">Walk-in</span>}
              {visit.patientId && <button type="button" className="vc-btn vc-btn-sm" disabled={opening} onClick={() => void openPatient(visit.patientId)}>Open patient {visit.patientName}</button>}
            </div>
          </li>)}
        </ul> : <p className="vc-note">No saved clinical visits this day.</p>}
      </ClosePanel>
    </div>}
    {clerkPreview && <details className="vc-card">
      <summary className="cursor-pointer font-semibold text-content-heading">Fictional AI Clerk preview</summary>
      <div className="mt-3">{clerkPreview}</div>
    </details>}
  </div>;
}
