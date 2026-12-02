"use client";

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PatientRecord } from '@/types';
import { patientSearchMatch } from '@/lib/patient-search-values';
import { useClinicScan, type ClinicScanPage } from '@/lib/useClinicScan';

export type ClinicPatientSearchProps = {
  online: boolean;
  isCurrent: () => boolean;
  load: (after: string | null) => Promise<ClinicScanPage<PatientRecord, string>>;
  onOpenPatient: (id: string, stillOpen: () => boolean, origin: HTMLButtonElement) => Promise<void>;
  choosingForVisit?: boolean;
  /** A local-filter action asking this panel to run a clinic-wide search. */
  request?: { query: string; nonce: number } | null;
};

export function ClinicPatientSearch({ online, isCurrent, load, onOpenPatient, choosingForVisit, request }: ClinicPatientSearchProps) {
  const [query, setQuery] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  const opening = useRef<symbol | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const handledRequest = useRef(0);
  const canRead = () => online && isCurrent();
  const { state, start, next, reset } = useClinicScan({ load, select: patientSearchMatch, identify: match => match.id, isCurrent: canRead });

  useEffect(() => () => { opening.current = null; }, []);

  function clearOpening() {
    opening.current = null;
    setOpeningId(null);
    setOpenError(false);
  }

  function changeQuery(value: string) {
    setQuery(value);
    setTooShort(false);
    clearOpening();
    reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRead()) return;
    clearOpening();
    const normalized = query.trim().toLowerCase();
    setTooShort(normalized.length < 2);
    if (normalized.length < 2) reset();
    else start(normalized);
  }

  useEffect(() => {
    if (!request || request.nonce === handledRequest.current) return;
    handledRequest.current = request.nonce;
    let active = true;
    // Defer the state update so the effect only synchronizes the incoming request.
    void Promise.resolve().then(() => {
      if (!active || !canRead()) return;
      const normalized = request.query.trim().toLowerCase();
      setQuery(request.query);
      setTooShort(normalized.length < 2);
      clearOpening();
      reset();
      if (normalized.length >= 2) start(normalized);
      field.current?.focus();
    });
    return () => { active = false; };
    // The nonce is the trigger; the handler closures intentionally read the current render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function open(id: string, origin: HTMLButtonElement) {
    if (!canRead() || opening.current !== null) return;
    const request = Symbol();
    opening.current = request;
    const stillOpen = () => opening.current === request && canRead();
    setOpeningId(id);
    setOpenError(false);
    try {
      await onOpenPatient(id, stillOpen, origin);
    } catch {
      if (stillOpen()) setOpenError(true);
    } finally {
      if (stillOpen()) {
        opening.current = null;
        setOpeningId(null);
      }
    }
  }

  return (
    <section data-workspace-entry className="space-y-2 rounded-[14px] border border-line bg-panel p-3" aria-label="Clinic-wide patient search">
      <h3 className="font-bold text-ink">Search all clinic patients</h3>
      {!online ? <p role="status" className="text-sm text-muted">
        Offline: use Filter loaded records to search records already on this device. Clinic-wide search requires a connection.
      </p> : <>
        <p className="text-sm text-muted">Clinic-wide search of active and discharged records by patient name, owner name, or patient ID. The header filter only narrows records already loaded below.</p>
        <form aria-label="Search clinic patients" onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <input ref={field} type="search" aria-label="Patient name, owner name, or patient ID" value={query}
            maxLength={150} onChange={event => changeQuery(event.target.value)}
            className="vc-input min-w-0 flex-1 [&::-webkit-search-cancel-button]:hidden" placeholder="Name, owner, or patient ID" />
          <button type="submit" className="vc-btn vc-btn-primary">Search</button>
          {query && <button type="button" className="vc-btn vc-btn-sm" onClick={() => {
            changeQuery('');
            field.current?.focus();
          }}>Clear search</button>}
        </form>
        {tooShort && <p role="status" className="text-sm text-muted">Enter at least two characters.</p>}
        {state.phase !== 'idle' && <p role="status" className="text-sm text-muted">
          {state.checked} {state.checked === 1 ? 'patient' : 'patients'} checked.{' '}
          {state.phase === 'loading' && 'Searching…'}
          {state.phase === 'partial' && 'Partial results. More clinic records may remain.'}
          {state.phase === 'error' && 'Search stopped before completion. Retry to continue.'}
          {state.phase === 'complete' && (state.matches.length ? 'Search complete.' : 'No matching patients.')}
        </p>}
        {openError && <p role="alert" className="text-sm text-warning-text-deep">Could not open this patient. Try again or run a new search.</p>}
        {state.matches.length > 0 && <ul className="max-h-80 space-y-1 overflow-y-auto" aria-label="Matching patients">
          {state.matches.map(match => <li key={match.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
            <div className="min-w-0 break-words">
              <p className="font-semibold text-ink">{match.name}</p>
              <p className="text-xs text-muted">{match.ownerName || 'Owner not recorded'} · {match.id} · {match.status}</p>
            </div>
            <button type="button" className="vc-btn" onClick={event => void open(match.id, event.currentTarget)} disabled={openingId !== null}
              aria-label={`${choosingForVisit ? 'Choose' : 'Open'} patient ${match.name} (${match.id})`}>
              {openingId === match.id ? 'Opening…' : choosingForVisit ? 'Choose patient' : 'Open patient'}
            </button>
          </li>)}
        </ul>}
        {state.phase === 'partial' && <button type="button" className="vc-btn" onClick={next}>Continue search</button>}
        {state.phase === 'error' && <button type="button" className="vc-btn" onClick={next}>Retry search</button>}
      </>}
    </section>
  );
}
