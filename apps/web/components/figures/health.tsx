'use client';

import { useTranslations } from 'next-intl';
import { FiAlertTriangle, FiCheckCircle, FiMinusCircle } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Badge } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { HEALTH_PARTS } from '@/lib/health';
import type { Health, Weights } from '@/lib/health';

const LOOK: Record<'good' | 'fair' | 'poor', [Tone, IconType]> = { good: ['success', FiCheckCircle], fair: ['warning', FiMinusCircle], poor: ['danger', FiAlertTriangle] };
/** The number with its word, so colour is never the only sign. */
export function ScoreBadge({ score, level }: Pick<Health, 'score' | 'level'>) {
  const t = useTranslations('civicHealth');
  if (score === null || !level) return <Badge>{t('unknown')}</Badge>;
  return <Badge tone={LOOK[level][0]} icon={LOOK[level][1]}>{t('scoreWord', { score, word: t(`level.${level}`) })}</Badge>;
}

export function HealthParts({ parts, weights }: { parts: Health['parts']; weights: Weights }) {
  const t = useTranslations('civicHealth');
  return <ul className="cq-stack" data-gap="6">{HEALTH_PARTS.map((part) => { const value = parts[part]; return <li key={part} className="cq-stack" data-gap="2">
    <div className="cq-row" data-between data-nowrap><span className="cq-strong">{t(`part.${part}.name`)}</span><span className="cq-strong">{value === null ? <span className="cq-small cq-muted">{t('notCounted')}</span> : t('outOf', { value })}</span></div>
    {value !== null && <span className="cq-meter" aria-hidden><i style={{ width: `${value}%` }} /></span>}
    <span className="cq-small cq-muted">{t(`part.${part}.text`)} {t('counts', { share: Math.round(weights[part] * 100) })}</span>
  </li>; })}</ul>;
}

/** The score over time. The table below it holds the same numbers for people who cannot see the line. */
export function ScoreLine({ points, label }: { points: Array<{ label: string; score: number }>; label: string }) {
  const width = 600, height = 160, x = (index: number) => 10 + (index / Math.max(1, points.length - 1)) * (width - 20), y = (score: number) => height - 12 - (score / 100) * (height - 24);
  return <svg className="cq-line" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}. ${points.map((point) => `${point.label}: ${point.score}`).join(', ')}.`}>
    {[0, 50, 75, 100].map((mark) => <line key={mark} x1="0" x2={width} y1={y(mark)} y2={y(mark)} data-mark />)}
    <polyline points={points.map((point, index) => `${x(index)},${y(point.score)}`).join(' ')} />
    {points.map((point, index) => <circle key={point.label} cx={x(index)} cy={y(point.score)} r={points.length > 40 ? 2 : 4}><title>{`${point.label}: ${point.score}`}</title></circle>)}
  </svg>;
}
