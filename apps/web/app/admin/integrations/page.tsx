'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { FiCheckCircle, FiEdit2, FiLink, FiMoreHorizontal, FiPause, FiPlay, FiPlus, FiSearch, FiSend, FiSquare } from 'react-icons/fi';
import { Alert, Badge, Button, Card, DropdownMenu, EmptyState, ErrorState, IconButton, Input, PageHeader, SkeletonList, StatusBadge, Tabs, showToast } from '@/components/ui';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { ConnectionSheet, LinkSheet, StartSheet } from '@/components/connections/sheets';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import type { Conflict, Connection, In, Out, Reference } from '@/lib/connections';
import { useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

const TABS = ['systems', 'conflicts', 'numbers', 'messages'] as const;

export default function ConnectionsPage() {
  return <FeaturePage feature="integrations"><Connections /></FeaturePage>;
}
function Connections() {
  const t = useTranslations('connections');
  const [tab, setTab] = useState<(typeof TABS)[number]>('systems'), [sheet, setSheet] = useState<'add' | 'link' | ''>('');
  const systems = useLoaded<{ adapters: Connection[]; mayStart: boolean; mayChange: boolean }>('/integrations/adapters'), conflicts = useLoaded<{ conflicts: Conflict[] }>('/integrations/conflicts');
  const [turn, setTurn] = useState(0);
  const list = systems.data?.adapters ?? [], mayChange = systems.data?.mayChange ?? false;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={!mayChange ? undefined : tab === 'numbers' && list.length ? <Button type="button" icon={FiLink} onClick={() => setSheet('link')}>{t('link')}</Button> : tab === 'systems' ? <Button type="button" icon={FiPlus} onClick={() => setSheet('add')}>{t('add')}</Button> : undefined} />
      <Tabs label={t('title')} value={tab} onChange={(id) => setTab(TABS.find((item) => item === id) ?? 'systems')} items={TABS.map((id) => ({ id, label: t(`tab.${id}`), count: id === 'conflicts' ? conflicts.data?.conflicts.length : undefined }))} />
      {tab === 'systems' ? <Card flush>{!systems.data ? systems.state === 'loading' ? <SkeletonList rows={3} /> : <ErrorState kind={systems.state === 'denied' ? 'denied' : 'error'} onRetry={systems.reload} /> : !list.length ? <EmptyState icon={FiLink} title={t('none')}>{t('noneText')}</EmptyState> : <ul className="cq-list">{list.map((item) => <SystemRow key={item.id} item={item} mayChange={mayChange} mayStart={systems.data!.mayStart} onChange={() => void systems.refresh()} />)}</ul>}</Card>
        : tab === 'conflicts' ? <Card flush>{!conflicts.data ? conflicts.state === 'loading' ? <SkeletonList rows={3} /> : <ErrorState onRetry={conflicts.reload} /> : !conflicts.data.conflicts.length ? <EmptyState icon={FiCheckCircle} title={t('noConflicts')}>{t('noConflictsText')}</EmptyState> : <ConflictList items={conflicts.data.conflicts} onChange={() => void conflicts.refresh()} />}</Card>
          : tab === 'numbers' ? <Numbers key={turn} mayChange={mayChange} /> : <Messages mayChange={mayChange} />}
      {sheet === 'add' && <ConnectionSheet item={null} onClose={() => setSheet('')} onDone={() => { setSheet(''); void systems.refresh(); }} />}
      {sheet === 'link' && <LinkSheet items={list} onClose={() => setSheet('')} onDone={() => { setSheet(''); setTurn((value) => value + 1); }} />}
    </div>
  );
}
function SystemRow({ item, mayChange, mayStart, onChange }: { item: Connection; mayChange: boolean; mayStart: boolean; onChange: () => void }) {
  const t = useTranslations('connections');
  const locale = useLocale();
  const [open, setOpen] = useState<'change' | 'start' | ''>('');
  const run = async (path: string, init: RequestInit, message: string) => { try { await apiFetch(`/integrations/adapters/${item.id}${path}`, init); showToast(message); onChange(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  const status = (value: string, message: string) => () => void run('/status', { method: 'PATCH', body: JSON.stringify({ status: value }) }, message);
  const facts = [item.url ? t('sendsTo', { host: new URL(item.url).host }) : t('listens'), item.lastOut && t('lastOut', { time: shortDateTime(item.lastOut, locale) }), item.lastIn && t('lastIn', { time: shortDateTime(item.lastIn, locale) }), item.waiting > 0 && t('waiting', { count: item.waiting })].filter(Boolean);
  return <li className="p-5 cq-stack" data-gap="2">
    <div className="cq-row" data-between data-nowrap><h2 className="cq-cardtitle cq-grow">{item.name}</h2><Badge tone={item.status === 'ACTIVE' ? 'success' : item.status === 'PAUSED' ? 'warning' : 'neutral'}>{t(`state.${item.status}`)}</Badge>
      {mayChange && <DropdownMenu label={t('more', { name: item.name })} trigger={<IconButton type="button" icon={FiMoreHorizontal} label={t('more', { name: item.name })} />} items={[{ icon: FiEdit2, label: t('change'), onSelect: () => setOpen('change') },
        ...(item.status !== 'ACTIVE' && mayStart ? [{ icon: FiPlay, label: t('start'), disabled: !item.keyReady, onSelect: () => setOpen('start') }] : []), ...(item.status === 'ACTIVE' ? [...(item.url ? [{ icon: FiSend, label: t('test'), onSelect: () => void run('/test', { method: 'POST', body: '{}' }, t('testSent')) }] : []), { icon: FiPause, label: t('pause'), onSelect: status('PAUSED', t('paused')) }] : []), ...(item.status !== 'DISABLED' ? [{ icon: FiSquare, label: t('stop'), destructive: true, onSelect: status('DISABLED', t('stopped')) }] : [])]} />}</div>
    <p className="cq-small cq-muted">{facts.join('. ')}</p>
    {item.failed > 0 && <Alert tone="warning">{t('failed', { count: item.failed })}</Alert>}
    {!item.keyReady ? <Alert tone="neutral" title={t('noKey')}><span className="cq-posttext">{t('noKeyText', { name: item.keyName })}</span></Alert> : item.status === 'DISABLED' && !mayStart && <p className="cq-small">{t('askSuper')}</p>}
    <p className="cq-small cq-muted cq-posttext">{t('theirAddress', { path: `/api/v1/integrations/webhooks/${item.provider}` })}</p>
    {open === 'change' && <ConnectionSheet item={item} onClose={() => setOpen('')} onDone={() => { setOpen(''); onChange(); }} />}
    {open === 'start' && <StartSheet item={item} onClose={() => setOpen('')} onDone={() => { setOpen(''); onChange(); }} />}
  </li>;
}
function ConflictList({ items, onChange }: { items: Conflict[]; onChange: () => void }) {
  const t = useTranslations('connections');
  const locale = useLocale();
  const [open, setOpen] = useState<Conflict | null>(null);
  return <><ul className="cq-list">{items.map((item) => <li key={item.id} className="p-5 cq-stack" data-gap="2">
    <p className="cq-strong">{t(`kind.${item.kind}`, { name: item.name, other: item.otherTrackingId ?? '' })}</p>
    <div className="cq-row"><span className="cq-small">{t('numberAt', { number: item.externalId, name: item.name })}</span>{item.incidentId && <Link className="cq-link cq-small" href={`/admin/incidents/${item.incidentId}`}>{item.trackingId}</Link>}{item.status && <StatusBadge status={item.status} />}</div>
    {item.note && <p className="cq-posttext">“{item.note}”</p>}<div className="cq-row" data-between><span className="cq-small cq-muted">{shortDateTime(item.at, locale)}</span><Button type="button" size="sm" variant="secondary" onClick={() => setOpen(item)}>{t('settle')}</Button></div></li>)}</ul>
    {open && <ReasonDialog title={t('settle')} description={t('settleText')} label={t('whatFound')} hint={t('kept')} confirm={t('settle')} onClose={() => setOpen(null)} onConfirm={async (resolution) => { await apiFetch(`/integrations/conflicts/${open.id}/resolve`, { method: 'POST', body: JSON.stringify({ resolution }) }); setOpen(null); showToast(t('settled')); onChange(); }} />}</>;
}
function Numbers({ mayChange }: { mayChange: boolean }) {
  const t = useTranslations('connections');
  const locale = useLocale();
  const [words, setWords] = useState(''), [search, setSearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setSearch(words.trim()), 300); return () => clearTimeout(timer); }, [words]);
  const { data, state, reload, refresh } = useLoaded<{ references: Reference[] }>(`/integrations/references?search=${encodeURIComponent(search)}`);
  const remove = async (item: Reference) => { try { await apiFetch(`/integrations/references/${item.id}`, { method: 'DELETE' }); showToast(t('unlinked')); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  return <Card flush><div className="cq-toolbar"><Input className="cq-search" size="sm" icon={FiSearch} type="search" aria-label={t('searchNumbers')} placeholder={t('searchNumbers')} value={words} onChange={(event) => setWords(event.target.value)} /></div>
    {!data ? state === 'loading' ? <SkeletonList rows={4} /> : <ErrorState onRetry={reload} /> : !data.references.length ? <EmptyState icon={FiLink} title={t(search ? 'noMatch' : 'noNumbers')}>{search ? undefined : t('noNumbersText')}</EmptyState> : <ul className="cq-list">{data.references.map((item) => <li key={item.id} className="cq-listrow cq-wraprow"><span className="cq-grow"><span className="cq-strong block">{item.externalId}</span><span className="cq-small cq-muted">{[item.name, item.says && t('theySay', { status: t(`says.${item.says}`) }), shortDateTime(item.seenAt, locale)].filter(Boolean).join(', ')}</span></span>{item.incidentId ? <Link className="cq-link cq-small" href={`/admin/incidents/${item.incidentId}`}>{item.trackingId}</Link> : <span className="cq-small cq-muted">{t('erased')}</span>}{item.status && <StatusBadge status={item.status} />}{mayChange && <Button type="button" size="sm" variant="ghost" aria-label={t('unlinkLabel', { number: item.externalId })} onClick={() => void remove(item)}>{t('unlink')}</Button>}</li>)}</ul>}</Card>;
}
function Messages({ mayChange }: { mayChange: boolean }) {
  const t = useTranslations('connections');
  const statuses = useTranslations('status');
  const locale = useLocale();
  const { data, state, reload, refresh } = useLoaded<{ out: Out[]; in: In[] }>('/integrations/messages');
  const retry = async (id: string) => { try { await apiFetch(`/integrations/deliveries/${id}/retry`, { method: 'POST', body: '{}' }); showToast(t('again')); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  if (!data) return <Card>{state === 'loading' ? <SkeletonList rows={5} /> : <ErrorState onRetry={reload} />}</Card>;
  const why = (item: Out) => (item.code ? t('answered', { code: item.code }) : item.problem === 'NO_KEY' ? t('noKey') : item.problem ? t('noAnswer') : '');
  return <><Card title={t('sent')} flush>{!data.out.length ? <p className="p-5 cq-muted">{t('nothingSent')}</p> : <ul className="cq-list">{data.out.map((item) => <li key={item.id} className="cq-listrow cq-wraprow"><span className="cq-grow"><span className="cq-strong block">{item.event === 'test' ? t('testMessage') : `${item.trackingId}: ${statuses(item.problemStatus as 'OPEN')}`}</span><span className="cq-small cq-muted">{[item.name, shortDateTime(item.at, locale), item.status !== 'DELIVERED' && why(item), item.nextAt && t('nextTry', { time: shortDateTime(item.nextAt, locale) })].filter(Boolean).join(', ')}</span></span><Badge tone={item.status === 'DELIVERED' ? 'success' : item.status === 'FAILED' ? 'danger' : 'neutral'}>{t(`message.${item.status}`)}</Badge>{mayChange && (item.status === 'FAILED' || item.status === 'RETRYING') && <Button type="button" size="sm" variant="secondary" onClick={() => void retry(item.id)}>{t('tryAgain')}</Button>}</li>)}</ul>}</Card>
    <Card title={t('received')} flush>{!data.in.length ? <p className="p-5 cq-muted">{t('nothingReceived')}</p> : <ul className="cq-list">{data.in.map((item) => <li key={item.id} className="cq-listrow cq-wraprow"><span className="cq-grow"><span className="cq-strong block">{item.externalId}{item.says && `: ${t(`says.${item.says}`)}`}</span><span className="cq-small cq-muted">{[item.name, item.trackingId, shortDateTime(item.at, locale)].filter(Boolean).join(', ')}</span></span><Badge tone={item.status === 'PROCESSED' ? 'success' : 'warning'}>{t(item.status === 'PROCESSED' ? 'accepted' : item.problem === 'OLD' ? 'old' : 'unknown')}</Badge></li>)}</ul>}</Card>
    <p className="cq-small cq-muted">{t('keep')}</p></>;
}
