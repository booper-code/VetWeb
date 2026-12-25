import type { UserAccountProfile } from '@/types';
import { initializeFirebase } from '@/lib/firebase';
import { isValidSignatureDataUrl } from '@/lib/signature';

const accountProfileRef = (
  fs: typeof import('firebase/firestore'),
  db: import('firebase/firestore').Firestore,
  uid: string,
) => fs.doc(db, 'users', uid, 'profile', 'account');

function normalizeProfile(raw: Record<string, unknown> | undefined): UserAccountProfile {
  if (!raw) return {};
  const str = (key: string, max: number) =>
    typeof raw[key] === 'string' ? (raw[key] as string).trim().slice(0, max) : undefined;
  const sig = isValidSignatureDataUrl(raw.signatureDataUrl) ? raw.signatureDataUrl : null;
  return {
    displayName: str('displayName', 120),
    prcLicense: str('prcLicense', 60),
    ptrNumber: str('ptrNumber', 60),
    tinNumber: str('tinNumber', 60),
    s2Number: str('s2Number', 60),
    signatureDataUrl: sig,
  };
}

function buildPayload(profile: UserAccountProfile, serverTimestamp: unknown): Record<string, unknown> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp };
  if (profile.displayName !== undefined) {
    const val = profile.displayName.trim();
    if (val.length > 120) throw new Error('Display name is limited to 120 characters.');
    payload.displayName = val;
  }
  const licenseFields: (keyof Pick<UserAccountProfile, 'prcLicense' | 'ptrNumber' | 'tinNumber' | 's2Number'>)[] = [
    'prcLicense',
    'ptrNumber',
    'tinNumber',
    's2Number',
  ];
  for (const field of licenseFields) {
    if (profile[field] !== undefined) {
      const val = profile[field]!.trim();
      if (val.length > 60) throw new Error(`${field} is limited to 60 characters.`);
      payload[field] = val;
    }
  }
  if (profile.signatureDataUrl) {
    if (!isValidSignatureDataUrl(profile.signatureDataUrl)) {
      throw new Error('Signature must be a valid transparent PNG within the size limit.');
    }
    payload.signatureDataUrl = profile.signatureDataUrl;
  }
  return payload;
}

export async function loadUserAccountProfile(uid: string): Promise<UserAccountProfile> {
  if (!uid) return {};
  const { db, firestore } = await initializeFirebase();
  const snap = await firestore.getDoc(accountProfileRef(firestore, db, uid));
  if (!snap.exists()) return {};
  return normalizeProfile(snap.data() as Record<string, unknown>);
}

export async function saveUserAccountProfile(
  uid: string,
  patch: Partial<UserAccountProfile>,
  current: UserAccountProfile = {},
): Promise<UserAccountProfile> {
  if (!uid) throw new Error('Sign in before saving your account profile.');
  const merged: UserAccountProfile = { ...current, ...patch };
  const { auth, db, firestore } = await initializeFirebase();
  const payload = buildPayload(merged, firestore.serverTimestamp());
  await firestore.setDoc(accountProfileRef(firestore, db, uid), payload);

  if (patch.displayName !== undefined && auth.currentUser && auth.currentUser.uid === uid) {
    const trimmed = patch.displayName.trim();
    if (trimmed && trimmed !== (auth.currentUser.displayName ?? '')) {
      const { updateProfile } = await import('firebase/auth');
      await updateProfile(auth.currentUser, { displayName: trimmed });
    }
  }
  return normalizeProfile(payload);
}

export async function loadUserSignature(uid: string): Promise<string | null> {
  const profile = await loadUserAccountProfile(uid);
  return profile.signatureDataUrl ?? null;
}

export async function saveUserSignature(
  uid: string,
  signatureDataUrl: string,
  current: UserAccountProfile = {},
): Promise<UserAccountProfile> {
  if (!isValidSignatureDataUrl(signatureDataUrl)) {
    throw new Error('Signature must be a valid transparent PNG within the size limit.');
  }
  return saveUserAccountProfile(uid, { signatureDataUrl }, current);
}

export async function deleteUserSignature(
  uid: string,
  current: UserAccountProfile = {},
): Promise<UserAccountProfile> {
  if (!uid) throw new Error('Sign in before removing your e-signature.');
  const hasOtherFields = Boolean(
    current.displayName?.trim()
    || current.prcLicense?.trim()
    || current.ptrNumber?.trim()
    || current.tinNumber?.trim()
    || current.s2Number?.trim(),
  );
  if (!hasOtherFields) {
    const { db, firestore } = await initializeFirebase();
    await firestore.deleteDoc(accountProfileRef(firestore, db, uid));
    return {};
  }
  return saveUserAccountProfile(uid, { signatureDataUrl: null }, current);
}
