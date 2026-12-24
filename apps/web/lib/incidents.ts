import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiFetch } from './api/client';
import type { ApiError } from './api/client';
import type { TableQuery } from '@/components/ui';

export type QueueIncident = {
  id: string;
  publicTrackingId: string;
  title?: string | null;
  category: string;
  status: string;
  priority: string;
  reportCount: number;
  slaDeadline?: string | null;
  deadlinePausedAt?: string | null;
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

export const isClosed = (row: { status: string }) => CLOSED.includes(row.status);
export const canAssign = (row: { status: string }) => ASSIGNABLE.includes(row.status);

/** Minutes to the deadline, negative when overdue. Null when there is none, the work is closed, or the citizens are deciding. */
export const minutesLeft = (row: { status: string; slaDeadline?: string | null }, now: number) => (row.slaDeadline && !isClosed(row) && row.status !== 'CITIZEN_CONFIRMATION' ? (new Date(row.slaDeadline).getTime() - now) / 60000 : null);

export function useCategoryLabel() {
  const t = useTranslations('category');
  return useCallback((category: string) => {
    const known = CATEGORIES.find((item) => item === category.replace(/^OTHER$/, 'OTHERS'));
    return known ? t(known) : category.replaceAll('_', ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
  }, [t]);
}
/** A length of time in the largest useful unit. */
export function useSpan() {
  const t = useTranslations('sla');
  return useCallback((minutes: number) => (minutes < 60 ? t('minutes', { n: Math.max(0, Math.round(minutes)) }) : minutes < 2880 ? t('hours', { n: Math.round(minutes / 60) }) : t('days', { n: Math.round(minutes / 1440) })), [t]);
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

export const VIEWS = ['all', 'triage', 'unassigned', 'risk', 'verify', 'closed'] as const;
export type View = (typeof VIEWS)[number];
export type PhotoCheck = 'real' | 'doubt' | 'none';
type QueuePage = { incidents: QueueIncident[]; pagination: { total: number }; views: Record<View, number>; categories: string[]; photos: Record<PhotoCheck, number>; reports: number };

/** The address part that asks the server for exactly this list. The export uses it too. */
export const queueQuery = (view: View, { search, filters, sort, page, limit }: TableQuery) => new URLSearchParams(Object.entries({
  view, search, ...filters, sort: sort?.key ?? '', direction: sort ? (sort.descending ? 'desc' : 'asc') : '', page: String(page), limit: String(limit),
}).filter(([, value]) => value)).toString();

/** Told after every decision, so the counts in the menu follow at once. */
const WORK_CHANGED = 'civique:work-changed';
export const workChanged = () => window.dispatchEvent(new Event(WORK_CHANGED));

/** Reads one address. While the next answer is on its way the last one stays, and an answer that arrives late is dropped. */
export function useLoaded<T>(path: string | null) {
  const [answer, setAnswer] = useState<{ path: string; data?: T; failed?: LoadState; missing?: boolean } | null>(null);
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++turn.current;
    try {
      const data = await apiFetch<T>(path);
      if (mine === turn.current) setAnswer({ path, data });
    } catch (error) {
      if (mine === turn.current) setAnswer((last) => ({ path, data: last?.path === path ? last.data : undefined, failed: failure(error), missing: (error as ApiError)?.status === 404 }));
    }
  }, [path]);
  useEffect(() => { void load(); return () => { turn.current += 1; }; }, [load]);
  const reload = useCallback(() => { setAnswer(null); return load(); }, [load]);
  const state: LoadState = answer?.data !== undefined ? 'ready' : answer?.failed ?? 'loading';
  // A refresh that failed keeps the last answer on the screen, marked as old.
  return { data: answer?.data, from: answer?.path, state, missing: Boolean(answer?.missing), busy: answer?.path !== path, stale: Boolean(answer?.failed && answer.data !== undefined), reload, refresh: load };
}

export const useIncidentQueue = (view: View, table: TableQuery) => useLoaded<QueuePage>(`/incidents/admin-queue?${queueQuery(view, table)}`);

export type Overview = {
  area: { type: 'all' | 'ward' | 'zone' | 'department' | 'city'; name: string } | null; views: Record<View, number>; reviews: number; criticalUnassigned: number; overdue: number;
  oldestTriageAt: string | null; oldestEvidenceAt: string | null; due: QueueIncident[]; byType: Array<{ category: string; count: number }>;
};
/** What needs this official now. It follows decisions made on this page and refreshes each minute. */
export function useOverview(enabled = true) {
  const loaded = useLoaded<Overview>(enabled ? '/incidents/overview' : null);
  const { refresh } = loaded;
  useEffect(() => {
    if (!enabled) return;
    const again = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(again, 60_000);
    window.addEventListener(WORK_CHANGED, again);
    return () => { clearInterval(timer); window.removeEventListener(WORK_CHANGED, again); };
  }, [enabled, refresh]);
  return loaded;
}
