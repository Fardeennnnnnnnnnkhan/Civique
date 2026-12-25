'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FiCheck, FiEdit2, FiGlobe, FiLink, FiLock, FiMoreHorizontal, FiPlus, FiUnlock } from 'react-icons/fi';
import { Alert, Badge, Button, Card, DropdownMenu, EmptyState, ErrorState, FormField, IconButton, Input, PageHeader, Select, SkeletonList, showToast } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { apiFetch } from '@/lib/api/client';
import { useLoaded } from '@/lib/incidents';
import { forgetSite } from '@/lib/site';
import type { Feature } from '@/lib/site';

type Missing = 'WARDS' | 'DEPARTMENTS' | 'ROUTING' | 'ADMIN';
type City = { id: string; name: string; nameHi: string | null; slug: string | null; active: boolean; working: boolean; wards: number; people: number; problems: number; features: Feature[]; missing: Missing[] };
const WHERE: Record<Missing, string> = { WARDS: '/admin/settings/areas', DEPARTMENTS: '/admin/settings/departments', ROUTING: '/admin/settings/routing', ADMIN: '/admin/people' };
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, toSlug = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 63);

export default function CitiesPage() {
  const t = useTranslations('cities');
  const { data, state, reload, refresh } = useLoaded<{ cities: City[] }>('/tenants');
  const [adding, setAdding] = useState(false);
  const changed = () => { forgetSite(); void refresh(); };
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={data ? <Button type="button" icon={FiPlus} onClick={() => setAdding(true)}>{t('add')}</Button> : undefined} />
      <Card flush>{!data ? state === 'loading' ? <SkeletonList rows={3} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} /> : !data.cities.length ? <EmptyState icon={FiGlobe} title={t('none')} /> : <ul className="cq-list">{data.cities.map((city) => <CityRow key={city.id} city={city} last={data.cities.filter((item) => item.active).length === 1} onChange={changed} />)}</ul>}</Card>
      <p className="cq-small cq-muted">{t('shared')}</p>
      {adding && data && <CitySheet city={null} others={data.cities} onClose={() => setAdding(false)} onDone={() => { setAdding(false); showToast(t('added')); changed(); }} />}
    </div>
  );
}
function CityRow({ city, last, onChange }: { city: City; last: boolean; onChange: () => void }) {
  const t = useTranslations('cities');
  const parts = useTranslations('settings.featuresPart');
  const [open, setOpen] = useState<'rename' | 'lifecycle' | ''>('');
  const work = async () => { try { await apiFetch('/tenants/working', { method: 'PUT', body: JSON.stringify({ cityId: city.id }) }); showToast(t('nowWorking', { city: city.name })); onChange(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  const copy = async () => { try { await navigator.clipboard.writeText(`${window.location.origin}/city/${city.slug}`); showToast(t('copied')); } catch { showToast(`/city/${city.slug}`); } };
  const ready = !city.missing.length;
  return <li className="p-5 cq-stack" data-gap="3">
    <div className="cq-row" data-between data-nowrap><h2 className="cq-cardtitle cq-grow">{city.name}</h2><Badge tone={city.active ? 'success' : 'neutral'}>{t(city.active ? 'open' : 'closed')}</Badge>
      <DropdownMenu label={t('more', { city: city.name })} trigger={<IconButton type="button" icon={FiMoreHorizontal} label={t('more', { city: city.name })} />} items={[{ icon: FiEdit2, label: t('rename'), onSelect: () => setOpen('rename') }, ...(city.active && city.slug ? [{ icon: FiLink, label: t('copyLink'), onSelect: () => void copy() }] : []),
        city.active ? { icon: FiLock, label: t('close'), destructive: true, disabled: last, onSelect: () => setOpen('lifecycle') } : { icon: FiUnlock, label: t('openIt'), disabled: !ready, onSelect: () => setOpen('lifecycle') }]} /></div>
    <p className="cq-small cq-muted">{[t('wards', { count: city.wards }), t('people', { count: city.people }), t('problems', { count: city.problems })].join(', ')}{city.features.length > 0 && `. ${t('extra', { list: city.features.map((key) => parts(`${key}.name`)).join(', ') })}`}</p>
    {!ready && <Alert tone="neutral" title={t('missingTitle')}><ul>{city.missing.map((item) => <li key={item}>{city.working ? <Link className="cq-link" href={WHERE[item]}>{t(`missing.${item}`)}</Link> : t(`missing.${item}`)}</li>)}</ul></Alert>}
    {!city.active && ready && <p className="cq-small">{t('readyText')}</p>}
    <div>{city.working ? <p className="cq-row cq-small"><FiCheck aria-hidden />{t('working')}</p> : <Button type="button" size="sm" variant="secondary" onClick={() => void work()}>{t('workHere')}</Button>}</div>
    {open === 'rename' && <CitySheet city={city} others={[]} onClose={() => setOpen('')} onDone={() => { setOpen(''); showToast(t('saved')); onChange(); }} />}
    {open === 'lifecycle' && <ReasonDialog title={t(city.active ? 'closeTitle' : 'openTitle', { city: city.name })} description={t(city.active ? 'closeText' : 'openText', { count: city.problems })} label={t('why')} hint={t('kept')} confirm={t(city.active ? 'close' : 'openIt')} destructive={city.active} onClose={() => setOpen('')} onConfirm={async (reason) => { await apiFetch(`/tenants/${city.id}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ active: !city.active, reason }) }); setOpen(''); showToast(t(city.active ? 'isClosed' : 'isOpen', { city: city.name })); onChange(); }} />}
  </li>;
}
function CitySheet({ city, others, onClose, onDone }: { city: City | null; others: City[]; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('cities');
  const [name, setName] = useState(city?.name ?? ''), [nameHi, setNameHi] = useState(city?.nameHi ?? ''), [own, setOwn] = useState<string | null>(city?.slug ?? null), [copyFrom, setCopy] = useState(others[0]?.id ?? '');
  const slug = own ?? toSlug(name), good = SLUG.test(slug);
  return <DecisionSheet title={t(city ? 'rename' : 'add')} subject={city?.name ?? t('addText')} confirm={t(city ? 'save' : 'add')} valid={name.trim().length > 1 && good} onClose={onClose} onSave={async () => { await apiFetch(`/tenants${city ? `/${city.id}` : ''}`, { method: city ? 'PATCH' : 'POST', body: JSON.stringify({ name: name.trim(), nameHi: nameHi.trim() || null, slug, ...(city ? {} : { copyFrom: copyFrom || null }) }) }); onDone(); }}>
    {(tried) => <>
      <FormField label={t('name')} error={tried && name.trim().length < 2 ? t('needName') : ''}><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></FormField>
      <FormField label={t('nameHi')} optional hint={t('nameHiHint')}><Input lang="hi" value={nameHi} maxLength={80} onChange={(event) => setNameHi(event.target.value)} /></FormField>
      <FormField label={t('short')} hint={t('shortHint', { slug: slug || '…' })} error={tried && !good ? t('needShort') : ''}><Input value={slug} maxLength={63} autoCapitalize="none" spellCheck={false} onChange={(event) => setOwn(event.target.value.toLowerCase())} /></FormField>
      {city && own !== city.slug && <Alert tone="warning">{t('linkChanges')}</Alert>}
      {!city && <FormField label={t('copy')} hint={t('copyHint')}><Select value={copyFrom} onChange={(event) => setCopy(event.target.value)} options={[...others.map((item) => ({ value: item.id, label: item.name })), { value: '', label: t('copyNothing') }]} /></FormField>}
    </>}
  </DecisionSheet>;
}
