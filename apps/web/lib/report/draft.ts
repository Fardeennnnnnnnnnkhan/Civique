/** One unfinished report, kept on this device only. The photo is stored with it, which localStorage cannot do. */
export type Spot = { lat: number; lng: number; /** undefined: not checked yet. null: outside the city. */ ward?: string | null; /** Set while the phone's own location is unchanged. */ gpsAt?: string };
export type Question = { id: string; prompt: string; options: string[] };
export type Advice = { category: string; questions: Question[]; builtIn: boolean };
export type Draft = {
  key: string;
  owner: string | null;
  startedAt: string;
  step: number;
  photo: Blob | null;
  photoName: string;
  advice: Advice | null;
  spot: Spot | null;
  landmark: string;
  category: string;
  text: string;
  answers: Record<string, string>;
  email: string;
  consent: boolean;
  joined: { id: string; trackingId: string } | null;
  /** The "Is it one of these?" question has been answered, or there was nothing to ask. */
  checked: boolean;
  /** The person asked to send it while offline. */
  queued: boolean;
};

/** randomUUID exists only on secure pages, and a phone on the office network may open the test site without one. */
export function newKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export const newDraft = (): Draft => ({ key: newKey(), owner: null, startedAt: new Date().toISOString(), step: 0, photo: null, photoName: '', advice: null, spot: null, landmark: '', category: '', text: '', answers: {}, email: '', consent: false, joined: null, checked: false, queued: false });
export const isStarted = (draft: Draft) => Boolean(draft.photo || draft.spot || draft.text);

const KEEP_MS = 7 * 86_400_000;
const STORE = 'drafts';
const SLOT = 'report';

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('civique', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => { database.close(); resolve(request.result); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  });
}

/** Private windows may refuse storage. Reporting still works, only without a saved draft. */
export const saveDraft = (draft: Draft) => run('readwrite', (store) => store.put(draft, SLOT)).then(() => true, () => false);
export const clearDraft = () => run('readwrite', (store) => store.delete(SLOT)).then(() => true, () => false);
export async function loadDraft(): Promise<Draft | null> {
  const draft = await run<Draft | undefined>('readonly', (store) => store.get(SLOT)).catch(() => undefined);
  if (!draft) return null;
  if (Date.now() - Date.parse(draft.startedAt) < KEEP_MS) return { ...newDraft(), ...draft };
  await clearDraft();
  return null;
}
