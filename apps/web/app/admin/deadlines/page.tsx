'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertTriangle, FiArrowUpCircle, FiBell, FiChevronLeft, FiChevronRight, FiClock, FiMoreHorizontal, FiPause, FiPlay } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Card, DropdownMenu, EmptyState, ErrorState, IconButton, PageHeader, SkeletonList, SlaClock, Tabs, Timeline, showToast } from '@/components/ui';
import { PauseSheet, resumeDeadline } from '@/components/civique/pause-sheet';
import { incidentTitle, personName, useCategoryLabel, useLoaded, useNow } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';

const TABS = ['late', 'soon', 'paused', 'history'] as const;
type Tab = (typeof TABS)[number];
type Role = 'WARD_OFFICER' | 'DEPARTMENT_HEAD' | 'ZONAL_OFFICER' | 'COMMISSIONER' | 'CITY_ADMIN';
type Row = { id: string; trackingId: string; title: string | null; category: string; slaDeadline: string | null; ward: string | null; department: string | null; workerEmail: string | null; paused: { reason: string | null; until: string | null } | null; told: Role[]; mayPause: boolean };
type List = { warningHours: number; counts: Record<Exclude<Tab, 'history'>, number>; pagination: { total: number }; rows: Row[] };
const EVENTS = ['DEADLINE_WARNED', 'DEADLINE_PASSED', 'DEADLINE_LATE', 'DEADLINE_VERY_LATE', 'DEADLINE_PAUSED', 'DEADLINE_RESUMED'] as const;
type History = { pagination: { total: number }; events: Array<{ id: string; eventType: (typeof EVENTS)[number]; actorRole: Role | null; toldRole: Role | null; reason: string | null; createdAt: string; incident: { trackingId: string; category: string; ward: string | null; title: string | null } }> };
const ICON: Record<(typeof EVENTS)[number], IconType> = { DEADLINE_WARNED: FiClock, DEADLINE_PASSED: FiAlertTriangle, DEADLINE_LATE: FiArrowUpCircle, DEADLINE_VERY_LATE: FiArrowUpCircle, DEADLINE_PAUSED: FiPause, DEADLINE_RESUMED: FiPlay };
const PAGE = 25;

export default function DeadlinesPage() {
  return <Suspense fallback={<SkeletonList />}><Deadlines /></Suspense>;
}

function Deadlines() {
  const t = useTranslations('deadlines');
  const table = useTranslations('table');
  const roles = useTranslations('role');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const now = useNow();
  const asked = useSearchParams().get('tab');
  const tab: Tab = TABS.find((item) => item === asked) ?? 'late';
  const [held, setHeld] = useState({ of: tab as string, page: 1 });
  const page = held.of === tab ? held.page : 1;
  const [pausing, setPausing] = useState<Row | null>(null);
  const history = tab === 'history';
  // The counts on the tabs come with every list, so the history asks for one as well.
  const list = useLoaded<List>(`/sla/deadlines?tab=${history ? 'late' : tab}&limit=${PAGE}&page=${history ? 1 : page}`);
  const past = useLoaded<History>(history ? `/sla/deadlines/history?limit=${PAGE}&page=${page}` : null);
  const shown = history ? past : list;
  const total = (history ? past.data?.pagination.total : list.data?.pagination.total) ?? 0;
  const turn = (step: number) => setHeld({ of: tab, page: page + step });
  const resume = async (row: Row) => { try { await resumeDeadline(row.id, t('resumedDone')); void list.refresh(); } catch (error) { showToast((error as Error).message, 'danger'); void list.refresh(); } };
  const minutes = (row: Row) => (new Date(row.slaDeadline!).getTime() - now) / 60_000;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} />
      {shown.stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      <div className="cq-stack">
        <Tabs label={t('title')} value={tab} onChange={(next) => router.replace(next === 'late' ? pathname : `${pathname}?tab=${next}`, { scroll: false })} items={TABS.map((id) => ({ id, label: t(`tab.${id}`), count: id === 'history' ? undefined : list.data?.counts[id] }))} />
        {history ? <Card title={t('historyTitle')} description={t('historyNote')}>
          {past.state === 'loading' ? <SkeletonList rows={5} /> : past.state !== 'ready' ? <ErrorState kind={past.state} onRetry={past.reload} /> : !past.data?.events.length ? <EmptyState icon={FiBell} title={t('nobodyTold')}>{t('nobodyToldText')}</EmptyState>
            : <Timeline items={past.data.events.map((event) => ({
              title: t(`event.${event.eventType}`, { role: event.toldRole ? roles(event.toldRole) : t('nobody') }), icon: ICON[event.eventType], time: shortDateTime(event.createdAt, locale),
              detail: [[incidentTitle(event.incident, label), event.incident.ward, event.incident.trackingId].filter(Boolean).join(', '), event.reason && `${event.actorRole ? roles(event.actorRole) : ''}: “${event.reason}”`].filter(Boolean).join('. '),
            }))} />}
        </Card> : <Card flush>
          {list.state === 'loading' || (list.busy && list.from !== undefined && !list.from.includes(`tab=${tab}`)) ? <SkeletonList rows={5} /> : list.state !== 'ready' ? <ErrorState kind={list.state} onRetry={list.reload} />
            : !list.data?.rows.length ? <EmptyState art={tab === 'late'} icon={FiClock} title={t(`empty.${tab}`)}>{t(`emptyText.${tab}`, { hours: list.data?.warningHours ?? 4 })}</EmptyState>
            : <ul className="cq-list">{list.data.rows.map((row) => <li key={row.id} className="cq-clockrow">
              <Link href={`/admin/incidents/${row.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle(row, label)}</span><span className="cq-small cq-muted block">{[row.ward ?? incidents('noWard'), row.department, personName(row.workerEmail) || incidents('nobody')].filter(Boolean).join(', ')}</span>
                <span className="cq-small block">{row.paused ? `“${row.paused.reason}” ${row.paused.until ? t('startsOn', { date: shortDate(row.paused.until, locale) }) : ''}` : row.told.length ? t('told', { people: [...new Set(row.told)].map((role) => roles(role)).join(', ') }) : t('toldNobody')}</span></span>
                {row.paused ? <SlaClock paused /> : <SlaClock minutes={minutes(row)} />}</Link>
              {row.mayPause && <DropdownMenu label={t('actions', { title: incidentTitle(row, label) })} trigger={<IconButton type="button" icon={FiMoreHorizontal} label={t('actions', { title: incidentTitle(row, label) })} />} items={[row.paused ? { icon: FiPlay, label: t('resume'), onSelect: () => void resume(row) } : { icon: FiPause, label: t('pause'), onSelect: () => setPausing(row) }]} />}
            </li>)}</ul>}
        </Card>}
        {total > PAGE && <div className="cq-row cq-small" data-between><span className="cq-muted">{table('range', { from: (page - 1) * PAGE + 1, to: Math.min(page * PAGE, total), total })}</span><span className="cq-row"><IconButton type="button" bordered icon={FiChevronLeft} label={table('previous')} disabled={page === 1} onClick={() => turn(-1)} /><IconButton type="button" bordered icon={FiChevronRight} label={table('next')} disabled={page * PAGE >= total} onClick={() => turn(1)} /></span></div>}
        <p className="cq-small cq-muted">{t('stays')}</p>
      </div>
      {pausing && <PauseSheet id={pausing.id} subject={incidentTitle(pausing, label)} onClose={() => setPausing(null)} onDone={() => { setPausing(null); void list.refresh(); }} />}
    </div>
  );
}
