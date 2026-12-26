'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, FormField, Input, Select, showToast } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { apiFetch } from '@/lib/api/client';
import type { Connection } from '@/lib/connections';

type Props = { onClose: () => void; onDone: () => void };
const SHORT = /^[a-z0-9](-?[a-z0-9]){1,39}$/;

export function ConnectionSheet({ item, onClose, onDone }: Props & { item: Connection | null }) {
  const t = useTranslations('connections');
  const [name, setName] = useState(item?.name ?? ''), [provider, setProvider] = useState(item?.provider ?? ''), [url, setUrl] = useState(item?.url ?? '');
  const goodUrl = !url.trim() || /^https?:\/\/\S+$/.test(url.trim()), goodShort = Boolean(item) || SHORT.test(provider.trim());
  const moved = Boolean(item) && item!.status !== 'DISABLED' && url.trim() !== (item!.url ?? '');
  return <DecisionSheet title={t(item ? 'change' : 'add')} subject={item?.name ?? ''} confirm={t('save')} valid={name.trim().length > 1 && goodShort && goodUrl} onClose={onClose} onSave={async () => { await apiFetch(`/integrations/adapters${item ? `/${item.id}` : ''}`, { method: item ? 'PUT' : 'POST', body: JSON.stringify({ name: name.trim(), url: url.trim() || null, ...(item ? {} : { provider: provider.trim() }) }) }); showToast(t('saved')); onDone(); }}>
    {(tried) => <>
      <FormField label={t('name')} hint={t('nameHint')} error={tried && name.trim().length < 2 ? t('needName') : ''}><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></FormField>
      {!item && <FormField label={t('short')} hint={t('shortHint')} error={tried && !goodShort ? t('needShort') : ''}><Input value={provider} maxLength={40} autoCapitalize="none" spellCheck={false} onChange={(event) => setProvider(event.target.value.toLowerCase())} /></FormField>}
      <FormField label={t('address')} optional hint={t('addressHint')} error={tried && !goodUrl ? t('needAddress') : ''}><Input type="url" inputMode="url" value={url} maxLength={500} placeholder="https://" onChange={(event) => setUrl(event.target.value)} /></FormField>
      {moved && <Alert tone="warning">{t('moved')}</Alert>}
    </>}
  </DecisionSheet>;
}
export function StartSheet({ item, onClose, onDone }: Props & { item: Connection }) {
  const t = useTranslations('connections');
  const [code, setCode] = useState('');
  return <DecisionSheet title={t('start')} subject={item.name} confirm={t('start')} valid={Boolean(code.trim())} onClose={onClose} onSave={async () => { await apiFetch(`/integrations/adapters/${item.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'ACTIVE', approvalReference: code.trim() }) }); showToast(t('started')); onDone(); }}>
    {(tried) => <><Alert tone="neutral" title={t('whatGoes')}>{t(item.url ? 'whatGoesText' : 'onlyListens')}</Alert><FormField label={t('code')} hint={t('codeHint')} error={tried && !code.trim() ? t('needCode') : ''}><Input type="password" autoComplete="off" value={code} maxLength={200} onChange={(event) => setCode(event.target.value)} /></FormField></>}
  </DecisionSheet>;
}
export function LinkSheet({ items, onClose, onDone }: Props & { items: Connection[] }) {
  const t = useTranslations('connections');
  const [adapterId, setAdapter] = useState(items[0]?.id ?? ''), [externalId, setExternal] = useState(''), [trackingId, setTracking] = useState('');
  return <DecisionSheet title={t('link')} subject={t('linkText')} confirm={t('link')} valid={Boolean(adapterId && externalId.trim() && trackingId.trim().length > 2)} onClose={onClose} onSave={async () => { await apiFetch('/integrations/references', { method: 'POST', body: JSON.stringify({ adapterId, externalId: externalId.trim(), trackingId: trackingId.trim() }) }); showToast(t('linked')); onDone(); }}>
    {(tried) => <>
      <FormField label={t('system')}><Select value={adapterId} onChange={(event) => setAdapter(event.target.value)} options={items.map((item) => ({ value: item.id, label: item.name }))} /></FormField>
      <FormField label={t('theirNumber')} error={tried && !externalId.trim() ? t('needNumber') : ''}><Input value={externalId} maxLength={100} onChange={(event) => setExternal(event.target.value)} /></FormField>
      <FormField label={t('ourNumber')} hint={t('ourNumberHint')} error={tried && trackingId.trim().length < 3 ? t('needNumber') : ''}><Input value={trackingId} maxLength={60} onChange={(event) => setTracking(event.target.value)} /></FormField>
    </>}
  </DecisionSheet>;
}
