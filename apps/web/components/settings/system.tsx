'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiRotateCw, FiSlash } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Badge, Button, Card, ErrorState, SkeletonList, showToast } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

const PARTS = ['database', 'worker', 'clockwork', 'ai', 'photos', 'email'] as const;
type State = 'good' | 'trouble' | 'stopped' | 'off';
type Part = { state: State; detail: string | null; ms?: number; at?: string | null; count?: number };
type System = { at: string; parts: Record<(typeof PARTS)[number], Part>; failedMessages: number; errors: Array<{ fingerprint: string; source: 'api' | 'web' | 'worker'; place: string; message: string; count: number; lastAt: string }> };
const LOOK: Record<State, [Tone, IconType]> = { good: ['success', FiCheckCircle], trouble: ['warning', FiAlertTriangle], stopped: ['danger', FiAlertCircle], off: ['neutral', FiSlash] };

export function SystemPart() {
  const t = useTranslations('settings.systemPart');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const { data, state, stale, reload, refresh } = useLoaded<System>('/settings/system');
  const [busy, setBusy] = useState(''), [now, setNow] = useState(false);
  const check = async () => { setBusy('check'); await refresh(); setBusy(''); setNow(true); };
  const retry = async () => { setBusy('retry'); try { const { count } = await apiFetch<{ count: number }>('/settings/system/retry', { method: 'POST', body: '{}' }); showToast(t('retried', { count })); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(''); } };
  const seen = async () => { setBusy('seen'); try { await apiFetch('/settings/system/errors/seen', { method: 'POST', body: JSON.stringify({ fingerprints: data?.errors.map((item) => item.fingerprint) ?? [] }) }); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(''); } };
  if (!data) return <Card>{state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card>;
  const trouble = data.errors.length > 0 || PARTS.some((part) => ['trouble', 'stopped'].includes(data.parts[part].state));
  const detail = (key: (typeof PARTS)[number], part: Part) => [t(`detail.${key}.${part.state}` as 'detail.database.good'), part.ms !== undefined && part.state === 'good' ? t('answersIn', { ms: part.ms }) : '', part.at && part.state !== 'good' ? t('lastSign', { when: shortDateTime(part.at, locale) }) : '', key === 'worker' && part.count ? t('waiting', { count: part.count }) : ''].filter(Boolean).join(' ');
  return <>
    {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
    <Card title={t('title')} description={`${t('checked', { when: shortDateTime(data.at, locale) })} ${t(trouble ? 'needsLook' : 'allGood')}`} action={<Button type="button" size="sm" variant="secondary" icon={FiRotateCw} isLoading={busy === 'check'} onClick={() => void check()}>{t('check')}</Button>} flush>
      <ul className="cq-list">{PARTS.map((key) => { const part = data.parts[key], [tone, icon] = LOOK[part.state]; return <li key={key} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{t(`part.${key}`)}</span><span className="cq-small cq-muted">{detail(key, part)}</span></span><Badge tone={tone} icon={icon}>{t(`state.${part.state}`)}</Badge></li>; })}</ul>
      <p className="sr-only" role="status">{now && !busy ? t('checkedAgain') : ''}</p>
    </Card>
    <Card title={t('failed')}>{data.failedMessages ? <div className="cq-stack"><p>{t('failedText', { count: data.failedMessages })}</p><div><Button type="button" variant="secondary" icon={FiRotateCw} isLoading={busy === 'retry'} onClick={() => void retry()}>{t('tryAgain')}</Button></div></div> : <p className="cq-muted">{t('noneFailed')}</p>}</Card>
    <Card title={t('errors')} description={t('errorsText')} action={data.errors.length > 0 && <Button type="button" size="sm" variant="secondary" isLoading={busy === 'seen'} onClick={() => void seen()}>{t('markSeen')}</Button>} flush={data.errors.length > 0}>{data.errors.length ? <ul className="cq-list">{data.errors.map((item) => <li key={item.fingerprint} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{item.message}</span><span className="cq-small cq-muted">{t(`source.${item.source}`)}, {item.place}. {t('times', { count: item.count })}, {shortDateTime(item.lastAt, locale)}</span></span></li>)}</ul> : <p className="cq-muted">{t('noErrors')}</p>}</Card>
  </>;
}
