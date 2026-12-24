'use client';

import { Fragment, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiChevronRight, FiChevronsLeft, FiChevronsRight } from 'react-icons/fi';
import { Icon } from './icon';

export const Wordmark = () => <span className="cq-ui cq-wordmark">Civique</span>;

export type NavEntry = { label: string; href: string; icon: IconType; active: boolean; count?: number };
export function NavLink({ item, collapsed, plain, onNavigate }: { item: NavEntry; collapsed?: boolean; plain?: boolean; onNavigate?: () => void }) {
  return <Link href={item.href} className="cq-nav" aria-current={item.active ? 'page' : undefined} title={collapsed ? item.label : undefined} aria-label={collapsed ? item.label : undefined} onClick={onNavigate}>{!plain && <Icon as={item.icon} />}<span className="cq-navlabel">{item.label}</span>{item.count ? <span className="cq-count">{item.count}</span> : null}</Link>;
}

/** Officials only. `inSheet` is the phone version, drawn inside a Sheet. */
export function Sidebar({ groups, collapsed, onToggle, inSheet, onNavigate }: { groups: Array<{ label?: string; items: NavEntry[] }>; collapsed?: boolean; onToggle?: () => void; inSheet?: boolean; onNavigate?: () => void }) {
  const t = useTranslations('shell');
  return (
    <nav className="cq-ui cq-sidebar" aria-label={t('mainNavigation')} data-collapsed={collapsed || undefined} data-plain={inSheet || undefined}>
      {!inSheet && <Link href="/admin" className="cq-brand" aria-label="Civique">{collapsed ? <span className="cq-wordmark">C</span> : <Wordmark />}</Link>}
      {groups.map((group, index) => <div key={index} role="group" aria-label={group.label}>{group.label && <div className="cq-group">{group.label}</div>}{group.items.map((item) => <NavLink key={item.href} {...{ item, collapsed, onNavigate }} />)}</div>)}
      {onToggle && <div className="mt-auto pt-3"><button type="button" className="cq-nav" aria-label={t(collapsed ? 'expand' : 'collapse')} onClick={onToggle}><Icon as={collapsed ? FiChevronsRight : FiChevronsLeft} /><span className="cq-navlabel">{t('collapse')}</span></button></div>}
    </nav>
  );
}

export function Breadcrumb({ items }: { items: Array<{ label: string; href?: string; onSelect?: () => void }> }) {
  const t = useTranslations('shell');
  return <nav aria-label={t('breadcrumb')} className="cq-ui"><ol className="cq-crumbs">{items.map((item, index) => <Fragment key={item.label}>{index > 0 && <li aria-hidden="true"><Icon as={FiChevronRight} small /></li>}<li>{item.href ? <Link href={item.href}>{item.label}</Link> : item.onSelect ? <button type="button" onClick={item.onSelect}>{item.label}</button> : <span aria-current="page" className="cq-strong text-foreground">{item.label}</span>}</li></Fragment>)}</ol></nav>;
}

/** Parts of one record, or saved views of one list. */
export function Tabs({ label, items, value, onChange }: { label: string; items: Array<{ id: string; label: string; count?: number }>; value: string; onChange: (id: string) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  /* On a phone the row scrolls. The chosen tab is always in sight. */
  useEffect(() => {
    const row = bar.current, tab = row?.querySelector<HTMLElement>('[aria-selected=true]');
    if (row && tab) row.scrollLeft = Math.max(0, tab.offsetLeft - row.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2);
  }, [value]);
  return (
    <div ref={bar} className="cq-ui cq-tabs" role="tablist" aria-label={label} onKeyDown={(event) => {
      const at = items.findIndex((item) => item.id === value);
      const next = ({ ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 } as Record<string, number>)[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const index = (next + items.length) % items.length;
      onChange(items[index].id);
      (event.currentTarget.children[index] as HTMLElement).focus();
    }}>{items.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === value} tabIndex={item.id === value ? 0 : -1} onClick={() => onChange(item.id)}>{item.label}{item.count !== undefined && <span className="cq-small">{item.count}</span>}</button>)}</div>
  );
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const t = useTranslations('shell');
  return <div className="cq-ui"><ol className="cq-steps" aria-label={t('progress')}>{steps.map((step, index) => <li key={step} data-state={index < current ? 'done' : undefined} aria-current={index === current ? 'step' : undefined}>{step}</li>)}</ol><span className="cq-sr" role="status">{t('step', { current: current + 1, total: steps.length, name: steps[current] })}</span></div>;
}

/** Field workers only. Three or four places, icon and word. */
export function BottomBar({ items }: { items: NavEntry[] }) {
  const t = useTranslations('shell');
  return <nav className="cq-ui cq-bottombar" aria-label={t('mainNavigation')}>{items.map((item) => <Link key={item.href} href={item.href} aria-current={item.active ? 'page' : undefined}><span><Icon as={item.icon} /></span><span>{item.label}</span></Link>)}</nav>;
}

/** Title, one line of context and the page's main action. */
export function PageHeader({ title, note, crumbs, actions }: { title: ReactNode; note?: ReactNode; crumbs?: Parameters<typeof Breadcrumb>[0]['items']; actions?: ReactNode }) {
  return <div className="cq-ui cq-stack" data-gap="2">{crumbs && <Breadcrumb items={crumbs} />}<div className="cq-pagehead"><div><h1 className="cq-title">{title}</h1>{note && <p className="cq-muted mt-1">{note}</p>}</div>{actions && <div className="cq-row cq-pageactions">{actions}</div>}</div></div>;
}
