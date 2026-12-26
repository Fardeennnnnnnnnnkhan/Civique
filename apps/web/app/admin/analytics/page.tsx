'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiBarChart2, FiDownload } from 'react-icons/fi';
import { Alert, Button, Card, ChartCard, EmptyState, ErrorState, PageHeader, PriorityBadge, SkeletonList, StatCard, showToast } from '@/components/ui';
import { Method, PairChart, PeriodSelect, RateTable, useDays } from '@/components/figures/parts';
import type { Days } from '@/components/figures/parts';
import { apiDownload } from '@/lib/api/client';
import { share } from '@/lib/figures';
import type { StaffFigures } from '@/lib/figures';
import { useCategoryLabel, useLoaded } from '@/lib/incidents';

export default function AnalyticsPage() {
  const t = useTranslations('analytics');
  const figures = useTranslations('figures');
  const common = useTranslations('common');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const { range, number } = useDays();
  const [days, setDays] = useState<Days>('30');
  const [saving, setSaving] = useState(false);
  const { data, state, stale, busy, reload } = useLoaded<StaffFigures>(`/incidents/analytics?days=${days}`);
  const download = async () => { setSaving(true); try { await apiDownload(`/incidents/analytics?days=${days}&format=csv`, `civique-${days}.csv`); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setSaving(false); } };
  const labels = { chart: common('chart'), table: common('table'), item: figures('type') };
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={data ? [data.area?.name ?? t('everywhere'), range(data.period)].join(', ') : undefined} actions={<><PeriodSelect value={days} onChange={setDays} /><Button type="button" variant="secondary" icon={FiDownload} disabled={!data?.enough} isLoading={saving} onClick={() => void download()}>{figures('download')}</Button></>} />
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {!data ? <Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card> : <div className="cq-stack" data-gap="6" aria-busy={busy || undefined}>
        {!data.enough ? <Card><EmptyState icon={FiBarChart2} title={t('emptyTitle')}>{t('emptyText', { count: data.minimum })}</EmptyState></Card> : <>
          <div className="cq-stats">
            <StatCard label={figures('reported')} value={number(data.total.reported ?? 0)} note={t('fromReports', { count: data.total.reports ?? 0 })} />
            <StatCard label={figures('fixed')} value={share(data.total.fixed, data.total.reported) ?? '–'} note={t('of', { part: number(data.total.fixed ?? 0), whole: number(data.total.reported ?? 0) })} />
            <StatCard label={t('fixedOnTime')} value={share(data.total.onTime, data.total.timed) ?? '–'} note={data.total.timed === null ? figures('tooFew') : t('of', { part: number(data.total.onTime ?? 0), whole: number(data.total.timed) })} />
            <StatCard label={t('typical')} value={data.total.medianHours === null ? '–' : figures('hours', { count: data.total.medianHours })} note={data.total.medianHours === null ? figures('tooFew') : t('sinceReport')} />
          </div>
          <PairChart title={t('keepUp')} set={data} />
          <div className="cq-pair cq-even">
            <ChartCard title={t('most')} unit={figures('problems')} labels={labels} data={data.types.flatMap((row) => (row.reported === null ? [] : [{ label: label(row.key), value: row.reported }]))} empty={<p className="cq-muted">{figures('tooFew')}</p>} />
            <ChartCard title={t('longest')} description={t('longestText')} unit={figures('hoursUnit')} labels={labels} data={data.types.flatMap((row) => (row.medianHours === null ? [] : [{ label: label(row.key), value: row.medianHours }])).sort((a, b) => b.value - a.value)} empty={<p className="cq-muted">{figures('tooFew')}</p>} />
          </div>
          <div className="cq-pair cq-even">
            <RateTable title={t('departments')} first={figures('department')} rows={data.departments} minimum={data.minimum} nameOf={(row) => row.name ?? figures('noDepartment')} />
            <RateTable title={t('wards')} first={figures('ward')} rows={data.wards} minimum={data.minimum} nameOf={(row) => row.name ?? figures('noWard')} />
          </div>
        </>}
        <div className="cq-pair cq-even">
          <Card title={t('now')} description={t('nowText')}><dl className="cq-dl">
            <div><dt>{t('open')}</dt><dd>{number(data.now.open)}</dd></div><div><dt>{t('late')}</dt><dd>{number(data.now.late)}</dd></div>
            {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((level) => <div key={level}><dt><PriorityBadge priority={level} /></dt><dd>{number(data.now.levels[level])}</dd></div>)}
          </dl>{data.now.unchecked > 0 && <p className="cq-small cq-muted mt-4">{t('unchecked', { count: data.now.unchecked })}</p>}</Card>
          <Card title={t('ai')} description={t('aiText')}>{data.ai.answered ? <dl className="cq-dl">
            <div><dt>{t('aiAnswered')}</dt><dd>{number(data.ai.answered)}</dd></div><div><dt>{t('aiDoubted')}</dt><dd>{number(data.ai.doubted)}</dd></div>
            <div style={{ gridColumn: '1 / -1' }}><dt>{t('aiAgreed')}</dt><dd>{data.ai.agreed === null ? t('aiFew', { count: data.minimum }) : `${share(data.ai.agreed, data.ai.decided)} (${t('of', { part: number(data.ai.agreed), whole: number(data.ai.decided) })})`}</dd></div>
          </dl> : <p className="cq-muted">{t('aiNone')}</p>}</Card>
        </div>
        <Method minimum={data.minimum} />
        <p className="cq-small cq-muted">{t('samePublic')}</p>
      </div>}
    </div>
  );
}
