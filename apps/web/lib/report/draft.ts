/** One unfinished report, kept on this device only. The photo is stored with it, which localStorage cannot do. */
export type Spot = { lat: number; lng: number; /** undefined: not checked yet. null: outside the city. */ ward?: string | null; /** Set while the phone's own location is unchanged. */ gpsAt?: string };
export type Question = { id: string; prompt: string; options: string[]; reason?: string };
/** What the AI said about the photo. Anything it left out is null or empty, and is not shown. */
export type Insights = {
  /** The type it suggests, or null when it has none to suggest. */
  category: string | null;
  notCivic: boolean; reason: string | null; title: string | null; summary: string | null; severity: string | null; confidence: number | null; rationale: string | null;
  observations: string[]; hazards: string[]; impact: string | null; action: string | null;
  alternatives: Array<{ category: string; confidence: number | null; reason: string | null }>;
  photo: { verdict: string; confidence: number | null; signals: string[]; limitations: string[] } | null;
};
export type Advice = { category: string | null; questions: Question[]; builtIn: boolean; insights?: Insights | null };
export type Catalog = Record<string, Question[]>;
export type Draft = {
  key: string;
  owner: string | null;
  startedAt: string;
  step: number;
  photo: Blob | null;
  photoName: string;
  advice: Advice | null;
  /** Civique's own questions for every type, kept here so they also work offline. */
  catalog: Catalog | null;
  spot: Spot | null;
  landmark: string;
  category: string;
  text: string;
  /** LOW to CRITICAL, or empty when the person is not sure. */
  urgency: string;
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

export const newDraft = (catalog: Catalog | null = null): Draft => ({ key: newKey(), owner: null, startedAt: new Date().toISOString(), step: 0, photo: null, photoName: '', advice: null, catalog, spot: null, landmark: '', category: '', text: '', urgency: '', answers: {}, email: '', consent: false, joined: null, checked: false, queued: false });
export const isStarted = (draft: Draft) => Boolean(draft.photo || draft.spot || draft.text);

/** The AI's questions while its type is kept, otherwise Civique's own for the chosen type. */
export function questionsFor(draft: Draft): { questions: Question[]; builtIn: boolean } {
  const { advice, category, catalog } = draft;
  if (category && advice?.category === category && advice.questions.length) return { questions: advice.questions, builtIn: advice.builtIn };
  return { questions: catalog?.[category] ?? [], builtIn: true };
}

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

/** Other things kept on this device, each under its own name. */
export const keep = (slot: string, value: unknown) => run('readwrite', (store) => store.put(value, slot)).then(() => true, () => false);
export const kept = <T,>(slot: string) => run<T | undefined>('readonly', (store) => store.get(slot)).catch(() => undefined);
export const forget = (slot: string) => run('readwrite', (store) => store.delete(slot)).then(() => true, () => false);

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
