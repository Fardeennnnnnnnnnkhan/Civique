'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, Checkbox, Sheet } from '@/components/ui';
import { useCategoryLabel } from '@/lib/incidents';
import type { Draft, Insights } from '@/lib/report/draft';

export const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
const VERDICTS = ['REAL', 'LIKELY_REAL', 'SUSPICIOUS', 'LIKELY_SYNTHETIC', 'INCONCLUSIVE'] as const;

export function PhotoPreview({ photo, alt }: { photo: Blob | null; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!photo) return;
    const next = URL.createObjectURL(photo);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address must be made and released together
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo]);
  // eslint-disable-next-line @next/next/no-img-element -- a local object URL cannot be optimised
  return photo && url ? <span className="cq-photo" style={{ maxWidth: 320 }}><img src={url} alt={alt} /></span> : null;
}

type Props = { insights: Insights; draft: Draft; onUse: (change: Partial<Draft>) => void };

/** Everything the AI said about the photo, and nothing it did not. The person picks what goes into the report. */
export function InsightsSheet({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  const t = useTranslations('report.insights');
  return <Sheet open={open} onClose={onClose} title={t('title')} description={t('advice')}><Notes {...props} onClose={onClose} /></Sheet>;
}

function Notes({ insights, draft, onUse, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations('report.insights');
  const report = useTranslations('report');
  const category = useCategoryLabel();
  const level = LEVELS.find((item) => item === insights.severity);
  const [use, setUse] = useState({ type: true, text: !draft.text.trim(), urgency: !draft.urgency });
  const can = { type: Boolean(insights.category), text: (insights.summary?.length ?? 0) >= 10, urgency: Boolean(level) };
  const percent = (value: number | null) => (value === null ? '' : t('sure', { percent: Math.round(value * 100) }));
  const section = (title: string, body: ReactNode) => <section className="cq-stack" data-gap="1"><h3 className="cq-cardtitle">{title}</h3>{body}</section>;
  const text = (title: string, value: string | null) => value && section(title, <p>{value}</p>);
  const list = (title: string, items: string[]) => items.length > 0 && section(title, <ul className="cq-bullets">{items.map((item) => <li key={item}>{item}</li>)}</ul>);
  const verdict = VERDICTS.find((item) => item === insights.photo?.verdict);

  const fill = () => {
    const change: Partial<Draft> = {};
    if (can.type && use.type && insights.category !== draft.category) Object.assign(change, { category: insights.category, answers: {}, checked: false, joined: null });
    if (can.text && use.text) change.text = insights.summary!.slice(0, 2000);
    if (can.urgency && use.urgency) change.urgency = level;
    onUse(change);
  };
  const choices = [can.type && use.type, can.text && use.text, can.urgency && use.urgency];

  return <div className="cq-stack" data-gap="6">
    <PhotoPreview photo={draft.photo} alt={report('yourPhoto')} />
    {insights.notCivic && <Alert tone="neutral" title={t('notCivic')}>{t('notCivicText')}</Alert>}
    {insights.title && <p className="cq-section">{insights.title}</p>}
    {insights.category && section(t('type'), <p><strong>{category(insights.category)}</strong> {percent(insights.confidence)}</p>)}
    {insights.notCivic && text(t('why'), insights.reason)}
    {text(t('summary'), insights.summary)}
    {level && section(t('urgency'), <p><strong>{report(`level.${level}`)}</strong></p>)}
    {text(t('why'), insights.notCivic ? null : insights.rationale)}
    {list(t('sees'), insights.observations)}
    {list(t('hazards'), insights.hazards)}
    {text(t('impact'), insights.impact)}
    {text(t('action'), insights.action)}
    {insights.alternatives.length > 0 && section(t('others'), <ul className="cq-bullets">{insights.alternatives.map((item) => <li key={item.category}><strong>{category(item.category)}</strong> {percent(item.confidence)} {item.reason}</li>)}</ul>)}
    {insights.photo && verdict && section(t('photo'), <><p><strong>{t(`verdict.${verdict}`)}</strong> {percent(insights.photo.confidence)}</p>{insights.photo.signals.length > 0 && <ul className="cq-bullets">{insights.photo.signals.map((item) => <li key={item}>{item}</li>)}</ul>}{insights.photo.limitations.map((item) => <p key={item} className="cq-small cq-muted">{item}</p>)}<p className="cq-hint">{t('photoHint')}</p></>)}
    {(can.type || can.text || can.urgency) && <section className="cq-stack" data-gap="2">
      <h3 className="cq-cardtitle">{t('use')}</h3>
      <div>
        {can.type && <Checkbox checked={use.type} onChange={(event) => setUse({ ...use, type: event.target.checked })} label={t('useType', { type: category(insights.category!) })} />}
        {can.text && <Checkbox checked={use.text} onChange={(event) => setUse({ ...use, text: event.target.checked })} label={t('useText')} hint={draft.text.trim() ? t('useTextReplaces') : undefined} />}
        {can.urgency && <Checkbox checked={use.urgency} onChange={(event) => setUse({ ...use, urgency: event.target.checked })} label={t('useUrgency', { level: report(`level.${level!}`) })} />}
      </div>
      <p className="cq-hint">{t('useHint')}</p>
      <div className="cq-row"><Button type="button" disabled={!choices.some(Boolean)} onClick={fill}>{t('useButton')}</Button><Button type="button" variant="ghost" onClick={onClose}>{t('manual')}</Button></div>
    </section>}
  </div>;
}
