'use client';

import { useCity } from '@/lib/site';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiArrowLeft, FiCheck, FiCheckCircle, FiChevronRight, FiCopy, FiEye, FiInbox, FiLock, FiMap, FiPlus, FiSearch, FiTool } from 'react-icons/fi';
import type { ShellUser } from '@/app/components/Shell';
import { StageBadge } from '@/components/report/progress';
import { Alert, Button, ButtonLink, EmptyState, ErrorState, Icon, IconButton, Input, PriorityBadge, Select, Skeleton, SkeletonList, Timeline, showToast } from '@/components/ui';
import type { TimelineItem } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { CATEGORIES, useCategoryLabel } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';
import { kindOf, useProblems } from '@/lib/public-problems';
import type { Problem, ProblemDetail } from '@/lib/public-problems';
import type { ReportSummary } from '@/lib/report/progress';
import { PublicFrame } from './frame';
import { ProblemMap, spotOf } from './problem-map';

type Show = 'open' | 'late' | 'fixed' | 'all';
const SHOWS: Show[] = ['open', 'late', 'fixed', 'all'];
const plain = (category: string) => category.replace(/^OTHER$/, 'OTHERS');
const go = (id: string | null) => window.history.pushState(null, '', id ? `/map?problem=${id}` : '/map');

export function MapPage({ hadSession }: { hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}>{(user, checked) => <LiveMap user={user} ready={checked} />}</PublicFrame>;
}

function LiveMap({ user, ready }: { user: ShellUser | null; ready: boolean }) {
  const t = useTranslations('map');
  const cityName = useCity();
  const label = useCategoryLabel();
  const selectedId = useSearchParams().get('problem');
  const { problems, state, partial, reload } = useProblems(ready);
  const [category, setCategory] = useState(''), [show, setShow] = useState<Show>('open'), [query, setQuery] = useState(''), [spot, setSpot] = useState('');
  const [linked, setLinked] = useState<ProblemDetail | null>(null);
  const [tiles, setTiles] = useState(true);
  const list = useRef<HTMLDivElement>(null), cameFrom = useRef<string | null>(null);
  const official = Boolean(user && user.role !== 'CITIZEN');

  const words = query.trim().toLowerCase();
  const found = problems.filter((row) => {
    const kind = kindOf(row.stage);
    return (!category || plain(row.category) === category) && (show === 'all' || (show === 'open' ? kind !== 'fixed' : kind === show)) && (!words || [row.trackingId, row.ward?.name, label(row.category)].some((text) => text?.toLowerCase().includes(words)));
  });
  const rows = spot ? found.filter((row) => spotOf(row) === spot) : found;
  // A link can open a problem that the filters hide, or an old one outside the newest 500.
  const selected = selectedId ? problems.find((row) => row.id === selectedId) ?? (linked?.id === selectedId ? linked : null) : null;
  const pins = selected && !found.includes(selected) ? [...found, selected] : found;

  /* Closing a problem puts the keyboard back on its row. */
  useEffect(() => {
    if (selectedId) { cameFrom.current = selectedId; return; }
    if (cameFrom.current) list.current?.querySelector<HTMLElement>(`[data-id="${cameFrom.current}"]`)?.focus();
    cameFrom.current = null;
  }, [selectedId]);

  const filter = <T,>(change: (value: T) => void) => (value: T) => { change(value); setSpot(''); };
  return <div className="cq-map">
    <section className="cq-mappanel" aria-label={t('panel')}>
      {selectedId ? <ProblemPanel key={selectedId} id={selectedId} row={selected} user={user} ready={ready} onLoaded={setLinked} onBack={() => go(null)} /> : <>
        <div className="cq-stack cq-mapfilters" data-gap="3">
          <div className="cq-row" data-between><h1 className="cq-section" aria-live="polite">{state === 'ready' ? t(official ? 'countArea' : 'count', { count: rows.length, city: cityName }) : t('title')}</h1>{!official && <ButtonLink href="/report" size="sm">{t('report')}</ButtonLink>}</div>
          <Input size="sm" type="search" icon={FiSearch} aria-label={t('search')} placeholder={t('search')} value={query} onChange={(event) => filter(setQuery)(event.target.value)} />
          <div className="cq-mapselects">
            <Select aria-label={t('type')} size="sm" value={category} onChange={(event) => filter(setCategory)(event.target.value)} options={[{ value: '', label: t('anyType') }, ...CATEGORIES.map((value) => ({ value, label: label(value) }))]} />
            <Select aria-label={t('state')} size="sm" value={show} onChange={(event) => filter(setShow)(event.target.value as Show)} options={SHOWS.map((value) => ({ value, label: t(`show.${value}`) }))} />
          </div>
          {spot && <div className="cq-row cq-small" data-between><span className="cq-muted">{t('oneSpot')}</span><Button type="button" size="sm" variant="ghost" onClick={() => setSpot('')}>{t('showAll')}</Button></div>}
          {partial && <p className="cq-small cq-muted">{t('partial')}</p>}
          {!tiles && <p className="cq-small cq-muted" role="status">{t('noTiles')}</p>}
        </div>
        <div className="cq-maplist" ref={list}>
          {state === 'loading' ? <SkeletonList rows={5} /> : state !== 'ready' ? <ErrorState onRetry={reload} />
            : rows.length ? <ul className="cq-list">{rows.map((row) => <li key={row.id}><button type="button" className="cq-listrow" data-id={row.id} onClick={() => go(row.id)}><span className="cq-grow cq-stack" data-gap="1"><span className="cq-strong">{label(row.category)}</span><span className="cq-small cq-muted">{row.ward?.name ?? t('noWard')}</span><span><StageBadge stage={row.stage} guest /></span></span><Icon as={FiChevronRight} /></button></li>)}</ul>
            : <EmptyState icon={FiMap} title={t('emptyTitle')}>{t(official ? 'emptyArea' : 'emptyText')}</EmptyState>}
        </div>
      </>}
    </section>
    <ProblemMap problems={pins} selected={selected} onTiles={setTiles} onPick={(here) => { if (here.length === 1) go(here[0].id); else { setSpot(spotOf(here[0])); go(null); } }} />
  </div>;
}

/** One problem. It never shows who reported it, what they wrote, their photo or the exact spot. */
function ProblemPanel({ id, row, user, ready, onLoaded, onBack }: { id: string; row: Problem | null; user: ShellUser | null; ready: boolean; onLoaded: (detail: ProblemDetail) => void; onBack: () => void }) {
  const t = useTranslations('map');
  const progress = useTranslations('progress');
  const locale = useLocale();
  const label = useCategoryLabel();
  const [detail, setDetail] = useState<ProblemDetail | null>(null), [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading'), [mine, setMine] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(() => apiFetch<{ incident: ProblemDetail }>(`/incidents/public/${id}`).then(({ incident }) => { setDetail(incident); setState('ready'); onLoaded(incident); }).catch((reason: ApiError) => setState((old) => (reason.status === 404 ? 'missing' : old === 'ready' ? old : 'error'))), [id, onLoaded]);
  // A newer change in the list means the steps moved too.
  useEffect(() => { if (ready) void load(); }, [ready, load, row?.updatedAt]);
  const citizen = user?.role === 'CITIZEN';
  useEffect(() => {
    if (!citizen) return;
    let live = true;
    // Without this the person only misses a shortcut to their own report.
    apiFetch<{ reports: Array<ReportSummary & { incidentId: string | null }> }>('/reports').then((data) => { if (live) setMine(data.reports.find((report) => report.incidentId === id)?.id ?? ''); }).catch(() => undefined);
    return () => { live = false; };
  }, [citizen, id]);
  const problem = detail ?? row;
  const named = Boolean(problem) || state === 'missing';
  useEffect(() => { if (named) heading.current?.focus({ preventScroll: true }); }, [named]);

  const copy = () => { if (problem) void navigator.clipboard.writeText(problem.trackingId).then(() => showToast(t('copied')), () => showToast(t('copyFailed'), 'danger')); };
  const back = <Button type="button" className="cq-back" size="sm" variant="ghost" icon={FiArrowLeft} onClick={onBack}>{t('back')}</Button>;
  if (state === 'missing') return <div className="cq-problem cq-stack">{back}<h1 className="cq-section" tabIndex={-1} ref={heading}>{t('missingTitle')}</h1><p className="cq-muted">{t('missingText')}</p><div><ButtonLink href="/track" variant="secondary">{t('follow')}</ButtonLink></div></div>;
  if (!problem) return <div className="cq-problem cq-stack">{back}{state === 'error' ? <ErrorState onRetry={() => { setState('loading'); void load(); }} /> : <SkeletonList rows={6} />}</div>;

  const icons = { received: FiInbox, checked: FiEye, repair: FiTool, confirm: FiCheckCircle };
  const assigned = detail?.steps.find((step) => step.key === 'assigned');
  const items: TimelineItem[] = (detail?.steps ?? []).flatMap(({ key, state: own, at }) => {
    if (key === 'assigned') return [];
    const now = key === 'repair' && assigned?.state === 'current' ? 'current' : own;
    const title = key === 'repair' ? (now === 'done' ? 'repaired' : own === 'current' && at ? 'repairing' : 'repair') : key === 'confirm' ? (detail?.fixedBy === 'official' ? 'confirmOfficial' : 'confirmGuest') : key;
    return [{ title: progress(`step.${title}`), time: now === 'done' && at ? shortDate(at, locale) : undefined, icon: now === 'done' ? FiCheck : icons[key], state: now === 'done' ? undefined : now }];
  });
  return <div className="cq-problem cq-stack">
    {back}
    <div className="cq-stack" data-gap="2">
      <h1 className="cq-title" tabIndex={-1} ref={heading}>{label(problem.category)}</h1>
      <p className="cq-muted">{problem.ward?.name ?? t('noWard')}</p>
      <span><StageBadge stage={problem.stage} guest /></span>
    </div>
    {detail ? <Timeline items={items} /> : state === 'error' ? <Alert tone="warning" title={t('stepsFailed')}><Button type="button" size="sm" variant="secondary" onClick={() => void load()}>{t('again')}</Button></Alert> : <div className="cq-stack" role="status" aria-label={t('loading')}>{[60, 75, 50, 65].map((width) => <Skeleton key={width} width={`${width}%`} />)}</div>}
    <dl className="cq-dl">
      <div><dt>{progress('reportedBy')}</dt><dd>{progress('people', { count: problem.reportCount })}</dd></div>
      <div><dt>{t('reported')}</dt><dd>{shortDate(problem.createdAt, locale)}</dd></div>
      <div><dt>{t('changed')}</dt><dd>{shortDate(problem.updatedAt, locale)}</dd></div>
      <div><dt>{t('priority')}</dt><dd><PriorityBadge priority={problem.priority} /></dd></div>
      <div><dt>{t('number')}</dt><dd className="flex items-center gap-1 whitespace-nowrap">{problem.trackingId}<IconButton type="button" size="sm" icon={FiCopy} label={t('copy')} onClick={copy} /></dd></div>
    </dl>
    {mine ? <ButtonLink href={`/report/${mine}`} block>{t('openMine')}</ButtonLink>
      : user && !citizen ? <ButtonLink href={`/admin/incidents/${problem.id}`} block>{t('manage')}</ButtonLink>
      : problem.stage !== 'fixed' && <div className="cq-stack" data-gap="2"><ButtonLink href={`/report?type=${plain(problem.category)}`} icon={FiPlus} block>{t('meToo')}</ButtonLink><p className="cq-small cq-muted">{t('meTooText')}</p></div>}
    <p className="cq-small cq-muted flex items-center gap-1.5"><Icon as={FiLock} small />{t('private')}</p>
  </div>;
}
