'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiCornerUpRight, FiPlus, FiTrash2 } from 'react-icons/fi';
import { Button, Card, Combobox, EmptyState, FormField, IconButton, SaveBar, Select, showToast } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { send, useDraft, useSettings } from '@/lib/city-settings';
import { useCategoryLabel } from '@/lib/incidents';

export function RoutingPart() {
  const t = useTranslations('settings.routingPart');
  const label = useCategoryLabel();
  const { settings: { routing, departments, types, areas }, refresh } = useSettings();
  const { draft, set, bar } = useDraft('routing', routing.usual, (next) => send('/routing', 'PUT', { mark: routing.mark, usual: Object.fromEntries(Object.entries(next).filter(([, id]) => id)) }), t('saved'));
  const [adding, setAdding] = useState(false), [removing, setRemoving] = useState('');
  const kinds = types.types.map(({ key }) => ({ value: key, label: label(key) })), wards = areas.wards.map((ward) => ({ value: ward.id, label: ward.name, hint: ward.zone })), places = departments.map((item) => ({ value: item.id, label: item.name }));
  const [type, setType] = useState(kinds[0]?.value ?? ''), [ward, setWard] = useState('');
  const special = routing.exceptions.find((item) => item.type === type && item.wardId === ward);
  const nameOf = (id?: string | null) => departments.find((item) => item.id === id)?.name;
  const target = nameOf(special?.departmentId ?? draft[type]);
  const remove = async (id: string) => { setRemoving(id); try { await send(`/routing/exceptions/${id}`, 'DELETE'); showToast(t('removed')); } catch (error) { showToast((error as Error).message, 'danger'); } finally { await refresh(); setRemoving(''); } };
  return <>
    <Card title={t('title')} description={t('text')}><div className="cq-routes">{kinds.map(({ value, label: name }) => <label key={value}><span className="cq-strong">{name}</span><Select value={draft[value] ?? ''} onChange={(event) => set({ ...draft, [value]: event.target.value || null })} options={[...(routing.usual[value] ? [] : [{ value: '', label: t('nobody') }]), ...places]} /></label>)}</div></Card>
    <Card title={t('special')} action={<Button type="button" size="sm" variant="secondary" icon={FiPlus} onClick={() => setAdding(true)}>{t('add')}</Button>} flush>
      {routing.exceptions.length ? <ul className="cq-list">{routing.exceptions.map((item) => { const title = t('typeInWard', { type: label(item.type), ward: item.ward }); return <li key={item.id} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{title}</span><span className="cq-small cq-muted">{t('goesTo', { department: nameOf(item.departmentId) ?? '' })}</span></span><IconButton type="button" icon={FiTrash2} label={t('remove', { name: title })} disabled={removing === item.id} onClick={() => void remove(item.id)} /></li>; })}</ul>
        : <EmptyState icon={FiCornerUpRight} title={t('noneTitle')}>{t('noneText')}</EmptyState>}
    </Card>
    <Card title={t('try')}><div className="cq-stack">
      <div className="cq-pair"><FormField label={t('type')}><Select value={type} onChange={(event) => setType(event.target.value)} options={kinds} /></FormField><FormField label={t('ward')}><Combobox options={wards} value={ward} onChange={setWard} placeholder={t('searchWard')} /></FormField></div>
      <p role="status">{target ? t.rich(special ? 'answerSpecial' : bar.dirty ? 'answerDraft' : 'answerUsual', { department: target, strong: (text) => <strong>{text}</strong> }) : t('answerNobody')}</p>
    </div></Card>
    <SaveBar {...bar} />
    {adding && <ExceptionSheet kinds={kinds} wards={wards} places={places} onClose={() => setAdding(false)} onDone={() => { setAdding(false); showToast(t('added')); void refresh(); }} />}
  </>;
}

type Choice = { value: string; label: string };
function ExceptionSheet({ kinds, wards, places, onClose, onDone }: { kinds: Choice[]; wards: Choice[]; places: Choice[]; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('settings.routingPart');
  const [type, setType] = useState(kinds[0]?.value ?? ''), [wardId, setWard] = useState(''), [departmentId, setDepartment] = useState('');
  return <DecisionSheet title={t('addTitle')} subject={t('addText')} confirm={t('addTitle')} valid={Boolean(type && wardId && departmentId)} onClose={onClose} onSave={async () => { await send('/routing/exceptions', 'POST', { type, wardId, departmentId }); onDone(); }}>
    {(tried) => <>
      <FormField label={t('type')}><Select value={type} onChange={(event) => setType(event.target.value)} options={kinds} /></FormField>
      <FormField label={t('ward')} error={tried && !wardId ? t('needWard') : ''}><Combobox options={wards} value={wardId} onChange={setWard} placeholder={t('searchWard')} /></FormField>
      <FormField label={t('goesToLabel')} error={tried && !departmentId ? t('needDepartment') : ''}><Select value={departmentId} onChange={(event) => setDepartment(event.target.value)} options={[{ value: '', label: t('choose') }, ...places]} /></FormField>
    </>}
  </DecisionSheet>;
}
