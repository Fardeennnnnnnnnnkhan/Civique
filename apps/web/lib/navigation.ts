import type { IconType } from 'react-icons';
import { FiActivity, FiBarChart2, FiBell, FiBriefcase, FiCheckSquare, FiClock, FiCornerUpRight, FiEye, FiFileText, FiGlobe, FiGrid, FiHeart, FiHelpCircle, FiHome, FiInbox, FiList, FiMail, FiLink, FiMap, FiMessageCircle, FiPackage, FiSearch, FiSettings, FiShield, FiTag, FiTool, FiTrendingUp, FiUser, FiUsers } from 'react-icons/fi';
import type { Feature } from './site';
import type en from '../messages/en.json';

export type NavKey = keyof typeof en.nav;
export type NavigationItem = { key: NavKey; href: string; icon: IconType; /** Shown only while the city has this part switched on. */ feature?: Feature };
export type NavigationGroup = { key?: NavKey; items: NavigationItem[] };
export type ShellKind = 'official' | 'citizen' | 'worker';

/* Extra parts carry their `feature`. They show only while the city has them switched on. */
const NAVIGATION: Record<ShellKind, NavigationGroup[]> = {
  citizen: [{ items: [{ key: 'home', href: '/', icon: FiHome }, { key: 'map', href: '/map', icon: FiMap }, { key: 'community', href: '/socio', icon: FiUsers, feature: 'socio' }, { key: 'myReports', href: '/my-reports', icon: FiFileText }, { key: 'help', href: '/help', icon: FiHelpCircle }] }],
  worker: [{ items: [{ key: 'today', href: '/admin/worker', icon: FiTool }, { key: 'history', href: '/admin/worker/history', icon: FiClock }, { key: 'profile', href: '/profile', icon: FiUser }] }],
  official: [
    { key: 'work', items: [{ key: 'dashboard', href: '/admin', icon: FiHome }, { key: 'incidents', href: '/admin/incidents', icon: FiInbox }, { key: 'reviews', href: '/admin/reviews', icon: FiCheckSquare }, { key: 'deadlines', href: '/admin/deadlines', icon: FiClock }, { key: 'assets', href: '/admin/assets', icon: FiPackage, feature: 'assets' }, { key: 'moderation', href: '/admin/moderation', icon: FiMessageCircle, feature: 'socio' }, { key: 'map', href: '/map', icon: FiMap }] },
    { key: 'insights', items: [{ key: 'analytics', href: '/admin/analytics', icon: FiBarChart2 }, { key: 'predictions', href: '/admin/predictions', icon: FiTrendingUp, feature: 'predictions' }, { key: 'accountability', href: '/accountability', icon: FiEye }, { key: 'civicHealth', href: '/civic-health', icon: FiHeart, feature: 'health' }, { key: 'audit', href: '/admin/audit', icon: FiList }] },
    { key: 'administration', items: [{ key: 'people', href: '/admin/people', icon: FiUsers }, { key: 'connections', href: '/admin/integrations', icon: FiLink, feature: 'integrations' }, { key: 'cities', href: '/admin/tenants', icon: FiGlobe }, { key: 'settings', href: '/admin/settings', icon: FiSettings }] },
  ],
};

const SETTINGS: NavigationItem[] = [
  { key: 'areas', href: '/admin/settings/areas', icon: FiMap }, { key: 'departments', href: '/admin/settings/departments', icon: FiBriefcase }, { key: 'types', href: '/admin/settings/types', icon: FiTag }, { key: 'routing', href: '/admin/settings/routing', icon: FiCornerUpRight },
  { key: 'rules', href: '/admin/settings/rules', icon: FiClock }, { key: 'alerts', href: '/admin/settings/alerts', icon: FiBell }, { key: 'contact', href: '/admin/settings/contact', icon: FiMail }, { key: 'features', href: '/admin/settings/features', icon: FiGrid }, { key: 'healthWeights', href: '/admin/settings/health', icon: FiHeart, feature: 'health' }, { key: 'system', href: '/admin/settings/system', icon: FiActivity },
];
export const maySetUp = (role: string) => role === 'CITY_ADMIN' || role === 'SUPER_ADMIN';
export const mayReadHistory = (role: string) => maySetUp(role) || role === 'COMMISSIONER';
/** The sections of Settings, for the people who may change them. */
export const settingsPages = (role: string): NavigationItem[] => (maySetUp(role) ? SETTINGS : []);
/** Found by search, not in the menu. */
export const morePages = (role: string): NavigationItem[] => [{ key: 'roles', href: '/admin/people/roles', icon: FiShield }, ...settingsPages(role)];

export const switchedOn = (items: NavigationItem[], features: Record<Feature, boolean> | undefined) => items.filter((item) => !item.feature || features?.[item.feature]);

export const shellKind = (role: string): ShellKind => (role === 'CITIZEN' ? 'citizen' : role === 'FIELD_WORKER' ? 'worker' : 'official');
const GUEST: NavigationGroup[] = [{ items: NAVIGATION.citizen[0].items.map((item) => (item.key === 'myReports' ? { key: 'track', href: '/track', icon: FiSearch } : item)) }];
export const navigationFor = (role: string, guest = false): NavigationGroup[] => (guest ? GUEST : shellKind(role) !== 'official' || role === 'SUPER_ADMIN' ? NAVIGATION[shellKind(role)]
  : NAVIGATION.official.map((group) => ({ ...group, items: group.items.filter((item) => item.key !== 'cities' && (item.key !== 'settings' || maySetUp(role)) && ((item.key !== 'audit' && item.key !== 'connections') || mayReadHistory(role))) })));

/** The most specific menu item that contains this page. */
export function activeHref(pathname: string, groups: NavigationGroup[]): string | undefined {
  const path = pathname.startsWith('/admin/duplicates') ? '/admin/reviews' : /^\/report\/(?!sent$)/.test(pathname) ? '/my-reports' : pathname;
  return groups.flatMap((group) => group.items).map((item) => item.href)
    .filter((href) => path === href || (href !== '/' && href !== '/admin' && path.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
}
