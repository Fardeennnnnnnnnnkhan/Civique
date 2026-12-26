'use client';

import { useCity } from '@/lib/site';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiDownload } from 'react-icons/fi';
import { Alert, Button, Card, EmptyState, ErrorState, SkeletonList, InsightArt, showToast } from '@/components/ui';
import { Method, PairChart, PeriodSelect, RateTable, useDays } from '@/components/figures/parts';
import type { Days } from '@/components/figures/parts';
import { apiDownload } from '@/lib/api/client';
import { share } from '@/lib/figures';
import type { FigureSet } from '@/lib/figures';
import { useCategoryLabel, useLoaded } from '@/lib/incidents';
import { PublicFooter, PublicFrame } from './frame';

export function FiguresPage({ hadSession }: { hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}><PublicFigures /><PublicFooter /></PublicFrame>;
}

function PublicFigures() {
  const t = useTranslations('publicFigures');
  const figures = useTranslations('figures');
  const incidents = useTranslations('incidents');
  const cityName = useCity();
  const label = useCategoryLabel();
  const { range, number } = useDays();
  const [days, setDays] = useState<Days>('30');
  const [saving, setSaving] = useState(false);
  const { data, state, stale, busy, reload } = useLoaded<FigureSet>(`/incidents/accountability?days=${days}`);
  const download = async () => { setSaving(true); try { await apiDownload(`/incidents/accountability?days=${days}&format=csv`, `civique-public-${days}.csv`); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setSaving(false); } };
  const strong = (text: React.ReactNode) => <strong>{text}</strong>;
  return (
    <div className="cq-content">
      <div className="cq-herorow"><div className="cq-stack"><h1 className="cq-lead">{t('question', { city: cityName || data?.city || '…' })}</h1><p className="cq-muted">{data ? t('updated', { range: range(data.period) }) : t('nightly')}</p><div><PeriodSelect value={days} onChange={setDays} /></div></div><div className="cq-hide-sm"><InsightArt /></div></div>
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {!data ? <Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState onRetry={reload} />}</Card>
        : !data.enough ? <Card><EmptyState art="insight" title={t('emptyTitle')}>{t('emptyText', { count: data.minimum })}</EmptyState></Card>
        : <div className="cq-stack" data-gap="6" aria-busy={busy || undefined}>
          <p className="cq-bigline">{t.rich('fixedOf', { fixed: number(data.total.fixed ?? 0), reported: number(data.total.reported ?? 0), strong })} {data.total.timed !== null && t('onTime', { share: share(data.total.onTime, data.total.timed)! })} {data.total.medianHours !== null && t('typical', { time: figures('hours', { count: data.total.medianHours }) })}</p>
          <PairChart title={t('chart')} set={data} />
          <div className="cq-pair cq-even">
            <RateTable title={t('byType')} first={figures('type')} rows={data.types} minimum={data.minimum} nameOf={(row) => label(row.key)} />
            <RateTable title={t('byDepartment')} first={figures('department')} rows={data.departments} minimum={data.minimum} nameOf={(row) => row.name ?? figures('noDepartment')} />
          </div>
          <RateTable title={t('byWard')} first={figures('ward')} note={t('byWardText')} rows={data.wards} minimum={data.minimum} nameOf={(row) => row.name ?? figures('noWard')} />
          <Method minimum={data.minimum} />
          <div><Button type="button" variant="secondary" icon={FiDownload} isLoading={saving} onClick={() => void download()}>{t('download')}</Button></div>
        </div>}
    </div>
  );
}
