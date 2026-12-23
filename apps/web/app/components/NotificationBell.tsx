'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { FiBell } from 'react-icons/fi';
import { Button, EmptyState, ErrorState, IconButton, Popover, SkeletonList, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useNow } from '@/lib/incidents';
import { socket } from '../utils/socket';

type Notification = { id: string; title: string; message: string; link?: string | null; read: boolean; createdAt: string };
type Page = { notifications?: Notification[]; unreadCount?: number; pagination?: { hasMore?: boolean; nextCursor?: string | null } };

export default function NotificationBell({ userId }: { userId: string }) {
  const t = useTranslations('notifications');
  const format = useFormatter();
  const router = useRouter();
  const now = useNow();
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = useCallback((after?: string | null) => {
    const query = new URLSearchParams({ limit: '20', ...(after ? { cursor: after } : {}) });
    return apiFetch<Page>(`/notifications?${query}`).then((page) => {
      const next = page.notifications ?? [];
      setItems((before) => after ? [...before, ...next.filter((item) => !before.some((old) => old.id === item.id))] : next);
      setUnread(page.unreadCount ?? next.filter((item) => !item.read).length);
      setCursor(page.pagination?.hasMore ? page.pagination.nextCursor ?? null : null);
      setState('ready');
    }).catch(() => setState('error'));
  }, []);

  useEffect(() => {
    void load();
    const receive = (item: Notification) => {
      setItems((before) => before.some((old) => old.id === item.id) ? before : [item, ...before]);
      if (!item.read) setUnread((count) => count + 1);
      showToast(<><p>{item.title}</p><p className="cq-small cq-muted">{item.message}</p></>);
    };
    socket.connect();
    socket.on('notification:received', receive);
    return () => { socket.off('notification:received', receive); socket.disconnect(); };
  }, [userId, load]);

  const markAll = () => apiFetch('/notifications/read-all', { method: 'POST', body: '{}' })
    .then(() => { setItems((before) => before.map((item) => ({ ...item, read: true }))); setUnread(0); })
    .catch(() => setState('error'));

  const choose = (item: Notification) => {
    setOpen(false);
    if (!item.read) {
      // Opening the record matters more than the read mark; a failed mark stays unread and can be retried.
      apiFetch(`/notifications/${item.id}/read`, { method: 'POST', body: '{}' })
        .then(() => { setItems((before) => before.map((old) => old.id === item.id ? { ...old, read: true } : old)); setUnread((count) => Math.max(0, count - 1)); })
        .catch(() => undefined);
    }
    if (item.link) router.push(item.link);
  };

  return (
    <Popover label={t('title')} open={open} onOpenChange={setOpen} trigger={<IconButton icon={FiBell} label={t('open', { count: unread })} dot={unread > 0} />}>
      <div className="cq-row px-4 pt-3.5 pb-1.5" data-between><strong>{t('title')}</strong>{unread > 0 && <Button type="button" size="sm" variant="ghost" onClick={markAll}>{t('markAll')}</Button>}</div>
      {state === 'loading' ? <SkeletonList rows={3} /> : state === 'error' && !items.length ? <ErrorState onRetry={() => load()} />
        : !items.length ? <EmptyState icon={FiBell} title={t('empty')}>{t('emptyText')}</EmptyState>
        : <div className="max-h-96 overflow-y-auto"><ul className="cq-list">{items.map((item) => <li key={item.id}><button type="button" className="cq-listrow px-4 py-3" onClick={() => choose(item)}><span className="cq-grow"><span className="cq-strong block">{item.title}</span><span className="cq-small block">{item.message}</span><span className="cq-small cq-muted">{format.relativeTime(new Date(item.createdAt), now)}</span></span>{!item.read && <i className="size-2.25 shrink-0 rounded-full bg-highlight"><span className="cq-sr">{t('unread')}</span></i>}</button></li>)}</ul>
          {cursor && <div className="p-2 text-center"><Button type="button" size="sm" variant="ghost" onClick={() => load(cursor)}>{t('older')}</Button></div>}</div>}
    </Popover>
  );
}
