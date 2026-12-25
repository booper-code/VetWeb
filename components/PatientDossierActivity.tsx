import { useEffect, useState, type ReactNode } from 'react';
import { ZoomIn } from 'lucide-react';
import type { Appointment, Consultation, LabResult, PatientRecord } from '@/types';
import { subscribePatientBookings } from '@/lib/appointments';
import { formatBillingAmount } from '@/lib/billing-values';
import { patientBalanceDisplay } from '@/lib/end-of-day-values';
import { compareConsultationHistory, consultationMatchesPatientId, consultationTime, legacyConsultationSortDate } from '@/lib/consultation-values';
import { visitDateLabel, visitLabel } from '@/components/ClinicalActivity';
import { StoredImage } from '@/components/StoredImage';
import { openStoredImage } from '@/lib/imageStore';

export const dossierViews = ['Overview', 'Medical Details', 'Billing', 'Profile'] as const;
export type DossierView = typeof dossierViews[number];

export type HistoryItem = (
  | { kind: 'visits'; visit: Consultation }
  | { kind: 'labs'; lab: LabResult }
) & { target: string; time: number | null };
export const billingVisitTarget = (visit: Consultation) => `dossier-billing-${visit.id}`;
export const unlinkedHistoryNote = 'Unlinked legacy notes are available in the clinic’s Consultation history.';
export const pendingVisitCharges = (visits: Consultation[], patientId: string) => visits.flatMap(visit =>
  visit.patientId === patientId && visit.visitBilling?.status === 'pending' ? [{ visit, charge: visit.visitBilling }] : []);

function labHistoryTime(date?: string) {
  // The lab editor labels slash dates MM/DD/YYYY. Also accept ISO dates and
  // unambiguous older formats, without replacing the date recorded by staff.
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date?.trim() ?? '');
  if (slash) {
    const [, month, day, year] = slash;
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const parsed = legacyConsultationSortDate(iso);
    if (parsed) return parsed.getTime();
  }
  return legacyConsultationSortDate(date ?? '')?.getTime() ?? null;
}

export function patientDossierHistory(
  patient: PatientRecord, consultations: Consultation[], chronological?: boolean,
) {
  const visits = consultations.filter(visit => consultationMatchesPatientId(visit, patient.id));
  if (!chronological) visits.sort(compareConsultationHistory);
  const byDate = (a: HistoryItem, b: HistoryItem) => a.time === b.time ? 0 : (b.time ?? -Infinity) - (a.time ?? -Infinity);
  const visitItems: HistoryItem[] = visits.map(visit => ({
    kind: 'visits', visit, time: consultationTime(visit), target: `dossier-visit-${visit.id}`,
  }));
  const labItems: HistoryItem[] = (patient.labResults ?? []).map((lab, index) => ({
    kind: 'labs', lab, time: labHistoryTime(lab.date), target: `dossier-lab-${index}`,
  }));
  const pending = pendingVisitCharges(visits, patient.id);
  return { items: [...visitItems, ...labItems].sort(byDate), pending };
}

export function DossierLabCard({ lab, id, triggerToast, canEdit, editing, onEdit, onDelete }: {
  lab: LabResult;
  id: string;
  triggerToast: (message: string) => void;
  canEdit?: boolean;
  editing?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <article id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-xl border border-outline-soft bg-panel p-4">
      {lab.imageUrl ? (
        <button type="button" className="group relative grid h-28 w-full place-items-center overflow-hidden rounded-lg border border-outline bg-slate-900"
          aria-label={`Enlarge ${lab.testName}`}
          onClick={() => {
            if (!lab.imageUrl) return;
            void openStoredImage(lab.imageUrl).catch(error => {
              triggerToast(error instanceof Error ? error.message : 'Could not open the lab document.');
            });
          }}>
          <StoredImage value={lab.imageUrl} className="h-full w-full object-contain" alt="Lab Document" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
            <ZoomIn className="h-6 w-6 text-white" aria-hidden="true" />
          </span>
        </button>
      ) : (
        <div className="grid h-28 w-full place-items-center rounded-lg border border-outline bg-slate-900 text-xs text-slate-300">
          No picture
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-2 break-words">
        <div>
          <h4 id={`${id}-title`} className="text-sm font-bold text-content-title">{lab.testName}</h4>
          <p className="text-xs text-content-hint">{lab.date?.trim() ? `Logged: ${lab.date}` : 'Date not recorded'}</p>
        </div>
        {Object.entries(lab.metrics ?? {}).some(([, value]) => value) && (
          <dl className="flex flex-wrap gap-2">
            {Object.entries(lab.metrics ?? {}).filter(([, value]) => value).map(([key, value]) => (
              <div key={key} className="flex flex-wrap gap-2 rounded-md border border-outline-soft bg-panel-subtle px-2 py-1 text-xs">
                <dt className="font-semibold text-content-hint">{key}</dt>
                <dd className="font-bold text-content-heading">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {lab.aiSummary && (
          <div className="rounded-lg border border-feature-stroke bg-feature-wash/40 p-2.5 text-xs space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-feature-text-max">
              {lab.aiReviewed ? 'AI-assisted readout · Staff verified' : 'AI-assisted readout'}
              {typeof lab.aiFlaggedCount === 'number' && lab.aiFlaggedCount > 0 ? ` · ${lab.aiFlaggedCount} flagged` : ''}
            </p>
            <p className="whitespace-pre-wrap leading-relaxed text-content-copy">{lab.aiSummary}</p>
          </div>
        )}
        {lab.findings && <p className="whitespace-pre-wrap text-xs leading-relaxed text-content-copy">{lab.findings}</p>}
      </div>
      {canEdit && !editing && onEdit && onDelete && (
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" className="vc-btn vc-btn-sm" onClick={onEdit}>Edit</button>
          <button type="button" className="vc-btn vc-btn-sm vc-btn-danger" onClick={onDelete}>Delete</button>
        </div>
      )}
    </article>
  );
}

function OverviewCard({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0 space-y-2 break-words rounded-xl border border-outline-soft bg-panel p-4">
    <h4 className="text-sm font-bold text-content-heading">{title}</h4>
    {children}
  </section>;
}

function NextBooking({ clinicId, uid, patientId, demoBookings, online }: {
  clinicId: string | null; uid: string; patientId: string; demoBookings: Appointment[]; online: boolean;
}) {
  const [server, setServer] = useState<{ records: Appointment[]; error: boolean }>();
  const [now, setNow] = useState(Date.now);
  const isDemo = clinicId === 'demo-clinic';
  useEffect(() => {
    if (!clinicId || isDemo || !uid) return;
    let active = true;
    let release: (() => void) | undefined;
    const fail = () => { if (active) setServer({ records: [], error: true }); };
    void subscribePatientBookings(clinicId, uid, patientId, records => {
      if (!active) return;
      setServer({ records, error: false });
      setNow(Date.now());
    }, fail).then(unsubscribe => {
      if (active) release = unsubscribe;
      else unsubscribe();
    }).catch(fail);
    return () => { active = false; release?.(); };
  }, [clinicId, isDemo, uid, patientId]);
  const next = (isDemo ? demoBookings : server?.records ?? [])
    .filter(row => row.patientId === patientId && row.status === 'scheduled' && Date.parse(row.dueAt) >= now)
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.id.localeCompare(b.id))[0];
  const nextDue = next?.dueAt;
  useEffect(() => {
    if (!nextDue) return;
    const untilPastDue = Date.parse(nextDue) - now + 1;
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, untilPastDue)));
    return () => window.clearTimeout(timeout);
  }, [nextDue, now]);
  const confirmed = isDemo || (online && server && !server.error);

  return <OverviewCard title="Next booked appointment">
    {!confirmed ? <p role="status" className="text-sm text-content-hint">
      {!online || server?.error || !clinicId ? 'Could not confirm upcoming bookings.' : 'Checking bookings…'}
    </p> : next ? <>
      <p className="text-sm font-semibold text-content-title">{next.type}</p>
      <time className="block text-sm text-content-copy" dateTime={next.dueAt}>{new Date(next.dueAt).toLocaleString()}</time>
      <details key={next.id} className="text-sm text-content-copy">
        <summary className="w-fit cursor-pointer font-bold text-brand-text">Open appointment details</summary>
        <div className="mt-2 space-y-1 border-t border-hairline pt-2">
          <p>{next.patientName} · {next.durationMinutes} min · Scheduled</p>
          {next.notes && <p className="whitespace-pre-wrap">{next.notes}</p>}
          {next.createdAt && <p className="text-xs text-content-hint">Booked {new Date(next.createdAt).toLocaleString()}</p>}
        </div>
      </details>
    </> : <p className="text-sm text-content-hint">No upcoming appointments booked.</p>}
  </OverviewCard>;
}

export function PatientDossierOverview({
  patient, historyItems, partialHistory, pending, partialPending, onOpen, demoBookings, clinicId, uid, online,
  showAppointments = true,
}: {
  patient: PatientRecord;
  historyItems: HistoryItem[];
  partialHistory: boolean;
  pending: ReturnType<typeof pendingVisitCharges>;
  partialPending: boolean;
  onOpen: (view: DossierView, target: string) => void;
  demoBookings: Appointment[];
  clinicId: string | null;
  uid: string;
  online: boolean;
  showAppointments?: boolean;
}) {
  const latestVisit = historyItems.find(item => item.kind === 'visits' && item.time !== null);
  const visit = latestVisit?.kind === 'visits' ? latestVisit : undefined;
  const hasUndatedVisit = historyItems.some(item => item.kind === 'visits' && item.time === null);
  const labCount = (patient.labResults ?? []).length;
  const alerts = (patient.notes ?? '')
    .split(/(?<=[.!?])\s+|\n/)
    .map(text => text.trim())
    .filter(text => /allerg|sensitiv|contraindicat|caution|warning|aggressive|do not /i.test(text));
  const balanceDisplay = patientBalanceDisplay(patient);
  const fact = (label: string, value: string) => (
    <div className="min-w-0">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-content-faint">{label}</span>
      <p className="text-sm font-bold text-content-title break-words">{value || 'Not recorded'}</p>
    </div>
  );

  return <>
    <section aria-label="Patient quick facts" className="grid grid-cols-2 gap-4 rounded-xl border border-outline-soft bg-panel p-4 sm:grid-cols-[repeat(4,auto)_minmax(0,2fr)]">
      {fact('Patient', [patient.name, patient.gender].filter(Boolean).join(', '))}
      {fact('Weight', patient.weight ? `${patient.weight} kg` : '')}
      {fact('Status', patient.status)}
      {fact('Attending vet', patient.attendingVetName || 'Unassigned')}
      {fact('Presenting reason', patient.reason)}
    </section>

    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm ${alerts.length
      ? 'border-warning-stroke bg-warning-wash text-warning-text-deep'
      : 'border-outline-soft bg-panel text-content-copy'}`}>
      <span className="min-w-0 flex-1 break-words">
        {alerts.length ? `Allergy / caution: ${alerts.join(' ')}` : 'No allergy or caution wording found in patient notes.'}
      </span>
      <button type="button" className="vc-btn vc-btn-sm shrink-0 print:hidden"
        onClick={() => onOpen('Profile', 'dossier-profile-notes')}>Open patient notes</button>
    </div>

    {partialHistory && <p role="status" className="text-sm text-content-hint">Visit history is incomplete. More records may be available.</p>}
    <p className="text-sm text-content-hint">{unlinkedHistoryNote}</p>

    <div className="grid gap-3 sm:grid-cols-2">
      <OverviewCard title={partialHistory ? 'Most recent loaded visit' : 'Most recent visit'}>
        {visit ? <>
          <p className="text-sm font-semibold text-content-title">{visitLabel(visit.visit)}</p>
          <p className="text-xs text-content-hint">{visitDateLabel(visit.visit)} · {visit.visit.status}</p>
          {visit.visit.notes && <p className="line-clamp-2 whitespace-pre-wrap text-sm text-content-copy">{visit.visit.notes}</p>}
        </> : hasUndatedVisit ? (
          <p className="text-sm text-content-hint">Visit dates aren’t available for these records.</p>
        ) : (
          <p className="text-sm text-content-hint">{partialHistory
            ? 'No visits could be confirmed from the available history.' : 'No visits recorded.'}</p>
        )}
        <div className="flex flex-wrap gap-2 pt-1 print:hidden">
          {visit ? (
            <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Medical Details', visit.target)}>Open visit</button>
          ) : hasUndatedVisit ? (
            <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Medical Details', 'dossier-medical-title')}>Open visit history</button>
          ) : null}
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Medical Details', 'medical-records')}>
            Records and pictures ({labCount})
          </button>
        </div>
      </OverviewCard>

      <OverviewCard title="Account">
        {balanceDisplay.balance.kind === 'verified' && balanceDisplay.amount !== null ? (
          <>
            <p className="text-xl font-black text-content-title">{balanceDisplay.amount}</p>
            <p className="text-xs text-content-hint">{balanceDisplay.label}</p>
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-content-title">{balanceDisplay.text}</p>
            {balanceDisplay.note && <p className="text-xs text-warning-text-deep">{balanceDisplay.note}</p>}
          </>
        )}
        <div className="space-y-2 border-t border-hairline pt-2">
          <p className="text-xs font-bold uppercase tracking-wider text-content-faint">Pending visit charges</p>
          {partialPending && <p role="status" className="text-sm text-content-hint">Pending visit charges may be incomplete.</p>}
          {pending.length ? <ul className="space-y-2">
            {pending.map(({ visit: pendingVisit, charge }) => (
              <li key={pendingVisit.id}>
                <button type="button" className="vc-btn vc-btn-sm w-full max-w-full !justify-start !whitespace-normal break-words text-left"
                  onClick={() => onOpen('Billing', billingVisitTarget(pendingVisit))}>
                  {visitLabel(pendingVisit)} · {visitDateLabel(pendingVisit)} · {formatBillingAmount(charge.amountMinor)} pending
                </button>
              </li>
            ))}
          </ul> : !partialPending && <p className="text-sm text-content-hint">No pending visit charges.</p>}
        </div>
        <div className="pt-1 print:hidden">
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Billing', 'dossier-billing-title')}>Open billing</button>
        </div>
      </OverviewCard>

      {showAppointments && <NextBooking key={JSON.stringify([clinicId, uid, patient.id])}
        clinicId={clinicId} uid={uid} patientId={patient.id} demoBookings={demoBookings} online={online} />}
    </div>
  </>;
}
