'use client';

import { Fragment, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiCheck } from 'react-icons/fi';
import { Card, ErrorState, Icon, PageHeader, SaveBar, Select, SkeletonList, Switch, showToast } from '@/components/ui';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { apiFetch } from '@/lib/api/client';
import { useLoaded } from '@/lib/incidents';
import { STAFF_ROLES } from '@/lib/people';
import type { StaffRole } from '@/lib/people';
import { useAdminUser } from '../../admin-user';

type Group = 'problems' | 'city' | 'figures' | 'people';
type Data = { rights: Array<{ key: string; group: Group; can: string[] }>; held: Record<string, string[]> };
const GROUPS: Group[] = ['problems', 'city', 'figures', 'people'];
/** How far each role reaches. Rights never change this (services/policies.ts). */
const REACH: Record<StaffRole, 'jobs' | 'ward' | 'department' | 'zone' | 'city'> = { FIELD_WORKER: 'jobs', WARD_OFFICER: 'ward', DEPARTMENT_HEAD: 'department', ZONAL_OFFICER: 'zone', COMMISSIONER: 'city', CITY_ADMIN: 'city' };
/** Two rows that belong to the role itself and cannot be switched. */
const FIXED = { see: STAFF_ROLES as readonly StaffRole[], repair: ['FIELD_WORKER'] as readonly StaffRole[] };
const NEEDS_PEOPLE = ['people.invite', 'people.status'];
/** The super admin holds every right and is not switched. */
const COLUMNS = [...STAFF_ROLES, 'SUPER_ADMIN'] as const;
type Column = (typeof COLUMNS)[number];
type Name = Parameters<ReturnType<typeof useTranslations<'rights'>>>[0];
const nameKey = (key: string) => `right.${key.replace('.', '_')}` as Name;
type Changes = Partial<Record<StaffRole, Record<string, boolean>>>;

export default function RolesPage() {
  const t = useTranslations('rights');
  const people = useTranslations('people');
  const roles = useTranslations('role');
  const editing = useAdminUser().role === 'SUPER_ADMIN';
  const { data, state, reload, refresh } = useLoaded<Data>('/users/role-rights');
  const [chosen, setChosen] = useState<Column>('WARD_OFFICER');
  const [changes, setChanges] = useState<Changes>({});
  const [asking, setAsking] = useState(false);
  const dirty = Object.values(changes).some((item) => Object.keys(item ?? {}).length > 0);
  const crumbs = [{ label: people('title'), href: '/admin/people' }, { label: people('rolesTitle') }];
  if (!data) return <div className="cq-content"><PageHeader crumbs={crumbs} title={people('rolesTitle')} /><Card>{state === 'loading' ? <SkeletonList rows={8} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;

  const has = (role: StaffRole, key: string) => changes[role]?.[key] ?? data.held[role]?.includes(key) ?? false;
  const toggle = (role: StaffRole, key: string, on: boolean) => setChanges((old) => {
    const next = { ...old[role] };
    if (on === data.held[role].includes(key)) delete next[key]; else next[key] = on;
    return { ...old, [role]: next };
  });
  const yes = (role: Column) => <span className="cq-row cq-small" data-nowrap style={{ gap: 6 }}><Icon as={FiCheck} small />{t(`reach.${role === 'SUPER_ADMIN' ? 'all' : REACH[role]}`)}</span>;
  const no = <span className="cq-small cq-muted">{t('reach.no')}</span>;
  const cell = (role: Column, right: Data['rights'][number]) => {
    if (role === 'SUPER_ADMIN') return yes(role);
    if (!right.can.includes(role)) return no;
    if (!editing) return has(role, right.key) ? yes(role) : no;
    const blocked = NEEDS_PEOPLE.includes(right.key) && !has(role, 'people.read');
    const on = !blocked && has(role, right.key);
    return <span className="cq-cell"><Switch aria-label={`${t(nameKey(right.key))}, ${roles(role)}`} label="" checked={on} disabled={blocked} onChange={(event) => toggle(role, right.key, event.target.checked)} /><span className="cq-small cq-muted">{blocked ? t('needsSee') : on ? t(`reach.${REACH[role]}`) : t('reach.no')}</span></span>;
  };
  const rows = (group: Group) => [
    ...(group === 'problems' ? (['see', 'repair'] as const).map((key) => ({ key: key as string, name: t(`right.${key}`), at: (role: Column) => (role === 'SUPER_ADMIN' ? (key === 'see' ? yes(role) : no) : FIXED[key].includes(role) ? yes(role) : no) })) : []),
    ...data.rights.filter((right) => right.group === group).map((right) => ({ key: right.key, name: t(nameKey(right.key)), at: (role: Column) => cell(role, right) })),
  ];
  const save = async (reason: string) => {
    for (const role of STAFF_ROLES) if (Object.keys(changes[role] ?? {}).length) await apiFetch(`/users/role-rights/${role}`, { method: 'PUT', body: JSON.stringify({ changes: changes[role], reason }) });
    setChanges({}); setAsking(false); showToast(t('saved')); void refresh();
  };
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs} title={people('rolesTitle')} note={editing ? t('note') : t('readNote')} />
      <div className="cq-only-wide"><div className="cq-ui cq-tablewrap"><table className="cq-table cq-matrix" aria-label={people('rolesTitle')}>
        <thead><tr><th scope="col">{t('action')}</th>{COLUMNS.map((role) => <th key={role} scope="col">{roles(role)}</th>)}</tr></thead>
        <tbody>{GROUPS.map((group) => <Fragment key={group}><tr><th scope="colgroup" colSpan={COLUMNS.length + 1}>{t(`group.${group}`)}</th></tr>{rows(group).map((row) => <tr key={row.key}><th scope="row" className="cq-strong">{row.name}</th>{COLUMNS.map((role) => <td key={role}>{row.at(role)}</td>)}</tr>)}</Fragment>)}</tbody>
      </table></div></div>
      <div className="cq-only-narrow cq-stack">
        <Select aria-label={people('role')} value={chosen} onChange={(event) => setChosen(event.target.value as Column)} options={COLUMNS.map((role) => ({ value: role, label: roles(role) }))} />
        {GROUPS.map((group) => <Card key={group} title={t(`group.${group}`)}><ul className="cq-stack" data-gap="3">{rows(group).map((row) => <li key={row.key} className="cq-row" data-between data-nowrap><span>{row.name}</span>{row.at(chosen)}</li>)}</ul></Card>)}
      </div>
      <p className="cq-small cq-muted">{t('footnote')}</p>
      <SaveBar dirty={dirty} saving={false} onSave={() => setAsking(true)} onDiscard={() => setChanges({})} />
      {asking && <ReasonDialog title={t('saveTitle')} description={t('saveText')} label={t('why')} hint={t('whyHint')} confirm={t('saveTitle').replace(/[?？]$/, '')} onClose={() => setAsking(false)} onConfirm={save} />}
    </div>
  );
}
