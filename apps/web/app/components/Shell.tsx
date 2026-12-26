'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiInbox, FiLogOut, FiMenu, FiSearch, FiUser } from 'react-icons/fi';
import { BottomBar, Button, ButtonLink, CommandMenu, DropdownMenu, Icon, IconButton, NavLink, OfflineBanner, Sheet, Sidebar, Wordmark } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel, useOverview } from '@/lib/incidents';
import type { QueueIncident } from '@/lib/incidents';
import { saveLocale } from '@/lib/locale';
import { useOnline } from '@/lib/online';
import { useSite } from '@/lib/site';
import { activeHref, navigationFor, morePages, shellKind, switchedOn } from '@/lib/navigation';
import NotificationBell from './NotificationBell';

export type ShellUser = { id: string; email: string; role: string; displayName?: string | null; cityId?: string | null; /** What an admin lets this role do now. */ permissions?: string[] };

const COLLAPSED_KEY = 'civique_sidebar_collapsed';
/** The frame around every signed-in and public page: side menu for officials, top menu for citizens, bottom bar for field workers. */
export default function Shell({ user, onLogout, pending, children }: { user: ShellUser | null; onLogout: () => void; /** Work on this device that sends itself after a reconnect. */ pending?: number; children: ReactNode }) {
  const t = useTranslations('shell');
  const nav = useTranslations('nav');
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && localStorage.getItem(COLLAPSED_KEY) === '1');

  const guest = !user || user.id === 'guest';
  const role = guest ? 'CITIZEN' : user.role;
  const kind = shellKind(role);
  const features = useSite()?.features;
  const source = navigationFor(role, guest, user?.permissions).map((group) => ({ ...group, items: switchedOn(group.items, features) }));
  const active = activeHref(pathname, source);
  const work = useOverview(kind === 'official').data;
  const counts: Partial<Record<string, number>> = { incidents: work?.views.all, reviews: work?.reviews };
  const groups = source.map((group) => ({ label: group.key && nav(group.key), items: group.items.map((item) => ({ label: nav(item.key), href: item.href, icon: item.icon, active: item.href === active, count: counts[item.key] })) }));
  const items = groups.flatMap((group) => group.items);
  const name = guest ? '' : user.email.split('@')[0];

  useEffect(() => {
    if (kind !== 'official') return;
    const onKey = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearch(true); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [kind]);

  const toggleSidebar = () => { localStorage.setItem(COLLAPSED_KEY, collapsed ? '0' : '1'); setCollapsed(!collapsed); };
  const switchLanguage = () => {
    const next = locale === 'en' ? 'hi' : 'en';
    saveLocale(next);
    // Emails and notices follow this choice. The page changes at once, also when saving it fails.
    if (user) void apiFetch('/account', { method: 'PATCH', body: JSON.stringify({ locale: next }) }).catch(() => undefined);
    router.refresh();
  };

  return (
    <div className="cq-ui cq-shell" data-kind={kind}>
      <a href="#content" className="cq-skip">{t('skip')}</a>
      {kind === 'official' && <Sidebar groups={groups} collapsed={collapsed} onToggle={toggleSidebar} />}
      <div className="cq-shellmain">
        <header className="cq-topbar">
          {kind !== 'worker' && <IconButton className="cq-only-mobile" icon={FiMenu} label={t('openMenu')} onClick={() => setMenu(true)} />}
          {kind !== 'official' && <Link href={kind === 'worker' ? '/admin/worker' : '/'} aria-label="Civique"><Wordmark /></Link>}
          {kind === 'citizen' && <nav className="cq-topnav" aria-label={t('mainNavigation')}>{items.map((item) => <NavLink key={item.href} item={item} plain />)}</nav>}
          {kind === 'official' && <SearchTrigger onOpen={() => setSearch(true)} />}
          <span className="cq-grow" />
          <Button type="button" size="sm" variant="ghost" onClick={switchLanguage} lang={locale === 'en' ? 'hi' : 'en'} title={t('switchLanguage')}>{t('otherLanguage')}</Button>
          {guest ? <><ButtonLink href="/signin" size="sm" variant="secondary">{t('signIn')}</ButtonLink><ButtonLink href="/signup" size="sm" className="cq-hide-sm">{t('createAccount')}</ButtonLink></> : <>
            <NotificationBell userId={user.id} role={user.role} />
            <DropdownMenu label={t('account', { name })} trigger={<button type="button" aria-label={t('account', { name })} className="cq-avatarbtn"><span className="cq-avatar">{name.slice(0, 2).toUpperCase()}</span></button>}
              items={[{ icon: FiUser, label: t('profile'), onSelect: () => router.push('/profile') }, '-', { icon: FiLogOut, label: t('signOut'), onSelect: onLogout }]} />
          </>}
        </header>
        {!online && <OfflineBanner pending={pending} saves={kind === 'worker'} />}
        <main id="content" tabIndex={-1} className="cq-page">{children}</main>
        {kind === 'worker' && <BottomBar items={items} />}
      </div>
      {kind !== 'worker' && <Sheet open={menu} side="left" title={<Wordmark />} onClose={() => setMenu(false)}><Sidebar inSheet groups={kind === 'citizen' ? [{ label: t('menu'), items }] : groups} onNavigate={() => setMenu(false)} /></Sheet>}
      {search && <OfficialSearch permissions={user?.permissions} pages={items} onClose={() => setSearch(false)} />}
    </div>
  );
}

function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  const t = useTranslations('search');
  return <button type="button" className="cq-topsearch" aria-label={t('title')} onClick={onOpen}><Icon as={FiSearch} /><span>{t('title')}</span><kbd>Ctrl K</kbd></button>;
}

function OfficialSearch({ permissions, pages, onClose }: { permissions?: string[]; pages: Array<{ label: string; href: string; icon: typeof FiInbox }>; onClose: () => void }) {
  const t = useTranslations('search');
  const nav = useTranslations('nav');
  const router = useRouter();
  const categoryLabel = useCategoryLabel();
  const [incidents, setIncidents] = useState<QueueIncident[]>([]);
  useEffect(() => {
    let live = true;
    // Search still finds pages when the queue cannot be read.
    apiFetch<{ incidents?: QueueIncident[] }>('/incidents/admin-queue?limit=100').then((data) => { if (live) setIncidents(data.incidents ?? []); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const more = switchedOn(morePages(permissions), useSite()?.features).map((page) => ({ label: nav(page.key), href: page.href, icon: page.icon }));
  return <CommandMenu open onClose={onClose} groups={[
    { label: t('incidents'), items: incidents.map((row) => ({ id: row.id, label: incidentTitle(row, categoryLabel), hint: row.publicTrackingId, icon: FiInbox, onSelect: () => router.push(`/admin/incidents/${row.id}`) })) },
    { label: t('pages'), items: [...pages, ...more].map((page) => ({ id: page.href, label: page.label, icon: page.icon, onSelect: () => router.push(page.href) })) },
  ]} />;
}
