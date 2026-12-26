import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { failure } from '../incidents';
import type { LoadState } from '../incidents';
import { keep, kept } from '../report/draft';
import type { Step } from './outbox';

export type JobState = 'new' | 'started' | 'hold' | 'returned' | 'stopped';
export type FieldJob = {
  id: string; publicTrackingId: string; category: string; status: string; priority: string; latitude: number; longitude: number; reportCount: number; slaDeadline: string | null; deadlinePausedAt: string | null; ward: { name: string } | null;
  state: JobState; started: boolean; title: string | null; description: string | null; landmark: string | null; photoUrl: string | null; startedAt: string | null; dueAt: string | null; heldAt: string | null; holdReason: string | null; note: string | null;
  back: { byCitizen: boolean; reason: string | null; category: 'NOTHING_DONE' | 'DONE_BADLY' | 'CAME_BACK' | 'WRONG_PLACE' | null; photoUrl: string | null } | null;
};
export type SentRepair = { id: string; submittedAt: string; notes: string; photoUrl: string | null; result: 'checking' | 'waiting' | 'fixed' | 'back'; reason: string | null; byCitizen: boolean; title: string | null; incident: { publicTrackingId: string; category: string; ward: { name: string } | null } };

/** The job as it is on this phone: steps that wait for a signal already count here. A sent repair takes the job off the list. */
export function withSteps(job: FieldJob, steps: Step[]): FieldJob | null {
  let now: FieldJob = job;
  for (const step of steps) {
    if (step.jobId !== job.id || step.refused || job.state === 'stopped') continue;
    if (step.kind === 'repair') return null;
    if (step.kind === 'hold') now = { ...now, state: 'hold', heldAt: step.at, holdReason: step.reason };
    else now = { ...now, state: step.kind === 'start' || now.started ? 'started' : now.back ? 'returned' : 'new', started: step.kind === 'start' || now.started, startedAt: now.startedAt ?? step.at, heldAt: null, holdReason: null };
  }
  return now;
}

const SLOT = 'worker-jobs';
type Kept = { owner: string; at: string; jobs: FieldJob[] };
/** The open jobs. The last list is kept on the phone and shown, with its time, when the server cannot be reached. */
export function useFieldJobs(owner: string) {
  const [jobs, setJobs] = useState<FieldJob[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [oldFrom, setOldFrom] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ jobs: FieldJob[] }>('/work-orders/open');
      setJobs(data.jobs);
      setState('ready');
      setOldFrom(null);
      await keep(SLOT, { owner, at: new Date().toISOString(), jobs: data.jobs } satisfies Kept);
    } catch (error) {
      const last = await kept<Kept>(SLOT);
      if (last?.owner === owner && failure(error) !== 'denied') { setJobs(last.jobs); setOldFrom(last.at); setState('ready'); }
      else setState((old) => (old === 'ready' ? old : failure(error)));
    }
  }, [owner]);
  useEffect(() => {
    const again = () => { if (!document.hidden) void load(); };
    void load();
    const timer = setInterval(again, 60_000);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again); };
  }, [load]);
  return { jobs, state, oldFrom, load, retry: useCallback(() => { setState('loading'); void load(); }, [load]) };
}
