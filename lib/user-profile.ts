import { initializeFirebase } from '@/lib/firebase';
import { isValidSignatureDataUrl } from '@/lib/signature';

const accountProfileRef = (
  fs: typeof import('firebase/firestore'),
  db: import('firebase/firestore').Firestore,
  uid: string,
) => fs.doc(db, 'users', uid, 'profile', 'account');

export async function loadUserSignature(uid: string): Promise<string | null> {
  if (!uid) return null;
  const { db, firestore } = await initializeFirebase();
  const snap = await firestore.getDoc(accountProfileRef(firestore, db, uid));
  if (!snap.exists()) return null;
  const value = snap.data()?.signatureDataUrl;
  return isValidSignatureDataUrl(value) ? value : null;
}

export async function saveUserSignature(uid: string, signatureDataUrl: string): Promise<string> {
  if (!uid) throw new Error('Sign in before saving your e-signature.');
  if (!isValidSignatureDataUrl(signatureDataUrl)) {
    throw new Error('Signature must be a valid transparent PNG within the size limit.');
  }
  const { db, firestore } = await initializeFirebase();
  await firestore.setDoc(accountProfileRef(firestore, db, uid), {
    signatureDataUrl,
    updatedAt: firestore.serverTimestamp(),
  });
  return signatureDataUrl;
}

export async function deleteUserSignature(uid: string): Promise<void> {
  if (!uid) throw new Error('Sign in before removing your e-signature.');
  const { db, firestore } = await initializeFirebase();
  await firestore.deleteDoc(accountProfileRef(firestore, db, uid));
}
