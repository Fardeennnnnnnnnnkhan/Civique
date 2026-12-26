'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCamera, FiChevronLeft, FiChevronRight, FiClock, FiCopy, FiLayers, FiRotateCcw, FiTag } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, ButtonLink, Card, EmptyState, ErrorState, Icon, IconButton, PageHeader, SkeletonList, SlaClock, Switch, Tabs } from '@/components/ui';
import { incidentTitle, useCategoryLabel, useLoaded, useNow } from '@/lib/incidents';

const KINDS = ['type', 'same', 'repair', 'again', 'timeout'] as const;
type Kind = (typeof KINDS)[number];
const ICONS: Record<Kind, IconType> = { type: FiTag, same: FiCopy, repair: FiCamera, again: FiRotateCcw, timeout: FiClock };
type Task = { type: Kind; incidentId: string; trackingId: string; title: string | null; category: string; ward: string | null; owner: { you: boolean; name: string | null } | null; dueAt: string | null; matches?: number; meters?: number; byCitizen: boolean };
type Inbox = { tasks: Task[]; counts: Record<Kind | 'all', number>; pagination: { total: number } };
const PAGE = 25;

export default function ReviewsPage() {
  return <Suspense fallback={<SkeletonList />}><ReviewInbox /></Suspense>;
}

function ReviewInbox() {
  const t = useTranslations('reviews');
  const table = useTranslations('table');
  const incidents = useTranslations('incidents');
  const category = useCategoryLabel();
  const router = useRouter();
  const pathname = usePathname();
  const now = useNow();
  const asked = useSearchParams().get('type');
  const kind = KINDS.find((item) => item === asked) ?? 'all';
  const [mine, setMine] = useState(false);
  const [held, setHeld] = useState({ of: '', page: 1 });
  const list = `${kind}:${mine}`;
  const page = held.of === list ? held.page : 1;
  const { data, state, busy, stale, reload } = useLoaded<Inbox>(`/reviews?limit=${PAGE}&page=${page}${kind === 'all' ? '' : `&type=${kind}`}${mine ? '&mine=true' : ''}`);
  const total = data?.pagination.total ?? 0;
  const turn = (step: number) => setHeld({ of: list, page: page + step });
  const question = (task: Task) => (task.type === 'again' && !task.byCitizen ? t('question.sentBack') : t(`question.${task.type}`));

  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={<ButtonLink href="/admin/duplicates" variant="secondary" icon={FiLayers}>{t('compareNumber')}</ButtonLink>} />
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      <div className="cq-stack">
        <Tabs label={t('kinds')} value={kind} onChange={(next) => router.replace(next === 'all' ? pathname : `${pathname}?type=${next}`, { scroll: false })} items={(['all', ...KINDS] as const).map((id) => ({ id, label: t(`kind.${id}`), count: data?.counts[id] }))} />
        <Switch label={t('mine')} checked={mine} onChange={(event) => setMine(event.target.checked)} />
        <Card flush>
          {state === 'loading' ? <SkeletonList rows={5} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} />
            : !data?.tasks.length ? page > 1 ? <EmptyState title={t('pageDone')} action={<ButtonLink href={pathname} onClick={() => setHeld({ of: list, page: 1 })}>{t('firstPage')}</ButtonLink>} /> : <EmptyState art title={t('emptyTitle')}>{t(mine ? 'emptyMine' : 'emptyText')}</EmptyState>
            : <>
              <ul className="cq-list" aria-label={t('title')} aria-busy={busy || undefined}>{data.tasks.map((task) => (
                <li key={`${task.type}:${task.incidentId}`}><Link className="cq-listrow" href={task.type === 'same' ? `/admin/duplicates?id=${encodeURIComponent(task.trackingId)}` : `/admin/incidents/${task.incidentId}${task.type === 'repair' ? '/repair' : ''}`}>
                  <span className="cq-badgeicon cq-tone-neutral cq-taskicon"><Icon as={ICONS[task.type]} /></span>
                  <span className="cq-grow"><span className="cq-cardtitle block">{question(task)}</span><span className="cq-small cq-muted">{incidentTitle(task, category)}, {task.ward ?? incidents('noWard')}{task.type === 'same' && ` · ${t('matches', { count: task.matches ?? 1, meters: task.meters ?? 0 })}`}</span></span>
                  <span className="cq-hide-sm cq-small cq-muted">{!task.owner ? incidents('nobody') : task.owner.you ? t('you') : task.owner.name}</span>
                  {task.dueAt && <SlaClock minutes={(new Date(task.dueAt).getTime() - now) / 60_000} />}
                </Link></li>))}</ul>
              {total > PAGE && <div className="cq-tablefoot"><span aria-live="polite">{table('range', { from: (page - 1) * PAGE + 1, to: (page - 1) * PAGE + data.tasks.length, total })}</span><div className="cq-row" data-nowrap><IconButton className="disabled:opacity-35" icon={FiChevronLeft} label={table('previous')} size="sm" disabled={page === 1} onClick={() => turn(-1)} /><IconButton className="disabled:opacity-35" icon={FiChevronRight} label={table('next')} size="sm" disabled={page * PAGE >= total} onClick={() => turn(1)} /></div></div>}
            </>}
        </Card>
      </div>
    </div>
  );
}
