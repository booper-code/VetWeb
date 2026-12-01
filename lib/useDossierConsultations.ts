'use client';

import { useEffect, useState } from 'react';
import type { Consultation } from '@/types';
import { CLINIC_PAGE_SIZE, subscribeDossierConsultations } from '@/lib/clinic-pages';
import type { PageStatus } from '@/lib/useClinicPages';

const empty: Consultation[] = [];

export function useDossierConsultations(
  clinicId: string | null, uid: string, patientId: string | undefined,
  kind: Parameters<typeof subscribeDossierConsultations>[3], match = '',
) {
  const enabled = !!clinicId && clinicId !== 'demo-clinic' && !!uid && !!patientId
    && ((kind !== 'legacy' && kind !== 'visit') || !!match);
  const scope = enabled ? JSON.stringify([clinicId, uid, patientId, kind, match]) : '';
  const [request, setRequest] = useState({ scope, size: CLINIC_PAGE_SIZE });
  const [result, setResult] = useState<{
    request: typeof request; records: Consultation[]; status: PageStatus;
  }>();
  if (request.scope !== scope) {
    setRequest({ scope, size: CLINIC_PAGE_SIZE });
    setResult(undefined);
  }

  useEffect(() => {
    if (!enabled || !clinicId || !patientId || request.scope !== scope) return;
    let active = true;
    let release: (() => void) | undefined;
    const fail = (denied: boolean) => {
      if (!active) return;
      setResult(previous => ({
        request, records: denied ? empty : previous?.records ?? empty,
        status: {
          busy: false, loaded: false, hasMore: !denied, accessDenied: denied,
          error: denied ? 'Access to these visits changed.' : 'Could not confirm these visits. Try again.',
        },
      }));
    };
    void subscribeDossierConsultations(clinicId, uid, patientId, kind, match, request.size, page => {
      if (active) setResult({ request, records: page.records, status: {
        loaded: true, busy: false, hasMore: page.hasMore, chronological: page.chronological, error: '',
      } });
    }, () => fail(false), () => fail(true), () => {
      if (active) setResult(previous => previous?.request === request
        ? { ...previous, status: { ...previous.status, loaded: false } } : previous);
    }).then(unsubscribe => {
      if (active) release = unsubscribe;
      else unsubscribe();
    }).catch(() => fail(false));
    return () => { active = false; release?.(); };
  }, [clinicId, uid, patientId, kind, match, enabled, request, scope]);

  const current = result?.request.scope === scope ? result : undefined;
  const status = current?.request === request ? current.status
    : { loaded: false, busy: enabled, hasMore: enabled, error: '' };
  const load = () => {
    if (!enabled || status.busy || (!status.hasMore && !status.error)) return;
    setRequest({ scope, size: request.size + (status.error ? 0 : CLINIC_PAGE_SIZE) });
  };
  return { records: current?.records ?? empty, status, load };
}
