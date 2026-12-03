"use client";

import { useEffect, useRef, useState } from 'react';
import type { QueryDocumentSnapshot, DocumentData, QueryConstraint } from 'firebase/firestore';
import { initializeFirebase } from '@/lib/firebase';

type Event = { id: string; actorUid: string; action: string; entityType: string; entityId: string; seq: number; time?: { toDate: () => Date } };
const payrollLabels: Record<string, string> = { staff: 'Staff profile', payProfiles: 'Pay rate', payrollPeriods: 'Payroll period' };
const eventAction = (event: Event) => event.entityType === 'payrollPeriods' && event.action === 'update' ? 'close' : event.action;
export function AuditLogView({ clinicId, searchQuery }: { clinicId: string; searchQuery: string }) {
  const [events, setEvents] = useState<Event[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [more, setMore] = useState(true);
  const cursor = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const scope = useRef(0);
  const locked = useRef(false);
  async function load(version = scope.current) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError('');
    try {
      const { db, firestore: fs } = await initializeFirebase();
      const constraints: QueryConstraint[] = [fs.orderBy('time', 'desc'), fs.limit(25)];
      if (cursor.current) constraints.push(fs.startAfter(cursor.current));
      const page = await fs.getDocs(fs.query(fs.collection(db, 'clinics', clinicId, 'auditEvents'), ...constraints));
      if (version !== scope.current) return;
      const incoming = page.docs.map(document => ({ ...document.data(), id: document.id } as Event));
      setEvents(previous => {
        const ids = new Set(previous.map(event => event.id));
        return [...previous, ...incoming.filter(event => !ids.has(event.id))];
      });
      cursor.current = page.docs.at(-1) ?? cursor.current;
      setMore(page.size === 25);
    } catch {
      if (version === scope.current) setError('Could not load audit events. Check your connection and clinic access.');
    } finally {
      if (version === scope.current) { locked.current = false; setBusy(false); }
    }
  }
  useEffect(() => {
    const version = ++scope.current;
    void Promise.resolve().then(() => {
      if (version !== scope.current) return;
      setEvents([]); cursor.current = null; locked.current = false;
      void load(version);
    });
    return () => { scope.current += 1; };
    // The clinic-keyed parent remounts this view; no user data is shared across scopes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicId]);
  const q = searchQuery.trim().toLowerCase();
  const visible = events.filter(event => `${eventAction(event)} ${payrollLabels[event.entityType] ?? ''} ${event.entityType} ${event.entityId} ${event.actorUid}`.toLowerCase().includes(q));
  return <section className="min-w-0 space-y-4">
    <div className="vc-page-heading">
      <div>
        <p className="vc-kicker">Administration / audit</p>
        <h1>Clinical audit trail</h1>
        <p>Change history for patients, inventory, consultations, appointments, staff profiles, pay rates and payroll periods. Events cannot be edited or deleted through application rules. Posted payroll transactions have a separate Ledger history.</p>
      </div>
      <div className="vc-lead-action flex flex-wrap gap-2">
        <span className="vc-badge vc-badge-blue">{events.length} loaded</span>
        <span className="vc-badge">{visible.length} shown</span>
      </div>
    </div>
    <section className="vc-card vc-section">
      <div className="vc-section-head">
        <div>
          <h2>Loaded events</h2>
          <p>Search covers the {events.length} loaded events. Newest events first.</p>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
      <div className="vc-table-wrap">
        <table className="vc-table">
          <thead><tr>{['Time', 'Action', 'Record', 'Revision', 'Actor UID'].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{visible.map(event => <tr key={event.id}>
            <td>{event.time?.toDate?.().toLocaleString() ?? 'Pending'}</td>
            <td><span className="vc-badge">{eventAction(event)}</span></td>
            <td className="max-w-xs break-all">
              <strong>{payrollLabels[event.entityType] ?? event.entityType}</strong>
              <small className="font-mono">{event.entityId}</small>
            </td>
            <td>{event.seq}</td>
            <td className="max-w-xs break-all font-mono text-xs">{event.actorUid}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {!visible.length && !busy && <p className="vc-empty">No matching loaded events.</p>}
      {(more || error) && <button type="button" disabled={busy} onClick={() => void load()}
        className="vc-btn justify-self-start">
        {busy ? 'Loading audit events…' : error ? 'Retry audit events' : 'Load more audit events'}
      </button>}
    </section>
  </section>;
}
