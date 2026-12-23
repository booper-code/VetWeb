"use client";

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PageStatus } from '@/lib/useClinicPages';
import type { Appointment, Consultation, InventoryItem, PatientRecord } from '@/types';
import { BILLING_DAY_MS, billingDayStartMs, formatBillingAmount, manilaBusinessDay, manilaBusinessDayLabel } from '@/lib/billing-values';
import { compareConsultationHistory } from '@/lib/consultation-values';
import { formatCloseMinor, patientBalanceDisplay, patientBalanceRow, summarizeBalances } from '@/lib/end-of-day-values';
import { buildInventoryExpiryNotices, type ExpiryNoticeStatus } from '@/lib/inventory-expiry-notices';
import type { InventoryLot } from '@/lib/inventory-lots';

type WorkspaceView = 'quick' | 'advanced';

export type DaybookPatientReviewItem = {
  patientId: string;
  patientName: string;
  ownerName?: string;
  addedToday?: boolean;
  paymentTotalMinor: number;
  paymentCount: number;
  chargeTotalMinor: number;
  chargeCount: number;
  latestAtMs: number;
};

const formatMoney = (amount: number) => `PHP ${amount.toFixed(2)}`;

function pageCoverage(status?: PageStatus, offline?: boolean) {
  if (!status) return 'Session records';
  if (status.error) return 'Read incomplete · check connection';
  if (offline) return 'Offline · loaded records only';
  if (status.busy || !status.loaded) return 'Loading records';
  return status.hasMore ? 'Partial · more records available' : 'Loaded records';
}

export const DashboardHome = ({
  patients,
  inventory,
  consultations,
  chronologicalConsultations = false,
  onToggleStatus,
  partialData = false,
  visitPage,
  stockPage,
  offline,
  mode = 'quick',
  clinicName = '',
  canEdit = false,
  canOpenClose = false,
  canOpenFollowUps = false,
  canOpenStockAlerts = false,
  lotTracking = false,
  expiryLots,
  expiryToday,
  patientReviewItems = [],
  patientReviewBusy = false,
  patientReviewError = '',
  patientReviewPartial = false,
  onNavigate,
  onOpenPatient,
  onOpenStockAlerts,
  onViewStock
}: {
  patients: PatientRecord[];
  inventory: InventoryItem[];
  consultations: Consultation[];
  chronologicalConsultations?: boolean;
  appointments?: Appointment[];
  onToggleStatus: (id: string) => void;
  partialData?: boolean;
  visitPage?: PageStatus;
  stockPage?: PageStatus;
  offline?: boolean;
  mode?: WorkspaceView;
  clinicName?: string;
  canEdit?: boolean;
  canOpenClose?: boolean;
  canOpenFollowUps?: boolean;
  canOpenStockAlerts?: boolean;
  lotTracking?: boolean;
  /** Batch detail for lot-tracked items; absent entries fall back to the catalog expiry. */
  expiryLots?: Record<string, InventoryLot[]>;
  /** Manila calendar day for deterministic review; defaults to today in Asia/Manila. */
  expiryToday?: string;
  patientReviewItems?: DaybookPatientReviewItem[];
  patientReviewBusy?: boolean;
  patientReviewError?: string;
  patientReviewPartial?: boolean;
  onNavigate?: (tab: string) => void;
  onOpenPatient?: (id: string, stillOpen: () => boolean) => void | Promise<void>;
  onOpenAppointments?: () => void;
  onBookAppointment?: () => void;
  onOpenStockAlerts?: () => void;
  onViewStock?: (itemCode: string) => void;
  onRefreshAppointments?: () => void;
  appointmentsBusy?: boolean;
  appointmentsError?: string;
  appointmentsPartial?: boolean;
  appointmentsFromCache?: boolean;
  appointmentsRange?: string;
}) => {
  const [today, setToday] = useState(() => manilaBusinessDay());
  useEffect(() => {
    if (expiryToday) return;
    let timer: number;
    const refresh = () => {
      const now = Date.now();
      setToday(manilaBusinessDay(now));
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, billingDayStartMs(now) + BILLING_DAY_MS - now);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearTimeout(timer);
    };
  }, [expiryToday]);
  const businessDay = expiryToday ?? today;
  const patientRequest = useRef(0);
  const [patientError, setPatientError] = useState('');
  useLayoutEffect(() => () => { patientRequest.current++; }, []);
  const businessDayLabel = manilaBusinessDayLabel(businessDay);
  // Visit entry uses a datetime-local field, so reviews render in this device's zone.
  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'this device';

  const isAdvanced = mode === 'advanced';

  const activePatients = patients.filter(patient => patient.status !== 'Discharged');
  const waitingPatients = patients.filter(patient => patient.status === 'Waiting');
  const treatmentPatients = patients.filter(patient => patient.status === 'In Treatment');
  const confinedPatients = patients.filter(patient => patient.status === 'Confined');
  const dischargedPatients = patients.filter(patient => patient.status === 'Discharged');
  const draftConsultations = consultations.filter(consultation => consultation.status === 'Draft');

  const lowStockItems = inventory.filter(item =>
    item.category !== 'Service' &&
    item.category !== 'Grooming' &&
    item.threshold > 0 &&
    item.stock <= item.threshold
  );

  const patientsWithBalance = patients.map(patient => ({ patient, display: patientBalanceDisplay(patient) }))
    .filter(({ display }) => display.balance.kind !== 'unknown' && display.balance.minor > 0);
  const balanceTotals = summarizeBalances(patients.map(patientBalanceRow));

  const recentConsultations = (chronologicalConsultations ? consultations : [...consultations].sort(compareConsultationHistory)).slice(0, 5);
  const recentLegacyConsultations = recentConsultations.filter(item => !item.patientId);

  const expiryNotices = buildInventoryExpiryNotices(inventory, expiryLots, businessDay);
  const expiryLabel: Record<ExpiryNoticeStatus, string> = {
    expired: 'Expired',
    'expires-today': 'Expires today',
    'expiring-soon': 'Expiring soon',
  };
  const expiryDetail = (notice: typeof expiryNotices[number]) => {
    if (notice.status === 'expired') return `expired ${notice.expiryDate}`;
    if (notice.status === 'expires-today') return `expires today (${notice.expiryDate})`;
    return `expires ${notice.expiryDate} · ${notice.days} ${notice.days === 1 ? 'day' : 'days'}`;
  };

  const recentBillables = patients
    .flatMap(patient => (patient.billableItems || []).map(billable => ({
      ...billable,
      patientName: patient.name,
      patientId: patient.id
    })))
    .slice(-5)
    .reverse();

  const go = (tab: string) => () => onNavigate?.(tab);

  const openPatient = async (id: string) => {
    if (!onOpenPatient) { onNavigate?.('patients'); return; }
    const request = ++patientRequest.current;
    const stillOpen = () => request === patientRequest.current;
    setPatientError('');
    try { await onOpenPatient(id, stillOpen); }
    catch { if (stillOpen()) setPatientError('Could not open this chart. Search the patient directory or try again.'); }
  };

  const attentionList = (limit: number, stockOnly = false) => {
    const expiryRows = expiryNotices.slice(0, limit);
    const stockRows = lowStockItems.slice(0, Math.max(0, limit - expiryRows.length));
    const balanceRows = stockOnly ? [] : patientsWithBalance.slice(0, Math.max(0, limit - expiryRows.length - stockRows.length));
    if (!expiryRows.length && !stockRows.length && !balanceRows.length) {
      return <p className="vc-empty">{stockOnly ? 'No stock exceptions in the loaded records.' : 'No expiry, stock or balance alerts in the loaded records.'}</p>;
    }
    return (
      <div className="vc-clean-list">
        {expiryRows.map(notice => (
          <div key={`expiry-${notice.itemCode}-${notice.batchId ?? 'item'}`} className="vc-clean-row">
            <div className="vc-clean-item">
              <strong>
                {notice.itemName}
                {notice.batchName ? <span className="vc-muted"> · {notice.batchName}</span> : null}
              </strong>
              <p>{notice.quantity} {notice.quantity === 1 ? 'unit' : 'units'} · {expiryDetail(notice)}</p>
            </div>
            <div className="vc-clean-actions">
              <span className={`vc-badge ${notice.status === 'expired' ? 'vc-badge-red' : 'vc-badge-amber'}`}>
                {expiryLabel[notice.status]}
              </span>
              <button type="button" onClick={() => onViewStock ? onViewStock(notice.itemCode) : onNavigate?.('inventory')} className="vc-btn vc-btn-sm">
                View stock
              </button>
            </div>
          </div>
        ))}
        {stockRows.map(item => (
          <div key={`stock-${item.itemCode}`} className="vc-clean-row">
            <div className="vc-clean-item">
              <strong>{item.itemName}</strong>
              <p>{item.stock} {lotTracking ? 'on hand' : 'remaining'} · reorder threshold {item.threshold}</p>
            </div>
            <div className="vc-clean-actions">
              <span className="vc-badge vc-badge-red">Low stock</span>
              <button type="button" onClick={() => onViewStock ? onViewStock(item.itemCode) : onNavigate?.('inventory')} className="vc-btn vc-btn-sm">
                View stock
              </button>
            </div>
          </div>
        ))}
        {balanceRows.map(({ patient, display }) => (
          <div key={`balance-${patient.id}`} className="vc-clean-row">
            <div className="vc-clean-item">
              <strong>
                {patient.name}
                <span className="vc-muted"> · {patient.ownerName}</span>
              </strong>
              <p>{display.text}{display.balance.kind === 'unverified' ? ' · not a confirmed debt' : ''}</p>
            </div>
            <div className="vc-clean-actions">
              <button type="button" onClick={() => openPatient(patient.id)} className="vc-btn vc-btn-sm">
                Open patient
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  if (!isAdvanced) {
    const visits = consultations.flatMap(visit => {
      if (!visit.occurredAt || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(visit.occurredAt)) return [];
      const time = Date.parse(visit.occurredAt ?? '');
      if (visit.status !== 'Completed' || !Number.isFinite(time) || manilaBusinessDay(time) !== businessDay) return [];
      return [{ visit, time }];
    }).sort((a, b) => b.time - a.time);
    const stockCount = new Set([...expiryNotices, ...lowStockItems].map(row => row.itemCode)).size;
    const visitCoverage = pageCoverage(visitPage, offline);
    const stockCoverage = pageCoverage(stockPage, offline);
    return (
      <div className="flex flex-col gap-3.5">
        {partialData && (
          <p role="note" className="rounded-[9px] border border-warning-stroke/70 bg-warning-wash px-3 py-1.5 text-[11.5px] leading-snug text-warning-text-deep">
            Loaded-page summary only, not clinic-wide totals. Patient history, inventory and consultations load in bounded pages and may be cached.
          </p>
        )}

        <div className="daybook-hero">
          <div className="daybook-hero-copy">
            <div className="vc-kicker">Practice journal / {businessDayLabel} · Manila</div>
            <h1>Clinic daybook</h1>
            <p>The day’s clinical work, collections and stock exceptions.</p>
          </div>
        </div>

        {patientError && <p role="alert" className="vc-note">{patientError}</p>}
        <div className="vc-stat-grid daybook-metrics">
          <div className="vc-stat">
            <p className="vc-eyebrow">Visits today</p>
            <p className="vc-metric">{visitPage && !visitPage.loaded && !visits.length ? '—' : visits.length}</p>
            <p className="vc-caption">{visitCoverage}</p>
          </div>
          <div className="vc-stat">
            <p className="vc-eyebrow">Collected today</p>
            {canOpenClose ? <button className="daybook-report" onClick={go('end-of-day-close')}>View report</button> : <p className="vc-metric">—</p>}
            <p className="vc-caption">{canOpenClose ? 'Daily collections' : 'Report unavailable'}</p>
          </div>
          <div className="vc-stat">
            <p className="vc-eyebrow">Stock to review</p>
            <p className="vc-metric">{stockPage && !stockPage.loaded && !inventory.length ? '—' : stockCount}</p>
            <p className="vc-caption">{stockCoverage}</p>
          </div>
        </div>
        <div className="daybook-columns">
          <section aria-label="Stock watch" className="vc-card vc-section">
            <div className="vc-section-head"><div><h2>Stock watch</h2><p>Expiry and on-hand thresholds · loaded items</p></div>
              {canOpenStockAlerts && <button className="vc-btn vc-btn-sm" onClick={onOpenStockAlerts ?? go('inventory')}>Stock alerts</button>}</div>
            {attentionList(4, true)}
            <button className="vc-btn justify-self-start" onClick={go('inventory')}>Check stock</button>
          </section>

          <section aria-label="Things to review" className="vc-card vc-section">
            <div className="vc-section-head">
              <div>
                <h2>Things to review</h2>
                <p>Patients added or billing-modified today · Asia/Manila</p>
              </div>
              <button type="button" onClick={go('patients')} className="vc-btn vc-btn-sm">Patient directory</button>
            </div>
            {canOpenFollowUps && <button className="vc-btn justify-self-start" onClick={go('follow-ups')}>Follow-up queue</button>}
            {patientReviewError && <p role="alert" className="vc-note">{patientReviewError}</p>}
            {patientReviewBusy && !patientReviewItems.length ? (
              <p className="vc-empty">Loading today’s patient activity…</p>
            ) : patientReviewItems.length ? (
              <div className="vc-clean-list">
                {patientReviewItems.slice(0, 6).map(item => {
                  const loaded = patients.find(row => row.id === item.patientId);
                  const displayName = loaded?.name || item.patientName || item.patientId;
                  const ownerName = loaded?.ownerName || item.ownerName || '';
                  const balanceInfo = loaded ? patientBalanceDisplay(loaded) : null;
                  const details: string[] = [];
                  if (item.addedToday) details.push('Added today');
                  if (item.paymentTotalMinor > 0) {
                    details.push(
                      item.paymentCount > 1
                        ? `${item.paymentCount} payments · ${formatBillingAmount(item.paymentTotalMinor)}`
                        : `Paid ${formatBillingAmount(item.paymentTotalMinor)}`
                    );
                  }
                  if (item.chargeTotalMinor > 0) {
                    details.push(
                      item.chargeCount > 1
                        ? `${item.chargeCount} charges · ${formatBillingAmount(item.chargeTotalMinor)}`
                        : `Charged ${formatBillingAmount(item.chargeTotalMinor)}`
                    );
                  }
                  if (balanceInfo && balanceInfo.balance.kind !== 'unknown') {
                    details.push(
                      balanceInfo.balance.minor === 0 && item.paymentTotalMinor > 0
                        ? 'Balance settled'
                        : balanceInfo.text
                    );
                  }
                  return (
                    <div className="vc-clean-row" key={item.patientId}>
                      <div className="vc-clean-item">
                        <strong>
                          {displayName}
                          {ownerName ? <span className="vc-muted"> · {ownerName}</span> : null}
                        </strong>
                        <p>{details.join(' · ')}</p>
                      </div>
                      <div className="vc-clean-actions">
                        {item.paymentTotalMinor > 0 && <span className="vc-badge vc-badge-teal">Payment</span>}
                        {item.addedToday && <span className="vc-badge vc-badge-blue">New</span>}
                        {!item.paymentTotalMinor && item.chargeTotalMinor > 0 && <span className="vc-badge vc-badge-amber">Charge</span>}
                        <button type="button" className="vc-btn vc-btn-sm" onClick={() => openPatient(item.patientId)}>Open patient</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="vc-empty">No patients added or billing-modified today in loaded records.</p>
            )}
            {patientReviewPartial && (
              <p className="vc-note">Showing bounded page of today’s activity. Open Patient directory or End-of-day report for full records.</p>
            )}
          </section>
        </div>

        {recentLegacyConsultations.length > 0 && (
          <details className="vc-card">
            <summary className="cursor-pointer text-sm font-bold">Recent legacy consultations</summary>
            <ul className="vc-clean-list mt-4">
              {recentLegacyConsultations.map(item => (
                <li key={item.id} className="vc-clean-row">
                  <div className="vc-clean-item">
                    <strong>{item.patient} · {item.type}</strong>
                    <p>{item.id} · {item.date}</p>
                  </div>
                  <div className="vc-clean-actions">
                    <span className={item.status === 'Draft' ? 'vc-badge vc-badge-amber' : 'vc-badge vc-badge-teal'}>
                      {item.status}
                    </span>
                    <button type="button" onClick={() => onToggleStatus(item.id)} disabled={!canEdit} className="vc-btn vc-btn-sm">
                      Change state
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}

        <p suppressHydrationWarning className="vc-note text-[11.5px] leading-snug">
          Business day and clinic reporting use Asia/Manila. Visit entry uses the clinic clock by default; manually
          entered visit times and visit review use this device’s timezone ({deviceTimeZone}). Loaded records only.
          Balances are not payments received. No messages are sent automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[17px]">
      {partialData && (
        <p role="note" className="rounded-[12px] border border-warning-stroke bg-warning-wash p-3 text-[12.5px] text-warning-text-deep">
          Loaded-page summary only, not clinic-wide totals. Patient history, inventory and
          consultations load in bounded pages.
        </p>
      )}

      <div className="vc-page-heading">
        <div>
          <div className="vc-kicker">Clinic operations</div>
          <h1>Overview</h1>
          <p suppressHydrationWarning>
            {clinicName || 'Clinic workspace'}
            {businessDayLabel ? ` · Business day ${businessDayLabel} (Asia/Manila)` : ''}
            {' · '}Loaded snapshot
          </p>
        </div>
        <div className="vc-lead-action flex flex-wrap gap-2">
          {canOpenFollowUps && <button type="button" className="vc-btn" onClick={go('follow-ups')}>Follow-up queue</button>}
          {canOpenStockAlerts && <button type="button" className="vc-btn" onClick={onOpenStockAlerts ?? go('inventory')}>Stock alerts</button>}
          {canOpenClose && <button type="button" className="vc-btn" onClick={go('end-of-day-close')}>End-of-day report</button>}
        </div>
      </div>

      <div className="vc-stat-grid">
        <div className="vc-stat">
          <p className="vc-eyebrow">Active patients</p>
          <p className="vc-metric">{activePatients.length}</p>
          <p className="vc-caption">Waiting or in treatment</p>
        </div>
        <div className="vc-stat">
          <p className="vc-eyebrow">Low-stock alerts</p>
          <p className="vc-metric">{lowStockItems.length}</p>
          <p className="vc-caption">{lotTracking ? 'On hand at or below threshold · see Stock alerts for dispensable stock' : 'At or under reorder threshold'}</p>
        </div>
        <div className="vc-stat">
          <p className="vc-eyebrow">Current ledger debt</p>
          <p className="vc-metric">{formatCloseMinor(balanceTotals.ledgerMinor)}</p>
          <p className="vc-caption">Unverified opening balance (not a confirmed debt): {formatCloseMinor(balanceTotals.unverifiedMinor)} ({balanceTotals.unverifiedCount})</p>
          <p className="vc-caption">Patients with unknown balances: {balanceTotals.unknownCount}</p>
          <p className="vc-caption">Loaded records only</p>
        </div>
      </div>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div>
            <h2>Needs attention</h2>
            <p>Expiries, inventory and balances requiring follow-up</p>
          </div>
          <button type="button" onClick={go('inventory')} className="vc-btn vc-btn-sm">Inventory</button>
        </div>
        {attentionList(5)}
      </section>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div>
            <h2>Clinic status</h2>
            <p>Current loaded patient and consultation states</p>
          </div>
        </div>
        <div className="vc-chip-row">
          <span className="vc-badge vc-badge-amber">Waiting {waitingPatients.length}</span>
          <span className="vc-badge vc-badge-blue">In treatment {treatmentPatients.length}</span>
          <span className="vc-badge vc-badge-purple">Confined {confinedPatients.length}</span>
          <span className="vc-badge vc-badge-teal">Discharged {dischargedPatients.length}</span>
          <span className="vc-badge">Draft SOAPs {draftConsultations.length}</span>
        </div>
      </section>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div>
            <h2>Recent entered visits</h2>
            <p>Consultation records currently stored in the clinic ledger</p>
          </div>
          <button type="button" onClick={go('patients')} className="vc-btn vc-btn-sm">Patients &amp; history</button>
        </div>
        <div className="vc-table-wrap">
          <table className="vc-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Record</th>
                <th>Date</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {recentConsultations.length ? recentConsultations.map(item => (
                <tr key={item.id}>
                  <td>
                    <strong>{item.patient}</strong>
                    <small>{item.client}</small>
                  </td>
                  <td>
                    <strong>{item.id}</strong>
                    <small>{item.type}</small>
                  </td>
                  <td>{item.date}</td>
                  <td>
                    <span className={item.status === 'Draft' ? 'vc-badge vc-badge-amber' : 'vc-badge vc-badge-teal'}>
                      {item.status}
                    </span>
                  </td>
                  <td>
                    {item.patientId ? (
                      <span className="vc-note">Locked clinical record</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onToggleStatus(item.id)}
                        disabled={!canEdit}
                        className="vc-btn vc-btn-sm"
                      >
                        Change state
                      </button>
                    )}
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={5}>
                    <span className="vc-note">No consultation records found.</span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div>
            <h2>Recent billing activity</h2>
            <p>Latest medicines, services and grooming items added to patient ledgers</p>
          </div>
          <span className="vc-badge">{recentBillables.length} recent</span>
        </div>
        {recentBillables.length ? (
          <div className="vc-clean-list">
            {recentBillables.map(item => (
              <div key={item.id} className="vc-clean-row">
                <div className="vc-clean-item">
                  <strong>{item.itemName}</strong>
                  <p>{item.patientName} · {item.category} · Qty {item.quantity} · {item.date}</p>
                </div>
                <div className="vc-clean-actions">
                  <strong className="text-[13px] text-ink">{formatMoney(item.total)}</strong>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="vc-empty">No billing activity recorded yet.</p>
        )}
      </section>

      <p suppressHydrationWarning className="vc-note">
        Business day and clinic reporting use Asia/Manila. Visit entry uses the clinic clock by default; manually
        entered visit times and visit review use this device’s timezone ({deviceTimeZone}). These counts cover loaded
        records only. Scheduling, clinical notes, stock use, charges and payments are distinct operations.
      </p>
    </div>
  );
};
