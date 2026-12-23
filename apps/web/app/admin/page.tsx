'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { FiBarChart2, FiCheckCircle, FiChevronRight, FiInbox } from 'react-icons/fi';
import { ButtonLink, Card, ChartCard, EmptyState, ErrorState, Icon, PageHeader, Skeleton, SkeletonList, StatCard } from '@/components/ui';
import { Deadline } from '@/components/civique/incident-parts';
import { incidentTitle, isAtRisk, isClosed, isUnassigned, minutesLeft, needsTriage, useCategoryLabel, useIncidentQueue, useNow } from '@/lib/incidents';

export default function OverviewPage() {
  const t = useTranslations('overview');
  const views = useTranslations('incidents');
  const common = useTranslations('common');
  const today = new Intl.DateTimeFormat(`${useLocale()}-IN`, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const category = useCategoryLabel();
  const now = useNow();
  const { rows, state, partial, reload } = useIncidentQueue();

  const open = rows.filter((row) => !isClosed(row));
  const unassigned = rows.filter(isUnassigned);
  const timed = open.map((row) => ({ row, minutes: minutesLeft(row, now) })).filter((item) => isAtRisk(item.minutes)).sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
  const overdue = timed.filter((item) => (item.minutes ?? 0) < 0).length;
  const byType = Object.entries(open.reduce<Record<string, number>>((counts, row) => ({ ...counts, [row.category]: (counts[row.category] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const figure = (value: number) => (state === 'ready' ? value : state === 'loading' ? <Skeleton width="48px" height={26} /> : '–');
  const count = (test: (row: (typeof rows)[number]) => boolean) => figure(rows.filter(test).length);

  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={today.format(now)} actions={<ButtonLink href="/admin/incidents" icon={FiInbox}>{t('openQueue')}</ButtonLink>} />
      <div className="cq-stats">
        <StatCard label={t('triage')} value={count(needsTriage)} note={t('triageNote')} href="/admin/incidents?view=triage" />
        <StatCard label={t('unassigned')} value={figure(unassigned.length)} note={t('unassignedNote', { count: unassigned.filter((row) => row.priority === 'CRITICAL').length })} href="/admin/incidents?view=unassigned" />
        <StatCard label={t('dueSoon')} value={figure(timed.length - overdue)} note={overdue ? t('overdue', { count: overdue }) : t('dueSoonNote')} tone={overdue ? 'danger' : undefined} href="/admin/incidents?view=risk" />
        <StatCard label={t('evidence')} value={count((row) => ['RESOLUTION_SUBMITTED', 'AI_VERIFICATION'].includes(row.status))} note={t('evidenceNote')} href="/admin/incidents?view=verify" />
      </div>
      {partial && <p className="cq-small cq-muted">{views('partial', { count: rows.length })}</p>}
      <div className="cq-two">
        <Card title={t('deadlines')} description={t('deadlinesText')} flush>
          {state === 'loading' ? <SkeletonList rows={4} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} />
            : !timed.length ? <EmptyState icon={FiCheckCircle} title={t('clearTitle')}>{t('clearText')}</EmptyState>
            : <ul className="cq-list">{timed.slice(0, 6).map(({ row }) => <li key={row.id}><Link href={`/admin/incidents/${row.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle(row, category)}</span><span className="cq-small cq-muted">{row.ward?.name ?? views('noWard')}</span></span><Deadline row={row} now={now} /><span className="cq-hide-sm"><Icon as={FiChevronRight} /></span></Link></li>)}</ul>}
        </Card>
        <ChartCard title={t('byType')} description={t('byTypeText')} unit={t('unit')} labels={{ chart: common('chart'), table: common('table'), item: t('type') }} data={byType.map(([key, value]) => ({ label: category(key), value }))}
          empty={state === 'loading' ? <SkeletonList rows={4} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} /> : <EmptyState icon={FiBarChart2} title={t('noneTitle')}>{t('noneText')}</EmptyState>} />
      </div>
    </div>
  );
}
