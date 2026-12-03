/**
 * A revocation marker stores only a user and clinic identifier and an opaque
 * generation. It lets the app refuse a clinic after a confirmed removal,
 * including after a reload or while offline, until membership is confirmed again
 * by the server. It never substitutes for Firestore rules.
 */
const STORAGE_KEY = 'vetcloud.clinic-revocations.v1';
const storageNames = ['localStorage', 'sessionStorage'] as const;
type Revocation = { generation: string; revoked: boolean };
const memory = new Map<string, Revocation>();

const keyFor = (uid: string, clinicId: string) => JSON.stringify([uid, clinicId]);

function readStored(storage: Storage): Map<string, Revocation> {
  const values = new Map<string, Revocation>();
  const raw = storage.getItem(STORAGE_KEY);
  let parsed: unknown;
  try { parsed = JSON.parse(raw ?? '[]'); } catch { return values; }
  if (!Array.isArray(parsed)) return values;
  for (const entry of parsed) {
    if (typeof entry === 'string') {
      values.set(entry, { generation: 'legacy', revoked: true });
    } else if (Array.isArray(entry)) {
      const [key, generation, revoked] = entry;
      if (typeof key === 'string' && typeof generation === 'string' && typeof revoked === 'boolean') {
        values.set(key, { generation, revoked });
      }
    }
  }
  return values;
}

function* availableStores() {
  if (typeof window === 'undefined') return;
  for (const name of storageNames) {
    try {
      const storage = window[name];
      if (storage) yield { storage, values: readStored(storage) };
    } catch { /* Storage may be unavailable; memory remains authoritative for this tab. */ }
  }
}

function updateRevocation(key: string, update: (previous?: Revocation) => Revocation | undefined): void {
  const next = update(memory.get(key));
  if (next) memory.set(key, next);
  for (const { storage, values } of availableStores()) {
    const previous = values.get(key);
    const next = update(previous);
    if (next === previous || !next) continue;
    values.set(key, next);
    const serialized = JSON.stringify([...values].map(([key, { generation, revoked }]) => [key, generation, revoked]));
    try { storage.setItem(STORAGE_KEY, serialized); } catch { /* Continue with the other store and memory. */ }
  }
}

function revocationRecords() {
  return [memory, ...Array.from(availableStores(), ({ values }) => values)];
}

export function captureClinicRevocation(uid: string, clinicId: string) {
  const key = keyFor(uid, clinicId);
  const generations = () => revocationRecords().map(records => records.get(key)?.generation);
  const known = new Set(generations());
  // Clearing a marker after fresh confirmation retains its generation, so an
  // older request still sees an intervening revocation even if it was cleared.
  const isCurrent = () => generations().every(generation => known.has(generation) || generation === undefined);
  return {
    isCurrent,
    clearConfirmed() {
      if (!isCurrent()) return false;
      updateRevocation(key, previous => previous?.revoked && known.has(previous.generation)
        ? { ...previous, revoked: false }
        : previous);
      return isCurrent();
    },
  };
}

export function isClinicAccessRevoked(uid: string, clinicId: string): boolean {
  const key = keyFor(uid, clinicId);
  return revocationRecords().some(records => records.get(key)?.revoked);
}

export function revokedClinicIds(uid: string): string[] {
  const clinics = new Set<string>();
  for (const records of revocationRecords()) {
    for (const [key, { revoked }] of records) {
      if (!revoked) continue;
      try {
        const [owner, clinicId] = JSON.parse(key);
        if (owner === uid && typeof clinicId === 'string') clinics.add(clinicId);
      } catch { /* Ignore malformed storage from an older or manual write. */ }
    }
  }
  return [...clinics];
}

export function markClinicAccessRevoked(uid: string, clinicId: string): void {
  const revocation = { generation: crypto.randomUUID(), revoked: true };
  updateRevocation(keyFor(uid, clinicId), () => revocation);
}

/**
 * Only a server-confirmed deletion is revocation. A cached snapshot can be an
 * empty offline cache, and listener errors can be transient connectivity loss.
 */
export function isConfirmedMembershipRevocation({ fromCache, exists }: {
  fromCache: boolean;
  exists: boolean;
}): boolean {
  return !fromCache && !exists;
}
