'use client';

import { useCity } from '@/lib/site';
import { useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiHeart } from 'react-icons/fi';
import { Card, DataTable, EmptyState, ErrorState, PageHeader, SkeletonList } from '@/components/ui';
import type { Column } from '@/components/ui';
import { HealthParts, ScoreBadge, ScoreLine } from '@/components/figures/health';
import { useDays } from '@/components/figures/parts';
import type { CityHealth, Ward, WardHealth } from '@/lib/health';
import { useLoaded } from '@/lib/incidents';
import { FeaturePage } from './feature-page';
import { PublicFooter, PublicFrame } from './frame';

export function HealthPage({ hadSession }: { hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}><FeaturePage feature="health"><City /></FeaturePage><PublicFooter /></PublicFrame>;
}
function City() {
  const t = useTranslations('civicHealth');
  const cityName = useCity();
  const router = useRouter();
  const { range } = useDays();
  const { data, state, reload } = useLoaded<CityHealth>('/civic-health/wards');
  const columns = useMemo<Column<Ward>[]>(() => [
    { key: 'name', header: t('ward'), sort: (row) => row.name, render: (row) => <Link href={`/civic-health/${row.id}`} className="cq-link" onClick={(event) => event.stopPropagation()}>{row.name}</Link> },
    { key: 'reported', header: t('reported'), numeric: true, sort: (row) => row.reported ?? -1, render: (row) => row.reported ?? <span className="cq-muted">{t('few')}</span> },
    { key: 'score', header: t('score'), sort: (row) => row.score ?? 999, render: (row) => <ScoreBadge {...row} /> },
  ], [t]);
  if (!data) return <div className="cq-content"><PageHeader title={t('title')} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState onRetry={reload} />}</Card></div>;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note', { range: range(data.period) })} />
      <div className="cq-two">
        <DataTable<Ward> label={t('wards')} rows={data.wards} columns={columns} search={(row) => `${row.name} ${row.number ?? ''}`} rowLabel={(row) => row.name} onRowClick={(row) => router.push(`/civic-health/${row.id}`)}
          filters={[{ key: 'level', label: t('all'), value: (row) => row.level ?? 'unknown', options: (['poor', 'fair', 'good', 'unknown'] as const).map((value) => ({ value, label: value === 'unknown' ? t('unknown') : t(`level.${value}`) })) }]}
          empty={<EmptyState icon={FiHeart} title={t('noWards')} />} mobile={(row) => <Link href={`/civic-health/${row.id}`} className="cq-row" data-between data-nowrap><span className="cq-cardtitle">{row.name}</span><ScoreBadge {...row} /></Link>} />
        <Card title={cityName || t('city')} action={<ScoreBadge {...data.city} />}>{data.city.score === null ? <p className="cq-muted">{t('tooFew', { count: data.minimum })}</p> : <HealthParts parts={data.city.parts} weights={data.weights} />}</Card>
      </div>
      <p className="cq-small cq-muted">{t('method', { count: data.minimum })}</p>
    </div>
  );
}

export function WardHealthPage({ id, hadSession }: { id: string; hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}><FeaturePage feature="health"><OneWard id={id} /></FeaturePage><PublicFooter /></PublicFrame>;
}
function OneWard({ id }: { id: string }) {
  const t = useTranslations('civicHealth');
  const { day, range } = useDays();
  const { data, state, missing, reload } = useLoaded<WardHealth>(`/civic-health/wards/${id}`);
  const name = data?.ward.name ?? t('ward'), crumbs = [{ label: t('title'), href: '/civic-health' }, { label: name }];
  if (!data) return <div className="cq-content"><PageHeader crumbs={crumbs} title={name} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : missing ? <EmptyState icon={FiHeart} title={t('missing')} /> : <ErrorState onRetry={reload} />}</Card></div>;
  const { ward, history } = data;
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs} title={name} note={range(data.period)} />
      <div className="cq-row"><ScoreBadge {...ward} />{ward.reported !== null && <span className="cq-muted">{t('reportedCount', { count: ward.reported })}</span>}</div>
      <div className="cq-two">
        <Card title={t('madeOf')}>{ward.score === null && ward.reported === null ? <p className="cq-muted">{t('tooFew', { count: data.minimum })}</p> : <HealthParts parts={ward.parts} weights={data.weights} />}</Card>
        <Card title={t('overTime')} description={t('overTimeText')}>{history.length < 2 ? <p className="cq-muted">{t('noHistory')}</p> : <div className="cq-stack"><ScoreLine label={t('overTime')} points={history.map((point) => ({ label: day(point.day), score: point.score }))} /><p className="cq-small">{t('change', { from: day(history[0].day), before: history[0].score, to: day(history.at(-1)!.day), after: history.at(-1)!.score })}</p></div>}</Card>
      </div>
      <p className="cq-small cq-muted">{t('method', { count: data.minimum })}</p>
    </div>
  );
}
