import { useCallback, useEffect, useRef, useState } from 'react';
import { socket } from '@/app/utils/socket';
import { apiFetch } from './api/client';
import type { LoadState } from './incidents';
import type { ReportProgress, Stage } from './report/progress';

/** One problem as anyone may see it. The place is rounded to about 100 m by the server. */
export type Problem = { id: string; trackingId: string; category: string; priority: string; latitude: number; longitude: number; ward: { id: string; name: string } | null; reportCount: number; createdAt: string; stage: Stage; updatedAt: string };
export type ProblemDetail = Problem & { steps: ReportProgress['steps']; fixedBy: 'reporter' | 'official' | null };
export type PublicSummary = { open: number; recent: { days: number; reported: number; fixed: number; medianHours: number } | null };
type Page = { incidents: Problem[]; pagination: { nextCursor: string | null } };

export type Kind = 'open' | 'repair' | 'late' | 'fixed';
export const kindOf = (stage: Stage): Kind => (stage === 'fixed' ? 'fixed' : ['late', 'lateEscalated', 'escalated'].includes(stage) ? 'late' : ['assigned', 'repairing', 'checking', 'confirm'].includes(stage) ? 'repair' : 'open');

const MAX_PAGES = 5;
const POLL_MS = 60_000;

/** The problems on the map, newest first, up to 500. They are read again on every live event and once a minute. */
export function useProblems(ready = true) {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [partial, setPartial] = useState(false);
  const loaded = useRef(false);
  const load = useCallback(async () => {
    try {
      const all: Problem[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const data: Page = await apiFetch<Page>(`/incidents?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
        all.push(...data.incidents);
        cursor = data.pagination.nextCursor;
        if (!cursor) break;
      }
      // A problem that arrives between two pages can be sent twice.
      setProblems([...new Map(all.map((row) => [row.id, row])).values()]);
      setPartial(Boolean(cursor));
      loaded.current = true;
      setState('ready');
      // Problems already on screen stay there when one refresh fails.
    } catch { if (!loaded.current) setState('error'); }
  }, []);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 800); };
    const onReturn = () => { if (document.visibilityState === 'visible') soon(); };
    const poll = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, POLL_MS);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes only after the request answers
    void load();
    socket.connect();
    socket.on('incident:created', soon);
    socket.on('incident:updated', soon);
    socket.io.on('reconnect', soon);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearTimeout(timer);
      clearInterval(poll);
      socket.off('incident:created', soon);
      socket.off('incident:updated', soon);
      socket.io.off('reconnect', soon);
      socket.disconnect();
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [ready, load]);
  return { problems, state, partial, reload: useCallback(() => { setState('loading'); void load(); }, [load]) };
}
