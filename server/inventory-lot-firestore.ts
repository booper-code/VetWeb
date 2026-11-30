import { FieldValue, Timestamp, type CollectionReference, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore';
import type * as Client from 'firebase/firestore';

// The shared audited writers use this small subset of the Web SDK. Translate
// reference creation and timestamps at the server boundary; the Admin SDK
// owns the actual read/write transaction.
const transactions = new WeakMap<Client.Transaction, Transaction>();

export function browserTransaction(tx: Transaction): Client.Transaction {
  const adapter = {
    async get(ref: DocumentReference) {
      const snapshot = await tx.get(ref);
      return { data: () => snapshot.data(), exists: () => snapshot.exists };
    },
    set: tx.set.bind(tx),
    delete: tx.delete.bind(tx),
  } as unknown as Client.Transaction;
  transactions.set(adapter, tx);
  return adapter;
}

export function adminTransaction(tx: Client.Transaction): Transaction {
  const admin = transactions.get(tx);
  if (!admin) throw new Error('Expected an Admin transaction.');
  return admin;
}

export function adminFirestore(db: Firestore) {
  const fs = {
    doc: (parent: Firestore | CollectionReference, ...path: string[]) =>
      path.length ? (parent as Firestore).doc(path.join('/')) : (parent as CollectionReference).doc(),
    collection: (store: Firestore, ...path: string[]) => store.collection(path.join('/')),
    runTransaction: <T>(store: Firestore, run: (tx: Client.Transaction) => Promise<T>) =>
      store.runTransaction(tx => run(browserTransaction(tx))),
    getDocFromServer: (ref: DocumentReference) => ref.get(),
    serverTimestamp: FieldValue.serverTimestamp,
    Timestamp,
  };
  return { db: db as unknown as Client.Firestore, fs: fs as unknown as typeof Client };
}
