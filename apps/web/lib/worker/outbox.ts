import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import { apiFetch, apiUploadWithProgress } from '../api/client';
import type { ApiError } from '../api/client';
import { keep, kept, newKey } from '../report/draft';
import type { PhotoPlace } from './place';

/**
 * Every step a field worker takes goes through this list, with or without signal. It is kept on the phone and sent in
 * order. Each step has its own key, so the server counts it once even when the answer got lost.
 */
type What = { kind: 'start' | 'resume' } | { kind: 'hold'; reason: string } | { kind: 'repair'; photo: Blob; notes: string; siteSafe: boolean; place: PhotoPlace | null };
export type Step = What & { key: string; owner: string; jobId: string; title: string; at: string; failures: number; /** The server said no. Trying again would not help. */ refused?: 'moved' | 'other' };
export type NewStep = What & { jobId: string; title: string };

const SLOT = 'worker-outbox';
type View = { steps: Step[]; ready: boolean; sending: { key: string; percent: number } | null; /** False when this browser refuses to keep things. */ safe: boolean };
let view: View = { steps: [], ready: false, sending: null, safe: true };
const watchers = new Set<() => void>();
const show = (change: Partial<View>) => { view = { ...view, ...change }; watchers.forEach((watch) => watch()); };
const watch = (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; };
const EMPTY: View = { steps: [], ready: false, sending: null, safe: true };

/** Another tab may have added or sent something, so the phone's copy is read again before each change. */
async function change(edit: (steps: Step[]) => Step[]) {
  const steps = edit(view.safe ? (await kept<Step[]>(SLOT)) ?? [] : view.steps);
  show({ steps, ready: true, safe: await keep(SLOT, steps) });
}
export async function addStep(owner: string, step: NewStep) {
  const full = { ...step, key: newKey(), owner, at: new Date().toISOString(), failures: 0 } as Step;
  await change((steps) => [...steps, full]);
  return full.key;
}
/** The step after a round of sending: gone when it was sent. */
export const stepNow = (key: string) => view.steps.find((step) => step.key === key);
export const retryStep = (key: string) => change((steps) => steps.map((step) => (step.key === key ? { ...step, refused: undefined } : step)));
export const dropStep = (key: string) => change((steps) => steps.filter((step) => step.key !== key));

async function send(step: Step) {
  const path = `/incidents/${step.jobId}`;
  if (step.kind !== 'repair') { await apiFetch(`${path}/${step.kind}`, { method: 'POST', body: JSON.stringify({ idempotencyKey: step.key, happenedAt: step.at, ...(step.kind === 'hold' ? { reason: step.reason } : {}) }) }); return; }
  const form = new FormData();
  form.set('photo', step.photo, 'repair.jpg');
  for (const [name, value] of Object.entries({ resolvedNotes: step.notes, idempotencyKey: step.key, captureAt: step.at, siteSafe: String(step.siteSafe), ...(step.place ?? {}) })) form.set(name, String(value));
  await apiUploadWithProgress(`${path}/resolution-submissions`, form, {}, (percent) => show({ sending: { key: step.key, percent } }));
}

let busy = false;
/** Sends what waits, oldest first. A lost connection stops the round; a refusal concerns only that step. */
export async function sendWaiting(owner: string, sent: () => Promise<void>) {
  if (busy || !navigator.onLine) return;
  busy = true;
  const round = async () => {
    await change((steps) => steps);
    for (const step of view.steps.filter((item) => item.owner === owner && !item.refused)) {
      show({ sending: { key: step.key, percent: 0 } });
      try {
        await send(step);
        // The jobs are read again first, so the page never falls back to an old state in between.
        await sent();
        await dropStep(step.key);
      } catch (error) {
        const { status = 0, code = '' } = error as ApiError;
        const moved = ['FORBIDDEN', 'NOT_FOUND', 'STALE_ASSIGNMENT', 'INVALID_STATE', 'INVALID_STATUS'].includes(code);
        // Anything that is not a clear no is tried again.
        const later = !moved && ![400, 409, 413, 415, 422].includes(status);
        await change((steps) => steps.map((item) => (item.key !== step.key ? item : later ? { ...item, failures: item.failures + 1 } : { ...item, refused: moved ? 'moved' as const : 'other' as const })));
        if (later) return;
        await sent();
      }
    }
  };
  // Two open tabs take turns, so a photo is not uploaded twice at once.
  try { await (navigator.locks ? navigator.locks.request('civique-outbox', { ifAvailable: true }, async (lock) => { if (lock) await round(); }) : round()); }
  finally { busy = false; show({ sending: null }); }
}

/** The waiting steps of this person. They are sent now, when the signal returns, and every half minute until all are gone. */
export function useOutbox(owner: string, sent: () => Promise<void>) {
  const now = useSyncExternalStore(watch, () => view, () => EMPTY);
  const steps = now.steps.filter((step) => step.owner === owner);
  const waiting = steps.filter((step) => !step.refused).length;
  const run = useEffectEvent(() => sendWaiting(owner, sent));
  useEffect(() => {
    void change((all) => all).then(() => run());
    const again = () => { if (!document.hidden) void run(); };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again); };
  }, [owner]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void run(), 30_000);
    return () => clearInterval(timer);
  }, [waiting]);
  return { ...now, steps, waiting };
}
