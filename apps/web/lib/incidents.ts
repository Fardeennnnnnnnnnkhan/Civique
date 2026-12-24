import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiFetch } from './api/client';
import type { ApiError } from './api/client';

export type QueueIncident = {
  id: string;
  publicTrackingId: string;
  title?: string | null;
  category: string;
  status: string;
  priority: string;
  reportCount: number;
  slaDeadline?: string | null;
  createdAt: string;
  ward?: { id: string; name: string } | null;
  departmentId?: string | null;
  assignedTo?: string | null;
  assigneeEmail?: string | null;
};
export type LoadState = 'loading' | 'ready' | 'error' | 'denied';

export const CATEGORIES = ['POTHOLE', 'GARBAGE', 'STREETLIGHT', 'WATER_LEAK', 'SEWAGE', 'TRAFFIC_SIGN', 'OTHERS'] as const;
const CLOSED = ['RESOLVED', 'REJECTED', 'DUPLICATE'];
/** The API assigns a field worker only from these states. */
const ASSIGNABLE = ['OPEN', 'ACKNOWLEDGED', 'REOPENED', 'ESCALATED'];
const DUE_SOON_MINUTES = 240;

export const isClosed = (row: { status: string }) => CLOSED.includes(row.status);
export const needsTriage = (row: { status: string }) => ['REPORTED', 'AI_REVIEW', 'OPEN'].includes(row.status);
export const isUnassigned = (row: QueueIncident) => !isClosed(row) && !row.assignedTo;
export const canAssign = (row: { status: string }) => ASSIGNABLE.includes(row.status);

/** Minutes to the deadline, negative when overdue. Null when there is none or the work is closed. */
export const minutesLeft = (row: { status: string; slaDeadline?: string | null }, now: number) => (row.slaDeadline && !isClosed(row) ? (new Date(row.slaDeadline).getTime() - now) / 60000 : null);
export const isAtRisk = (minutes: number | null) => minutes !== null && minutes <= DUE_SOON_MINUTES;

export function useCategoryLabel() {
  const t = useTranslations('category');
  return useCallback((category: string) => {
    const known = CATEGORIES.find((item) => item === category.replace(/^OTHER$/, 'OTHERS'));
    return known ? t(known) : category.replaceAll('_', ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
  }, [t]);
}
export const incidentTitle = (row: { title?: string | null; category: string }, label: (category: string) => string) => row.title?.trim().replace(/\.$/, '') || label(row.category);
export const personName = (email?: string | null) => email?.split('@')[0] ?? '';

export const failure = (error: unknown): LoadState => ((error as ApiError)?.status === 403 ? 'denied' : 'error');

/** The current time, refreshed each minute so deadlines stay right on an open page. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  return now;
}

const MAX_PAGES = 5;
type QueuePage = { incidents?: QueueIncident[]; pagination?: { hasMore?: boolean; nextCursor?: string | null } };

/** The official's queue, newest first, up to 500 incidents. `partial` is true when there are more. */
export function useIncidentQueue() {
  const [rows, setRows] = useState<QueueIncident[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [partial, setPartial] = useState(false);
  const load = useCallback(async () => {
    try {
      const all: QueueIncident[] = [];
      let cursor: string | null | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const data: QueuePage = await apiFetch<QueuePage>(`/incidents/admin-queue?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
        all.push(...(data.incidents ?? []));
        cursor = data.pagination?.hasMore ? data.pagination.nextCursor : null;
        if (!cursor) break;
      }
      setRows(all);
      setPartial(Boolean(cursor));
      setState('ready');
    } catch (error) {
      setState(failure(error));
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes only after the request answers
  useEffect(() => { void load(); }, [load]);
  const reload = useCallback(() => { setState('loading'); return load(); }, [load]);
  return { rows, state, partial, reload, refresh: load };
}
