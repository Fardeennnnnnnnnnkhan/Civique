'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiUserPlus, FiUsers } from 'react-icons/fi';
import { Alert, Button, ButtonLink, DataTable, EmptyState, PageHeader, StatCard, TABLE_START, } from '@/components/ui';
import type { Column } from '@/components/ui';
import type { Issued } from '@/components/civique/people-forms';
import { AccessBadge, AddPersonSheet, PasswordDialog } from '@/components/civique/people-forms';
import { useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';
import { ACCESS, STAFF_ROLES, nameOf, placeOf } from '@/lib/people';
import type { Person } from '@/lib/people';
import { useAdminUser } from '../admin-user';

type Row = Person & { openWork: number };
type List = { people: Row[]; counts: { active: number; workers: number; officers: number }; pagination: { total: number }; mayInvite: boolean };

export default function PeoplePage() {
  const t = useTranslations('people');
  const roles = useTranslations('role');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const router = useRouter();
  const user = useAdminUser();
  const [query, setQuery] = useState({ ...TABLE_START, limit: 25 });
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<{ name: string; password: Issued } | null>(null);
  const { data, state, busy, stale, reload, refresh } = useLoaded<List>(`/users/directory?${new URLSearchParams({ search: query.search, role: query.filters.role ?? '', access: query.filters.access ?? '', page: String(query.page), limit: String(query.limit) })}`);
  const seen = (row: Row) => (row.lastSeenAt ? shortDateTime(row.lastSeenAt, locale) : t('never'));
  const columns = useMemo<Column<Row>[]>(() => [
    { key: 'name', header: t('name'), render: (row) => <><Link href={`/admin/people/${row.id}`} className="cq-link" onClick={(event) => event.stopPropagation()}>{nameOf(row)}</Link><span className="cq-small cq-muted block">{row.email}</span></> },
    { key: 'role', header: t('role'), render: (row) => roles(row.role) },
    { key: 'area', header: t('worksIn'), render: (row) => <>{placeOf(row) ?? t('everywhere')}<span className="cq-small cq-muted block">{row.department ?? t('allDepartments')}</span></> },
    { key: 'work', header: t('openWorkTitle'), numeric: true, hideMedium: true, render: (row) => row.openWork },
    { key: 'access', header: t('accessTitle'), render: (row) => <AccessBadge access={row.access} /> },
    { key: 'seen', header: t('lastSeen'), hideMedium: true, render: (row) => (row.lastSeenAt ? shortDateTime(row.lastSeenAt, locale) : t('never')) },
  ], [t, roles, locale]);
  const add = data?.mayInvite && <Button type="button" icon={FiUserPlus} onClick={() => setAdding(true)}>{t('add')}</Button>;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={<><ButtonLink href="/admin/people/roles" variant="secondary">{t('rolesTitle')}</ButtonLink>{add}</>} />
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {data && <div className="cq-stats" data-three><StatCard label={t('countActive')} value={data.counts.active} /><StatCard label={t('countWorkers')} value={data.counts.workers} /><StatCard label={t('countOfficers')} value={data.counts.officers} /></div>}
      <DataTable<Row> label={t('title')} rows={data?.people ?? []} columns={columns} state={state} onRetry={reload} search={nameOf} rowLabel={nameOf} onRowClick={(row) => router.push(`/admin/people/${row.id}`)}
        remote={{ query, onChange: setQuery, total: data?.pagination.total ?? 0, busy }}
        filters={[{ key: 'role', label: t('allRoles'), options: STAFF_ROLES.map((role) => ({ value: role, label: roles(role) })) }, { key: 'access', label: t('anyAccess'), options: ACCESS.map((access) => ({ value: access, label: t(`access.${access}`) })) }]}
        empty={<EmptyState icon={FiUsers} title={t('emptyTitle')} action={add}>{t('emptyText')}</EmptyState>}
        mobile={(row) => <Link href={`/admin/people/${row.id}`} className="cq-personcard"><span className="cq-cardtitle">{nameOf(row)}</span><span className="cq-small cq-muted">{[roles(row.role), placeOf(row), row.department].filter(Boolean).join(', ')}</span><span className="cq-row"><AccessBadge access={row.access} />{row.openWork > 0 && <span className="cq-small">{t('openWork', { count: row.openWork })}</span>}</span><span className="cq-small cq-muted">{t('lastSeen')}: {seen(row)}</span></Link>} />
      {adding && <AddPersonSheet mine={user.role} cityId={user.cityId ?? null} onClose={() => setAdding(false)} onDone={(name, password) => { setAdding(false); setIssued({ name, password }); void refresh(); }} />}
      {issued && <PasswordDialog name={issued.name} issued={issued.password} onClose={() => setIssued(null)} />}
    </div>
  );
}
