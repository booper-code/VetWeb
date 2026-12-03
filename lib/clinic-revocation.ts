/**
 * A revocation marker is intentionally non-sensitive: it stores only a user and
 * clinic identifier. It lets the app refuse a clinic after a confirmed removal,
 * including after a reload or while offline, until membership is confirmed again
 * by the server. It never substitutes for Firestore rules.
 */
const STORAGE_KEY = 'vetcloud.clinic-revocations.v1';
const memory = new Set<string>();

const keyFor = (uid: string, clinicId: string) => JSON.stringify([uid, clinicId]);

function readStored(): string[] {
  if (typeof window === 'undefined') return [];
  const values = new Set<string>();
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const value of parsed) if (typeof value === 'string') values.add(value);
      }
    } catch { /* Storage may be unavailable; memory remains authoritative for this tab. */ }
  }
  return [...values];
}

function writeStored(values: Set<string>): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify([...values]);
  try { window.localStorage.setItem(STORAGE_KEY, serialized); } catch { /* Fall through to session storage. */ }
  try { window.sessionStorage.setItem(STORAGE_KEY, serialized); } catch { /* Memory remains authoritative for this tab. */ }
}

export function isClinicAccessRevoked(uid: string, clinicId: string): boolean {
  const key = keyFor(uid, clinicId);
  return memory.has(key) || readStored().includes(key);
}

export function revokedClinicIds(uid: string): string[] {
  const clinics = new Set<string>();
  for (const key of new Set([...memory, ...readStored()])) {
    try {
      const [owner, clinicId] = JSON.parse(key);
      if (owner === uid && typeof clinicId === 'string') clinics.add(clinicId);
    } catch { /* Ignore malformed storage from an older or manual write. */ }
  }
  return [...clinics];
}

export function markClinicAccessRevoked(uid: string, clinicId: string): void {
  const key = keyFor(uid, clinicId);
  memory.add(key);
  const stored = new Set(readStored());
  stored.add(key);
  writeStored(stored);
}

export function clearClinicAccessRevoked(uid: string, clinicId: string): void {
  const key = keyFor(uid, clinicId);
  memory.delete(key);
  const stored = new Set(readStored());
  stored.delete(key);
  writeStored(stored);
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
