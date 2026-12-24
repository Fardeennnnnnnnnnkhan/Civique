'use client';

import { Fragment, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiCheck } from 'react-icons/fi';
import { Card, Icon, PageHeader, Select } from '@/components/ui';
import { STAFF_ROLES } from '@/lib/people';

/** How far each right reaches, in the order of STAFF_ROLES. The server enforces the same rules (services/policies.ts and rbac.ts). */
const RIGHTS = {
  problems: { see: ['jobs', 'ward', 'department', 'zone', 'city', 'city'], confirm: ['no', 'ward', 'department', 'zone', 'city', 'city'], assign: ['no', 'ward', 'department', 'zone', 'city', 'city'], priority: ['no', 'ward', 'department', 'zone', 'city', 'city'], pause: ['no', 'no', 'department', 'zone', 'city', 'city'], repair: ['jobs', 'no', 'no', 'no', 'no', 'no'], check: ['no', 'ward', 'department', 'zone', 'city', 'city'] },
  figures: { analytics: ['no', 'ward', 'department', 'zone', 'city', 'city'], audit: ['no', 'no', 'no', 'no', 'city', 'city'] },
  people: { people: ['no', 'ward', 'department', 'zone', 'city', 'city'], invite: ['no', 'no', 'no', 'no', 'city', 'city'], settings: ['no', 'no', 'no', 'no', 'no', 'city'] },
} as const;
type Reach = 'no' | 'jobs' | 'ward' | 'department' | 'zone' | 'city';
type Right = keyof (typeof RIGHTS)['problems'] | keyof (typeof RIGHTS)['figures'] | keyof (typeof RIGHTS)['people'];
const GROUPS = Object.entries(RIGHTS).map(([group, rights]) => ({ group: group as keyof typeof RIGHTS, rights: Object.entries(rights) as Array<[Right, readonly Reach[]]> }));

export default function RolesPage() {
  const t = useTranslations('rights');
  const people = useTranslations('people');
  const roles = useTranslations('role');
  const [chosen, setChosen] = useState('1');
  const cell = (reach: Reach) => (reach === 'no' ? <span className="cq-small cq-muted">{t('reach.no')}</span> : <span className="cq-row cq-small" data-nowrap style={{ gap: 6 }}><Icon as={FiCheck} small />{t(`reach.${reach}`)}</span>);
  return (
    <div className="cq-content">
      <PageHeader crumbs={[{ label: people('title'), href: '/admin/people' }, { label: people('rolesTitle') }]} title={people('rolesTitle')} note={t('note')} />
      <div className="cq-only-wide"><div className="cq-ui cq-tablewrap"><table className="cq-table cq-matrix" aria-label={people('rolesTitle')}>
        <thead><tr><th scope="col">{t('action')}</th>{STAFF_ROLES.map((role) => <th key={role} scope="col">{roles(role)}</th>)}</tr></thead>
        <tbody>{GROUPS.map(({ group, rights }) => <Fragment key={group}><tr><th scope="colgroup" colSpan={STAFF_ROLES.length + 1}>{t(`group.${group}`)}</th></tr>{rights.map(([right, reach]) => <tr key={right}><th scope="row" className="cq-strong">{t(`right.${right}`)}</th>{reach.map((value, index) => <td key={STAFF_ROLES[index]}>{cell(value)}</td>)}</tr>)}</Fragment>)}</tbody>
      </table></div></div>
      <div className="cq-only-narrow cq-stack">
        <Select aria-label={people('role')} value={chosen} onChange={(event) => setChosen(event.target.value)} options={STAFF_ROLES.map((role, index) => ({ value: String(index), label: roles(role) }))} />
        {GROUPS.map(({ group, rights }) => <Card key={group} title={t(`group.${group}`)}><ul className="cq-stack" data-gap="3">{rights.map(([right, reach]) => <li key={right} className="cq-row" data-between data-nowrap><span>{t(`right.${right}`)}</span>{cell(reach[Number(chosen)])}</li>)}</ul></Card>)}
      </div>
      <p className="cq-small cq-muted">{t('fixed')}</p>
    </div>
  );
}
