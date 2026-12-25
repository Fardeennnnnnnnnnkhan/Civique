'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Card, ErrorState, FormField, Input, SaveBar, SkeletonList, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { HEALTH_PARTS } from '@/lib/health';
import type { HealthPart, Weights } from '@/lib/health';
import { useLoaded } from '@/lib/incidents';

type Draft = Record<HealthPart, string>;
type Effect = { city: { before: number | null; after: number | null }; wards: Array<{ id: string; name: string; before: number | null; after: number }> };
const isShare = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) <= 100;
const map = <T,>(make: (part: HealthPart) => T) => Object.fromEntries(HEALTH_PARTS.map((part) => [part, make(part)])) as Record<HealthPart, T>;

export function HealthWeightsPart() {
  const t = useTranslations('settings.healthPart');
  const parts = useTranslations('civicHealth');
  const { data, state, reload, refresh } = useLoaded<{ policy: string | null; weights: Weights }>('/civic-health/weights');
  const [draft, setDraft] = useState<Draft | null>(null), [effect, setEffect] = useState<Effect | null>(null), [saving, setSaving] = useState(false), [failed, setFailed] = useState('');
  const saved = data && map((part) => String(Math.round(data.weights[part] * 100))), now = draft ?? saved;
  const dirty = Boolean(draft && saved && HEALTH_PARTS.some((part) => draft[part] !== saved[part])), total = now ? HEALTH_PARTS.reduce((sum, part) => sum + (Number(now[part]) || 0), 0) : 0;
  const ready = Boolean(now && HEALTH_PARTS.every((part) => isShare(now[part])) && total === 100), key = dirty && ready ? JSON.stringify(now) : '';
  /* What the change would do, before anyone saves it. */
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => { apiFetch<Effect>('/civic-health/weights/preview', { method: 'POST', body: JSON.stringify({ weights: toWeights(JSON.parse(key) as Draft) }) }).then((found) => { if (live) setEffect(found); }).catch(() => undefined); }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  if (!data || !now) return <Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card>;
  const save = async () => {
    setSaving(true);
    setFailed('');
    try { await apiFetch('/civic-health/weights', { method: 'PUT', body: JSON.stringify({ policy: data.policy, weights: toWeights(now) }) }); await refresh(); setDraft(null); setEffect(null); showToast(t('saved')); } catch (error) { setFailed((error as Error).message); } finally { setSaving(false); }
  };
  const moved = effect?.wards.filter((ward) => ward.before !== ward.after).sort((a, b) => Math.abs(b.after - (b.before ?? 0)) - Math.abs(a.after - (a.before ?? 0))) ?? [];
  return <>
    <Card title={t('title')} description={t('text')}><div className="cq-stack">
      <div className="cq-pair">{HEALTH_PARTS.map((part) => <FormField key={part} label={parts(`part.${part}.name`)} error={isShare(now[part]) ? '' : t('range')}><Input inputMode="numeric" maxLength={3} value={now[part]} endAdornment={<span className="cq-small cq-muted pr-3">%</span>} onChange={(event) => setDraft({ ...now, [part]: event.target.value })} /></FormField>)}</div>
      <p role="status" className={total === 100 ? 'cq-muted' : 'cq-strong'}>{t('total', { total })}</p>
    </div></Card>
    {key && effect && <Card title={t('effect')}>{moved.length || effect.city.before !== effect.city.after ? <ul className="cq-stack" data-gap="2">{effect.city.after !== null && <li className="cq-row cq-strong" data-between><span>{t('city')}</span><span>{effect.city.before ?? '–'} → {effect.city.after}</span></li>}{moved.slice(0, 8).map((ward) => <li key={ward.id} className="cq-row" data-between><span>{ward.name}</span><span>{ward.before ?? '–'} → {ward.after}</span></li>)}</ul> : <p className="cq-muted">{t('noEffect')}</p>}</Card>}
    <Alert tone="neutral">{t('later')}</Alert>
    <SaveBar dirty={dirty} saving={saving} failed={failed} blocked={ready ? undefined : t('must')} onSave={() => void save()} onDiscard={() => { setDraft(null); setFailed(''); }} />
  </>;
}
const toWeights = (draft: Draft): Weights => map((part) => Number(draft[part]) / 100);
