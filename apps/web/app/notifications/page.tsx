'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { FiBell, FiSliders } from 'react-icons/fi';
import { Button, ButtonLink, Card, EmptyState, ErrorState, Icon, PageHeader, SkeletonList, Tabs, showToast } from '@/components/ui';
import { MemberFrame } from '@/components/civique/member-frame';
import { apiFetch } from '@/lib/api/client';
import { useNow } from '@/lib/incidents';
import { useNoticeText } from '@/lib/notices';
import type { Notice } from '@/lib/notices';

type Page = { notifications: Notice[]; unreadCount: number; pagination: { hasMore: boolean; nextCursor: string | null } };
const dayKey = (iso: string | number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default function NotificationsPage() {
  return <MemberFrame>{(user) => <Notices role={user.role} />}</MemberFrame>;
}

function Notices({ role }: { role: string }) {
  const t = useTranslations('notifications');
  const format = useFormatter();
  const router = useRouter();
  const now = useNow();
  const words = useNoticeText(role);
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<Notice[]>([]), [unread, setUnread] = useState(0), [cursor, setCursor] = useState<string | null>(null), [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'), [more, setMore] = useState(false);
  const load = useCallback((after?: string) => apiFetch<Page>(`/notifications?limit=50${tab === 'unread' ? '&unread=true' : ''}${after ? `&cursor=${after}` : ''}`).then((page) => {
    setItems((old) => (after ? [...old, ...page.notifications.filter((item) => !old.some((other) => other.id === item.id))] : page.notifications));
    setUnread(page.unreadCount);
    setCursor(page.pagination.hasMore ? page.pagination.nextCursor : null);
    setState('ready');
  }).catch(() => setState((old) => (after || old === 'ready' ? old : 'error'))), [tab]);
  useEffect(() => { void load(); }, [load]);
  const markAll = () => apiFetch('/notifications/read-all', { method: 'POST', body: '{}' }).then(() => { setItems((old) => old.map((item) => ({ ...item, read: true }))); setUnread(0); showToast(t('allRead')); }).catch((error: Error) => showToast(error.message, 'danger'));
  const open = (item: Notice) => {
    if (!item.read) { void apiFetch(`/notifications/${item.id}/read`, { method: 'POST', body: '{}' }).catch(() => undefined); setItems((old) => old.map((other) => (other.id === item.id ? { ...other, read: true } : other))); setUnread((count) => Math.max(0, count - 1)); }
    if (item.link) router.push(item.link);
  };
  const today = dayKey(now), yesterday = dayKey(now - 86_400_000);
  const days = [...new Set(items.map((item) => dayKey(item.createdAt)))];
  const nameOf = (day: string) => (day === today ? t('today') : day === yesterday ? t('yesterday') : format.dateTime(new Date(`${day}T12:00:00+05:30`), { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }));
  return (
    <div className="cq-content" data-narrow>
      <PageHeader title={t('title')} actions={<><ButtonLink href={role === 'CITIZEN' ? '/profile#updates' : '/notifications/choices'} variant="secondary" icon={FiSliders}>{t('choose')}</ButtonLink>{unread > 0 && <Button type="button" variant="ghost" onClick={() => void markAll()}>{t('markAll')}</Button>}</>} />
      <Tabs label={t('show')} value={tab} onChange={(next) => { setTab(next as 'all'); setState('loading'); setItems([]); }} items={[{ id: 'all', label: t('all') }, { id: 'unread', label: t('unread'), count: unread }]} />
      {state === 'loading' ? <Card><SkeletonList rows={5} /></Card> : state === 'error' ? <Card><ErrorState onRetry={() => { setState('loading'); void load(); }} /></Card>
        : !items.length ? <Card><EmptyState icon={FiBell} title={t(tab === 'unread' ? 'allReadTitle' : 'empty')}>{t('emptyText')}</EmptyState></Card>
        : days.map((day) => <Card key={day} title={nameOf(day)} flush><ul className="cq-list">{items.filter((item) => dayKey(item.createdAt) === day).map((item) => { const { title, detail, icon } = words(item); return <li key={item.id}><button type="button" className="cq-listrow" onClick={() => open(item)}><Icon as={icon} /><span className="cq-grow"><span className={item.read ? 'block' : 'cq-cardtitle block'}>{title}</span><span className="cq-small cq-muted">{detail}</span></span><span className="cq-small cq-muted">{format.dateTime(new Date(item.createdAt), { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</span><i className="cq-unread" data-on={!item.read || undefined}>{!item.read && <span className="sr-only">{t('unread')}</span>}</i></button></li>; })}</ul></Card>)}
      {cursor && <div><Button type="button" variant="secondary" isLoading={more} onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}>{t('older')}</Button></div>}
    </div>
  );
}
