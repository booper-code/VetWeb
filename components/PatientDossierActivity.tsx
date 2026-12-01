import { useEffect, useState, type ReactNode } from 'react';
import { ZoomIn } from 'lucide-react';
import type { Appointment, Consultation, LabResult, PatientRecord } from '@/types';
import { subscribePatientBookings } from '@/lib/appointments';
import { formatBillingAmount } from '@/lib/billing-values';
import { compareConsultationHistory, consultationAttribution, consultationTime, legacyConsultationSortDate } from '@/lib/consultation-values';
import { visitDateLabel, visitLabel } from '@/components/ClinicalActivity';
import { StoredImage } from '@/components/StoredImage';
import { openStoredImage } from '@/lib/imageStore';

export const dossierViews = ['Overview', 'History', 'Billing', 'Profile'] as const;
export type DossierView = typeof dossierViews[number];

export type HistoryItem = (
  | { kind: 'visits'; visit: Consultation }
  | { kind: 'labs'; lab: LabResult }
) & { target: string; time: number | null };
export const billingVisitTarget = (visit: Consultation) => `dossier-billing-${visit.id}`;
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
  patientNames?: ReadonlyMap<string, string | null>,
) {
  let uncertain = false;
  const visits = consultations.filter(visit => {
    const attribution = consultationAttribution(visit, patient, patientNames);
    if (attribution === 'uncertain') uncertain = true;
    return attribution === 'linked' || attribution === 'legacy';
  });
  if (!chronological) visits.sort(compareConsultationHistory);
  const byDate = (a: HistoryItem, b: HistoryItem) => a.time === b.time ? 0 : (b.time ?? -Infinity) - (a.time ?? -Infinity);
  const visitItems: HistoryItem[] = visits.map(visit => ({
    kind: 'visits', visit, time: consultationTime(visit), target: `dossier-visit-${visit.id}`,
  }));
  const labItems: HistoryItem[] = (patient.labResults ?? []).map((lab, index) => ({
    kind: 'labs', lab, time: labHistoryTime(lab.date), target: `dossier-lab-${index}`,
  }));
  const pending = pendingVisitCharges(visits, patient.id);
  return { items: [...visitItems, ...labItems].sort(byDate), pending, uncertain };
}

export function DossierLabCard({ lab, id, triggerToast }: {
  lab: LabResult; id: string; triggerToast: (message: string) => void;
}) {
  return (
    <article id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-xl border border-outline-soft bg-panel p-4 sm:flex-row">
      {lab.imageUrl && (
        <button type="button" className="group relative h-32 w-full shrink-0 overflow-hidden rounded-lg border border-outline bg-slate-900 sm:w-32"
          aria-label={`Enlarge ${lab.testName}`}
          onClick={() => {
            if (!lab.imageUrl) return;
            void openStoredImage(lab.imageUrl).catch(error => {
              triggerToast(error instanceof Error ? error.message : 'Could not open the lab document.');
            });
          }}>
          <StoredImage value={lab.imageUrl} className="h-full w-full object-cover" alt="Lab Document" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
            <ZoomIn className="h-6 w-6 text-white" aria-hidden="true" />
          </span>
        </button>
      )}
      <div className="min-w-0 flex-1 space-y-2 break-words">
        <p className="text-[11px] font-semibold text-content-hint">Lab result</p>
        <h4 id={`${id}-title`} className="text-sm font-bold text-content-title">{lab.testName}</h4>
        <p className="text-xs text-content-hint">{lab.date?.trim() ? `Logged: ${lab.date}` : 'Date not recorded'}</p>
        {lab.findings && <p className="whitespace-pre-wrap text-xs leading-relaxed text-content-copy">{lab.findings}</p>}
        <dl className="flex flex-wrap gap-2">
          {Object.entries(lab.metrics ?? {}).filter(([, value]) => value).map(([key, value]) => (
            <div key={key} className="flex flex-wrap gap-2 rounded-md border border-outline-soft bg-panel-subtle px-2 py-1 text-xs">
              <dt className="font-semibold text-content-hint">{key}</dt>
              <dd className="font-bold text-content-heading">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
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
  patient, history, partialHistory, legacyHistoryNote, pending, partialPending, onOpen, demoBookings, clinicId, uid, online,
}: {
  patient: PatientRecord;
  history: ReturnType<typeof patientDossierHistory>;
  partialHistory: boolean;
  legacyHistoryNote?: string;
  pending: ReturnType<typeof pendingVisitCharges>;
  partialPending: boolean;
  onOpen: (view: DossierView, target: string) => void;
  demoBookings: Appointment[];
  clinicId: string | null;
  uid: string;
  online: boolean;
}) {
  const latestVisit = history.items.find(item => item.kind === 'visits' && item.time !== null);
  const visit = latestVisit?.kind === 'visits' ? latestVisit : undefined;
  const latestLab = history.items.find(item => item.kind === 'labs' && item.time !== null);
  const lab = latestLab?.kind === 'labs' ? latestLab : undefined;
  const hasUndatedVisit = history.items.some(item => item.kind === 'visits' && item.time === null);
  const soleLab = history.items.filter(item => item.kind === 'labs');
  const loneLab = soleLab.length === 1 ? soleLab[0] : undefined;
  const sourceLab = lab ?? loneLab;
  const uncertainHistory = partialHistory || history.uncertain || !!legacyHistoryNote;

  return <>
    {partialHistory && <p role="status" className="text-sm text-content-hint">Visit history is incomplete. More records may be available.</p>}
    {legacyHistoryNote && <p className="text-sm text-content-hint">{legacyHistoryNote}</p>}
    {history.uncertain && <p role="status" className="text-sm text-content-hint">Unverified legacy notes are excluded from this chart. Review them in the clinic’s Consultation history.</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <OverviewCard title={uncertainHistory ? 'Most recent confirmed visit or note' : 'Most recent visit or note'}>
        {visit ? <>
          <p className="text-sm font-semibold text-content-title">{visitLabel(visit.visit)} <span className="font-normal text-content-hint">· {visit.visit.status}</span></p>
          <p className="text-sm text-content-copy">{visitDateLabel(visit.visit)}</p>
          {visit.visit.notes && <p className="line-clamp-2 whitespace-pre-wrap text-sm text-content-copy">{visit.visit.notes}</p>}
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('History', visit.target)}>Open visit</button>
        </> : hasUndatedVisit ? <>
          <p className="text-sm text-content-hint">Visit dates aren’t available for these records.</p>
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('History', 'dossier-history-title')}>Open visit history</button>
        </> : patient.notes?.trim() ? <p className="text-sm text-content-hint">See the patient notes below.</p>
          : <p className="text-sm text-content-hint">{uncertainHistory
            ? 'No visits or clinical notes could be confirmed from the available history.' : 'No visits or clinical notes recorded.'}</p>}
      </OverviewCard>
      <OverviewCard title={sourceLab && lab ? 'Latest lab result' : 'Lab results'}>
        {sourceLab?.kind === 'labs' ? <>
          <p className="text-sm font-semibold text-content-title">{sourceLab.lab.testName}</p>
          <p className="text-sm text-content-copy">{sourceLab.lab.date?.trim() || 'Date not recorded'}</p>
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('History', sourceLab.target)}>Open lab result</button>
        </> : soleLab.length ? <>
          <p className="text-sm text-content-hint">These lab records don’t have sortable dates.</p>
          <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('History', 'dossier-history-title')}>Open lab history</button>
        </> : <p className="text-sm text-content-hint">No lab results recorded.</p>}
      </OverviewCard>
      <NextBooking key={JSON.stringify([clinicId, uid, patient.id])}
        clinicId={clinicId} uid={uid} patientId={patient.id} demoBookings={demoBookings} online={online} />
      <OverviewCard title="Billing attention">
        {partialPending && <p role="status" className="text-sm text-content-hint">Pending visit charges may be incomplete.</p>}
        {pending.length ? <ul className="space-y-2">
          {pending.map(({ visit, charge }) => (
            <li key={visit.id}>
              <button type="button" className="vc-btn vc-btn-sm max-w-full whitespace-normal text-left"
                onClick={() => onOpen('Billing', billingVisitTarget(visit))}>
                {visitLabel(visit)} · {visitDateLabel(visit)} · {formatBillingAmount(charge.amountMinor)} pending
              </button>
            </li>
          ))}
        </ul> : !partialPending && <p className="text-sm text-content-hint">No pending visit charges.</p>}
        <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Billing', 'dossier-billing-title')}>Open billing</button>
      </OverviewCard>
    </div>
    {!!patient.notes?.trim() && <OverviewCard title="Documented patient notes">
      <p className="line-clamp-3 whitespace-pre-wrap text-sm text-content-copy">{patient.notes}</p>
      <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpen('Profile', 'dossier-profile-notes')}>Open patient notes</button>
    </OverviewCard>}
  </>;
}
