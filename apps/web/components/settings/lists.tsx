'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiAlertTriangle, FiBriefcase, FiEdit2, FiPlus } from 'react-icons/fi';
import { Alert, Badge, Button, Card, EmptyState, FormField, IconButton, Input, SaveBar, Switch, showToast } from '@/components/ui';
import { ChannelTable } from '@/components/civique/channel-table';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { send, useDraft, useSettings } from '@/lib/city-settings';
import type { Alerts, Department } from '@/lib/city-settings';
import { useCategoryLabel } from '@/lib/incidents';

export function DepartmentsPart() {
  const t = useTranslations('settings.departmentsPart');
  const { settings: { departments }, refresh } = useSettings();
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  return <>
    <Card title={t('title')} action={<Button type="button" size="sm" variant="secondary" icon={FiPlus} onClick={() => setEditing('new')}>{t('add')}</Button>} flush>
      {departments.length ? <ul className="cq-list">{departments.map((item) => <li key={item.id} className="cq-listrow cq-wraprow"><span className="cq-grow"><span className="cq-cardtitle block">{item.name}</span><span className="cq-small cq-muted">{t('crew', { count: item.crew })}</span></span>
        {item.heads.length ? <span className="cq-small">{item.heads.join(', ')}</span> : <Badge tone="warning" icon={FiAlertTriangle}>{t('noHead')}</Badge>}<IconButton type="button" icon={FiEdit2} label={t('renameOne', { name: item.name })} onClick={() => setEditing(item)} /></li>)}</ul>
        : <EmptyState icon={FiBriefcase} title={t('emptyTitle')}>{t('emptyText')}</EmptyState>}
    </Card>
    <p className="cq-small cq-muted">{t('noHeadText')}</p>
    {editing && <NameSheet department={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={() => { showToast(t(editing === 'new' ? 'added' : 'renamed')); setEditing(null); void refresh(); }} />}
  </>;
}
function NameSheet({ department, onClose, onDone }: { department: Department | null; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('settings.departmentsPart');
  const [name, setName] = useState(department?.name ?? '');
  const good = name.trim().length >= 2;
  return <DecisionSheet title={t(department ? 'renameTitle' : 'addTitle')} subject={department?.name ?? ''} confirm={t(department ? 'rename' : 'addTitle')} disabled={department?.name === name.trim()} valid={good} onClose={onClose}
    onSave={async () => { await send(department ? `/departments/${department.id}` : '/departments', department ? 'PATCH' : 'POST', { name: name.trim() }); onDone(); }}>
    {(tried) => <><FormField label={t('name')} error={tried && !good ? t('needName') : ''}><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></FormField>{!department && <p className="cq-small cq-muted">{t('afterAdd')}</p>}</>}
  </DecisionSheet>;
}

type Types = Record<string, { active: boolean; aiSuggests: boolean }>;
export function TypesPart() {
  const t = useTranslations('settings.typesPart');
  const label = useCategoryLabel();
  const { settings: { types: { types, mark } } } = useSettings();
  const saved: Types = Object.fromEntries(types.map(({ key, active, aiSuggests }) => [key, { active, aiSuggests }]));
  const { draft, set, bar } = useDraft('types', saved, (next) => send('/types', 'PUT', { mark, types: next }), t('saved'));
  const flip = (key: string, change: Partial<Types[string]>) => set({ ...draft, [key]: { ...draft[key], ...change } });
  return <>
    <Card title={t('title')} description={t('text')} flush><ul className="cq-list">{types.map(({ key }) => { const name = label(key), row = draft[key], locked = key === 'OTHER'; return <li key={key} className="cq-listrow cq-wraprow"><span className="cq-grow"><span className="cq-cardtitle block">{name}</span>{locked && <span className="cq-small cq-muted">{t('locked')}</span>}</span>
      <span className="cq-switches">{!locked && <Switch label={t('ai')} aria-label={t('aiFor', { name })} checked={row.active && row.aiSuggests} disabled={!row.active} onChange={(event) => flip(key, { aiSuggests: event.target.checked })} />}<Switch label={t('citizens')} aria-label={t('citizensFor', { name })} checked={row.active} disabled={locked} onChange={(event) => flip(key, { active: event.target.checked })} /></span></li>; })}</ul></Card>
    <p className="cq-small cq-muted">{t('offText')}</p>
    <SaveBar {...bar} />
  </>;
}

const STAFF = ['newReport', 'repair', 'job', 'hold', 'deadline'] as const, CITIZENS = ['received', 'started', 'fixed'] as const;
export function AlertsPart() {
  const t = useTranslations('settings.alertsPart');
  const { settings: { alerts: { mark, ...saved }, emailReady } } = useSettings();
  const { draft, set, bar } = useDraft<Alerts>('alerts', saved, (next) => send('/alerts', 'PUT', { mark, ...next }), t('saved'));
  const change = (audience: 'staff' | 'citizens') => (id: string, way: 'app' | 'email', on: boolean) => set({ ...draft, [audience]: { ...draft[audience], [id]: { ...draft[audience][id as never] as object, [way]: on } } });
  return <>
    {!emailReady && <Alert tone="warning" title={t('noEmail')}>{t('noEmailText')}</Alert>}
    <Card title={t('staff')} description={t('staffText')}><ChannelTable label={t('staff')} emailOff={!emailReady} onChange={change('staff')} rows={STAFF.map((id) => ({ id, title: t(`row.${id}`), hint: t(`hint.${id}`), ...draft.staff[id], appLocked: id === 'deadline' }))} /></Card>
    <Card title={t('citizens')}><ChannelTable label={t('citizens')} emailOff={!emailReady} onChange={change('citizens')} rows={CITIZENS.map((id) => ({ id, title: t(`row.${id}`), hint: t(`hint.${id}`), ...draft.citizens[id], appLocked: id !== 'started', emailLocked: id === 'fixed' }))} /></Card>
    <p className="cq-small cq-muted">{t('always')}</p>
    <SaveBar {...bar} />
  </>;
}
