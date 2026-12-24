'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { FiBarChart2, FiCheckCircle, FiCheckSquare, FiChevronRight, FiInbox } from 'react-icons/fi';
import { Alert, ButtonLink, Card, ChartCard, EmptyState, ErrorState, Icon, PageHeader, Skeleton, SkeletonList, StatCard } from '@/components/ui';
import { Deadline } from '@/components/civique/incident-parts';
import { incidentTitle, useCategoryLabel, useNow, useOverview, useSpan } from '@/lib/incidents';

export default function OverviewPage() {
  const t = useTranslations('overview');
  const views = useTranslations('incidents');
  const common = useTranslations('common');
  const today = new Intl.DateTimeFormat(`${useLocale()}-IN`, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const category = useCategoryLabel();
  const span = useSpan();
  const now = useNow();
  const { data, state, stale, reload } = useOverview();

  const figure = (value?: number) => value ?? (state === 'loading' ? <Skeleton width="48px" height={26} /> : '–');
  const ago = (iso: string) => span((now - new Date(iso).getTime()) / 60_000);
  const place = data?.area && t(`area.${data.area.type}`, { name: data.area.name });
  const waiting = state === 'loading' ? <SkeletonList rows={4} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} /> : null;

  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={[today.format(now), place].filter(Boolean).join(' · ')} actions={<><ButtonLink href="/admin/reviews" variant="secondary" icon={FiCheckSquare}>{data ? t('reviewsCount', { count: data.reviews }) : t('reviews')}</ButtonLink><ButtonLink href="/admin/incidents" icon={FiInbox}>{t('openQueue')}</ButtonLink></>} />
      {stale && <Alert tone="warning">{views('stale')}</Alert>}
      {data && !data.area && <Alert tone="warning" title={t('noAreaTitle')}>{t('noAreaText')}</Alert>}
      <div className="cq-stats">
        <StatCard label={t('triage')} value={figure(data?.views.triage)} note={data?.oldestTriageAt ? t('oldest', { span: ago(data.oldestTriageAt) }) : data && t('triageNote')} href="/admin/incidents?view=triage" />
        <StatCard label={t('unassigned')} value={figure(data?.views.unassigned)} note={data ? t('unassignedNote', { count: data.criticalUnassigned }) : undefined} href="/admin/incidents?view=unassigned" />
        <StatCard label={t('dueSoon')} value={figure(data && data.views.risk - data.overdue)} note={data?.overdue ? t('overdue', { count: data.overdue }) : t('dueSoonNote')} tone={data?.overdue ? 'danger' : undefined} href="/admin/incidents?view=risk" />
        <StatCard label={t('evidence')} value={figure(data?.views.verify)} note={data?.oldestEvidenceAt ? t('oldest', { span: ago(data.oldestEvidenceAt) }) : data && t('evidenceNote')} href="/admin/incidents?view=verify" />
      </div>
      <div className="cq-two">
        <Card title={t('deadlines')} description={t('deadlinesText')} flush action={data && data.views.risk > data.due.length ? <ButtonLink href="/admin/incidents?view=risk" size="sm" variant="ghost">{t('seeAll', { count: data.views.risk })}</ButtonLink> : undefined}>
          {waiting ?? (!data?.due.length ? <EmptyState icon={FiCheckCircle} title={t('clearTitle')}>{t('clearText')}</EmptyState>
            : <ul className="cq-list">{data.due.map((row) => <li key={row.id}><Link href={`/admin/incidents/${row.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle(row, category)}</span><span className="cq-small cq-muted">{row.ward?.name ?? views('noWard')}</span></span><Deadline row={row} now={now} /><span className="cq-hide-sm"><Icon as={FiChevronRight} /></span></Link></li>)}</ul>)}
        </Card>
        <ChartCard title={t('byType')} description={t('byTypeText')} unit={t('unit')} labels={{ chart: common('chart'), table: common('table'), item: t('type') }} data={(data?.byType ?? []).slice(0, 6).map((row) => ({ label: category(row.category), value: row.count }))}
          empty={waiting ?? <EmptyState icon={FiBarChart2} title={t('noneTitle')}>{t('noneText')}</EmptyState>} />
      </div>
    </div>
  );
}
