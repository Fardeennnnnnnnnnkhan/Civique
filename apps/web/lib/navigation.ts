import type { IconType } from 'react-icons';
import { FiBarChart2, FiCheckSquare, FiClock, FiEye, FiFileText, FiHelpCircle, FiHome, FiInbox, FiMap, FiSearch, FiSettings, FiShield, FiSliders, FiTool, FiUser, FiUsers } from 'react-icons/fi';
import type en from '../messages/en.json';

export type NavKey = keyof typeof en.nav;
export type NavigationItem = { key: NavKey; href: string; icon: IconType };
export type NavigationGroup = { key?: NavKey; items: NavigationItem[] };
export type ShellKind = 'official' | 'citizen' | 'worker';

/*
 * Socio, predictions, integrations, city tenants, assets and civic health are switched off for the pilot,
 * so nothing links to them. Audit history joins Insights when Module 11 builds the page.
 */
const NAVIGATION: Record<ShellKind, NavigationGroup[]> = {
  citizen: [{ items: [{ key: 'home', href: '/', icon: FiHome }, { key: 'map', href: '/map', icon: FiMap }, { key: 'myReports', href: '/my-reports', icon: FiFileText }, { key: 'help', href: '/help', icon: FiHelpCircle }] }],
  worker: [{ items: [{ key: 'today', href: '/admin/worker', icon: FiTool }, { key: 'history', href: '/admin/worker/history', icon: FiClock }, { key: 'profile', href: '/profile', icon: FiUser }] }],
  official: [
    { key: 'work', items: [{ key: 'dashboard', href: '/admin', icon: FiHome }, { key: 'incidents', href: '/admin/incidents', icon: FiInbox }, { key: 'reviews', href: '/admin/reviews', icon: FiCheckSquare }, { key: 'deadlines', href: '/admin/deadlines', icon: FiClock }, { key: 'map', href: '/map', icon: FiMap }] },
    { key: 'insights', items: [{ key: 'analytics', href: '/admin/analytics', icon: FiBarChart2 }, { key: 'accountability', href: '/accountability', icon: FiEye }] },
    { key: 'administration', items: [{ key: 'people', href: '/admin/people', icon: FiUsers }, { key: 'settings', href: '/admin/settings', icon: FiSettings }] },
  ],
};

/** Reached from Settings and from search, not from the menu. */
export function settingsPages(role: string): NavigationItem[] {
  const pages: NavigationItem[] = [{ key: 'geography', href: '/admin/geography', icon: FiMap }, { key: 'priorityRules', href: '/admin/priority', icon: FiSliders }];
  return ['CITY_ADMIN', 'COMMISSIONER', 'SUPER_ADMIN'].includes(role) ? [...pages, { key: 'roles', href: '/admin/roles', icon: FiShield }] : pages;
}

export const shellKind = (role: string): ShellKind => (role === 'CITIZEN' ? 'citizen' : role === 'FIELD_WORKER' ? 'worker' : 'official');
const GUEST: NavigationGroup[] = [{ items: [...NAVIGATION.citizen[0].items.slice(0, 2), { key: 'track', href: '/track', icon: FiSearch }, NAVIGATION.citizen[0].items[3]] }];
export const navigationFor = (role: string, guest = false) => (guest ? GUEST : NAVIGATION[shellKind(role)]);

/** The most specific menu item that contains this page. */
export function activeHref(pathname: string, groups: NavigationGroup[]): string | undefined {
  const settings = ['/admin/geography', '/admin/priority', '/admin/roles'].some((href) => pathname.startsWith(href));
  const path = settings ? '/admin/settings' : pathname.startsWith('/admin/duplicates') ? '/admin/reviews' : /^\/report\/(?!sent$)/.test(pathname) ? '/my-reports' : pathname;
  return groups.flatMap((group) => group.items).map((item) => item.href)
    .filter((href) => path === href || (href !== '/' && href !== '/admin' && path.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
}
