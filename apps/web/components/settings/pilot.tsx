'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Card, ConfirmDialog, FormField, Input, SaveBar, Select, Switch } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { send, useDraft, useSettings } from '@/lib/city-settings';
import { forgetSite } from '@/lib/site';
import type { Feature } from '@/lib/site';

const MONTHS = ['6', '12', '24', '36', '60'];
export function ContactPart() {
  const t = useTranslations('settings.contactPart');
  const { settings: { contact } } = useSettings();
  const saved = { supportEmail: contact.supportEmail ?? '', keepMonths: contact.keepMonths ? String(contact.keepMonths) : '' };
  const [asking, setAsking] = useState<number | null>(null), [looking, setLooking] = useState(false), [problem, setProblem] = useState('');
  const { draft, set, bar } = useDraft('contact', saved, async (next) => { await send('/contact', 'PUT', { mark: contact.mark, supportEmail: next.supportEmail.trim() || null, keepMonths: next.keepMonths ? Number(next.keepMonths) : null }); forgetSite(); }, t('saved'));
  const wrong = draft.supportEmail.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.supportEmail.trim());
  // Erasing cannot be undone, so the number of problems is shown before the choice counts.
  const save = async () => {
    if (!draft.keepMonths || draft.keepMonths === saved.keepMonths) return bar.onSave();
    setLooking(true);
    setProblem('');
    try { setAsking((await apiFetch<{ problems: number }>('/settings/contact/preview', { method: 'POST', body: JSON.stringify({ keepMonths: Number(draft.keepMonths) }) })).problems); } catch (error) { setProblem((error as Error).message); } finally { setLooking(false); }
  };
  return <>
    <Card title={t('reach')} description={t('reachText')}><FormField label={t('email')} optional error={wrong ? t('wrong') : ''}><Input type="email" value={draft.supportEmail} maxLength={254} onChange={(event) => set({ ...draft, supportEmail: event.target.value })} /></FormField></Card>
    <Card title={t('keep')} description={t('keepText')}><div className="cq-stack">
      <FormField label={t('months')}><Select value={draft.keepMonths} onChange={(event) => set({ ...draft, keepMonths: event.target.value })} options={[{ value: '', label: t('undecided') }, ...[...new Set([...MONTHS, saved.keepMonths].filter(Boolean))].sort((a, b) => Number(a) - Number(b)).map((value) => ({ value, label: t('monthCount', { count: Number(value) }) }))]} /></FormField>
      <p className="cq-small cq-muted">{t('goes')}</p><p className="cq-small cq-muted">{t('stays')}</p>
    </div></Card>
    {problem && <Alert tone="danger">{problem}</Alert>}
    <SaveBar {...bar} saving={bar.saving || looking} blocked={wrong ? t('wrong') : undefined} onSave={() => void save()} />
    <ConfirmDialog open={asking !== null} title={t('sure')} description={t('sureText', { count: asking ?? 0, months: Number(draft.keepMonths || 0) })} confirmLabel={t('yes')} destructive onClose={() => setAsking(null)} onConfirm={() => { setAsking(null); bar.onSave(); }} />
  </>;
}

const PARTS: Feature[] = ['health', 'assets', 'predictions', 'socio', 'integrations'];
export function FeaturesPart() {
  const t = useTranslations('settings.featuresPart');
  const { settings: { features: { mark, ...saved } } } = useSettings();
  const { draft, set, bar } = useDraft<Record<Feature, boolean>>('features', saved, async (next) => { await send('/features', 'PUT', { mark, features: next }); forgetSite(); }, t('saved'));
  return <>
    <Card title={t('title')} description={t('text')} flush><ul className="cq-list">{PARTS.map((key) => <li key={key} className="cq-listrow"><Switch className="cq-grow" label={t(`${key}.name`)} hint={t(`${key}.text`)} checked={draft[key]} onChange={(event) => set({ ...draft, [key]: event.target.checked })} /></li>)}</ul></Card>
    <p className="cq-small cq-muted">{t('offText')}</p>
    <SaveBar {...bar} />
  </>;
}
