"use client";

import { Package, PawPrint, Plus } from 'lucide-react';
import type { Appointment, Consultation, InventoryItem, PatientRecord } from '@/types';
import { manilaBusinessDay, manilaBusinessDayLabel } from '@/lib/billing-values';
import { compareConsultationHistory } from '@/lib/consultation-values';
import { formatCloseMinor, patientBalanceDisplay, patientBalanceRow, summarizeBalances } from '@/lib/end-of-day-values';
import { buildInventoryExpiryNotices, type ExpiryNoticeStatus } from '@/lib/inventory-expiry-notices';
import type { InventoryLot } from '@/lib/inventory-lots';
import { manilaStockDay } from '@/lib/stock-alert-values';

type WorkspaceView = 'quick' | 'advanced';

const formatMoney = (amount: number) => `PHP ${amount.toFixed(2)}`;

export const DashboardHome = ({
  patients,
  inventory,
  consultations,
  chronologicalConsultations = false,
  onToggleStatus,
  partialData = false,
  mode = 'quick',
  clinicName = '',
  canEdit = false,
  canOpenClose = false,
  canOpenFollowUps = false,
  canOpenStockAlerts = false,
  lotTracking = false,
  expiryLots,
  expiryToday,
  onNavigate,
  onRecordVisit,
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
  onNavigate?: (tab: string) => void;
  onRecordVisit?: React.MouseEventHandler<HTMLButtonElement>;
  onOpenPatient?: (id: string) => void;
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
  const businessDayLabel = manilaBusinessDayLabel(manilaBusinessDay(new Date()));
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

  const expiryTodayDay = expiryToday ?? manilaStockDay(new Date());
  const expiryNotices = buildInventoryExpiryNotices(inventory, expiryLots, expiryTodayDay);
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

  const openPatient = (id: string) => {
    if (onOpenPatient) onOpenPatient(id);
    else onNavigate?.('patients');
  };

  const attentionList = (limit: number) => {
    const expiryRows = expiryNotices.slice(0, limit);
    const stockRows = lowStockItems.slice(0, Math.max(0, limit - expiryRows.length));
    const balanceRows = patientsWithBalance.slice(0, Math.max(0, limit - expiryRows.length - stockRows.length));
    if (!expiryRows.length && !stockRows.length && !balanceRows.length) {
      return <p className="vc-empty">No expiry, stock or balance alerts in the loaded records.</p>;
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
            <div className="vc-kicker">Welcome to your clinic</div>
            <h1>Good day. What needs doing?</h1>
            <p suppressHydrationWarning>
              {clinicName || 'Clinic workspace'}
              {businessDayLabel ? ` · Business day ${businessDayLabel} (Asia/Manila)` : ''}
            </p>
          </div>
          {(canOpenClose || canOpenFollowUps || canOpenStockAlerts) && <div className="flex flex-wrap gap-2">
            {canOpenFollowUps && <button type="button" className="vc-btn" onClick={go('follow-ups')}>Follow-up queue</button>}
            {canOpenStockAlerts && <button type="button" className="vc-btn" onClick={onOpenStockAlerts ?? go('inventory')}>Stock alerts</button>}
            {canOpenClose && <button type="button" className="vc-btn" onClick={go('end-of-day-close')}>End-of-day report</button>}
          </div>}
        </div>

        <div className="vc-action-grid" aria-label="Common clinic tasks">
          <button type="button" onClick={onRecordVisit} disabled={!canEdit} className="vc-action-card">
            <span className="vc-action-icon" aria-hidden="true"><Plus className="h-5 w-5" /></span>
            <strong>Record a visit</strong>
            <span className="vc-action-desc">Open the patient record to enter completed work, even from an earlier date.</span>
          </button>
          <button type="button" onClick={go('patients')} className="vc-action-card">
            <span className="vc-action-icon" aria-hidden="true"><PawPrint className="h-5 w-5" /></span>
            <strong>Find a patient</strong>
            <span className="vc-action-desc">Open their medical and owner information.</span>
          </button>
          <button type="button" onClick={go('inventory')} className="vc-action-card">
            <span className="vc-action-icon" aria-hidden="true"><Package className="h-5 w-5" /></span>
            <strong>Check stock</strong>
            <span className="vc-action-desc">Find supplies and see low-stock alerts.</span>
          </button>
        </div>

        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div>
              <h2>Things to review</h2>
              <p>Expiries, stock levels and loaded balances</p>
            </div>
            <button type="button" onClick={go('patients')} className="vc-btn vc-btn-sm">Patient directory</button>
          </div>
          {attentionList(4)}
          {patients.length > 0 && <dl className="space-y-1 border-t border-line pt-3 text-[13px]">
            <div className="flex flex-wrap justify-between gap-x-2"><dt>Current ledger debt</dt><dd>{formatCloseMinor(balanceTotals.ledgerMinor)}</dd></div>
            <div className="flex flex-wrap justify-between gap-x-2"><dt>Unverified opening balance (not a confirmed debt) ({balanceTotals.unverifiedCount})</dt><dd>{formatCloseMinor(balanceTotals.unverifiedMinor)}</dd></div>
            <div className="flex flex-wrap justify-between gap-x-2"><dt>Patients with unknown balances</dt><dd>{balanceTotals.unknownCount}</dd></div>
          </dl>}
        </section>

        <div className="vc-bottom-strip">
          <span className="vc-led" aria-hidden="true" />
          <div>
            <strong>Need to enter several visits?</strong>
            <p>Open a patient, record the work, and review it before saving. Dates are always entered explicitly.</p>
          </div>
          <button type="button" onClick={onRecordVisit} disabled={!canEdit} className="vc-btn vc-btn-sm">
            Start recording
          </button>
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

        <p suppressHydrationWarning className="vc-note">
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
