'use client';

import { useCity } from '@/lib/site';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert, Card, ErrorState, NavLink, PageHeader, Select, SkeletonList } from '@/components/ui';
import { SettingsContext } from '@/lib/city-settings';
import type { CitySettings, Drafts } from '@/lib/city-settings';
import { useLoaded } from '@/lib/incidents';
import { may, settingsPages, switchedOn } from '@/lib/navigation';
import { useAdminUser } from '../admin-user';

/** Every section shares one copy of the settings, so moving between them neither loads again nor loses a change. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('settings');
  const nav = useTranslations('nav');
  const incidents = useTranslations('incidents');
  const cityName = useCity();
  const pathname = usePathname();
  const router = useRouter();
  const { permissions } = useAdminUser();
  const allowed = may(permissions, 'settings.manage');
  const { data, state, stale, reload, refresh } = useLoaded<CitySettings>(allowed ? '/settings' : null);
  const [drafts, setDrafts] = useState<Drafts>({});
  const unsaved = Object.keys(drafts).length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  const shared = useMemo(() => data && { settings: data, refresh, drafts, setDrafts }, [data, refresh, drafts]);
  if (!shared) return <div className="cq-content"><PageHeader title={t('title')} /><Card>{!allowed || state === 'denied' ? <ErrorState kind="denied" /> : state === 'loading' ? <SkeletonList rows={6} /> : <ErrorState onRetry={reload} />}</Card></div>;
  const pages = switchedOn(settingsPages(permissions), shared.settings.features);
  return (
    <SettingsContext.Provider value={shared}>
      <div className="cq-content">
        <PageHeader title={t('title')} note={t('note', { city: cityName || shared.settings.city.name })} />
        {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
        <div className="cq-settings">
          <nav aria-label={t('sections')}>{pages.map((page) => <NavLink key={page.href} item={{ label: nav(page.key), href: page.href, icon: page.icon, active: pathname === page.href }} />)}</nav>
          <div className="cq-stack" data-gap="6">
            <div className="cq-settingspick"><Select aria-label={t('sections')} value={pathname} onChange={(event) => router.push(event.target.value)} options={pages.map((page) => ({ value: page.href, label: nav(page.key) }))} /></div>
            {children}
          </div>
        </div>
      </div>
    </SettingsContext.Provider>
  );
}
