'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FiArrowDown, FiArrowRight, FiArrowUp, FiTrendingUp } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, PageHeader, SkeletonList, StatCard, showToast } from '@/components/ui';
import { useDays } from '@/components/figures/parts';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import { useCategoryLabel, useLoaded } from '@/lib/incidents';

type Trend = 'more' | 'same' | 'fewer';
type Line = { key: string; name: string | null; expected: number; low: number; high: number; last: number; trend: Trend };
type Forecast = {
  id: string; period: { from: string; to: string }; ready: boolean; enough: boolean; needed: number; total: number; feedback: 'USEFUL' | 'NOT_USEFUL' | null; check: { weeks: number; error: number; plainError: number; inRange: number; ranges: number };
  city: Line | null; wards: Line[]; types: Line[]; past: Array<{ from: string; expected: number; low: number; high: number; came: number }>; assets: Array<{ id: string; name: string; code: string; ward: string | null; count: number }> | null;
};
const TREND: Record<Trend, IconType> = { more: FiArrowUp, same: FiArrowRight, fewer: FiArrowDown };

export default function PredictionsPage() {
  return <FeaturePage feature="predictions"><Predictions /></FeaturePage>;
}
function Lines({ title, first, rows, nameOf }: { title: string; first: string; rows: Line[]; nameOf: (line: Line) => string }) {
  const t = useTranslations('predictions');
  const [all, setAll] = useState(false);
  return <Card title={title} flush>{rows.length ? <><div className="cq-ratescroll" data-trend tabIndex={0} role="region" aria-label={title}><table className="cq-table"><thead><tr><th scope="col">{first}</th><th scope="col" className="cq-num">{t('lastWeek')}</th><th scope="col" className="cq-num">{t('expected')}</th><th scope="col">{t('trend')}</th></tr></thead>
    <tbody>{(all ? rows : rows.slice(0, 10)).map((line) => <tr key={line.key}><td className="cq-strong">{nameOf(line)}</td><td className="cq-num">{line.last}</td><td className="cq-num">{line.expected}<span className="cq-small cq-muted block">{t('range', { low: line.low, high: line.high })}</span></td><td><Badge tone={line.trend === 'more' ? 'warning' : 'neutral'} icon={TREND[line.trend]}>{t(`is.${line.trend}`)}</Badge></td></tr>)}</tbody></table></div>
    {rows.length > 10 && <div className="p-3"><Button type="button" size="sm" variant="ghost" onClick={() => setAll(!all)}>{t(all ? 'less' : 'all', { count: rows.length })}</Button></div>}</> : <p className="cq-muted p-5">{t('noLines')}</p>}</Card>;
}
function Predictions() {
  const t = useTranslations('predictions');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const { day } = useDays();
  const { data, state, stale, reload, refresh } = useLoaded<Forecast>('/forecasts');
  const [busy, setBusy] = useState('');
  if (!data) return <div className="cq-content"><PageHeader title={t('title')} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;
  const say = async (feedback: 'USEFUL' | 'NOT_USEFUL') => { setBusy(feedback); try { await apiFetch(`/forecasts/${data.id}/feedback`, { method: 'POST', body: JSON.stringify({ feedback }) }); await refresh(); showToast(t('thanks')); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(''); } };
  const { check, city } = data;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note', { from: day(data.period.from), to: day(data.period.to) })} />
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {!data.ready || !city ? <Card><EmptyState icon={FiTrendingUp} title={t(data.enough ? 'quietTitle' : 'fewTitle')}>{data.enough ? t('quietText', { error: check.error, plain: check.plainError }) : t('fewText', { count: data.total, needed: data.needed })}</EmptyState></Card> : <>
        <Alert tone="neutral" title={t('advice')}>{t('adviceText')}</Alert>
        <div className="cq-stats" data-three><StatCard label={t('expected')} value={city.expected} note={t('likely', { low: city.low, high: city.high })} /><StatCard label={t('lastWeek')} value={city.last} note={t('reported')} /><StatCard label={t('trend')} value={t(`is.${city.trend}`)} note={t('against')} /></div>
        <div className="cq-pair cq-even"><Lines title={t('byWard')} first={t('ward')} rows={data.wards} nameOf={(line) => line.name ?? ''} /><Lines title={t('byType')} first={t('type')} rows={data.types} nameOf={(line) => label(line.key)} /></div>
        <div className="cq-pair cq-even">
          <Card title={t('good')} description={t('goodText', { weeks: check.weeks })}><div className="cq-stack"><p>{t('error', { error: check.error, plain: check.plainError })}</p><p>{t('inRange')}</p>
            {data.past.length > 0 && <table className="cq-table"><thead><tr><th scope="col">{t('weekFrom')}</th><th scope="col" className="cq-num">{t('expected')}</th><th scope="col" className="cq-num">{t('came')}</th></tr></thead><tbody>{data.past.map((week) => <tr key={week.from}><td>{day(week.from)}</td><td className="cq-num">{week.expected} <span className="cq-small cq-muted">{t('range', { low: week.low, high: week.high })}</span></td><td className="cq-num">{week.came}</td></tr>)}</tbody></table>}</div></Card>
          <Card title={t('helped')} description={t('helpedText')}><div className="cq-row">{(['USEFUL', 'NOT_USEFUL'] as const).map((value) => <Button key={value} type="button" variant={data.feedback === value ? 'primary' : 'secondary'} aria-pressed={data.feedback === value} isLoading={busy === value} onClick={() => void say(value)}>{t(`say.${value}`)}</Button>)}</div></Card>
        </div>
      </>}
      {data.assets && data.assets.length > 0 && <Card title={t('assets')} description={t('assetsText')} flush><ul className="cq-list">{data.assets.map((asset) => <li key={asset.id}><Link href={`/admin/assets/${asset.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{asset.name}</span><span className="cq-small cq-muted">{[asset.code, asset.ward].filter(Boolean).join(', ')}</span></span><span className="cq-small">{t('times', { count: asset.count })}</span></Link></li>)}</ul></Card>}
      <p className="cq-small cq-muted">{t('method')}</p>
    </div>
  );
}
