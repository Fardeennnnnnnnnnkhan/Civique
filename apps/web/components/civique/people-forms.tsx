'use client';

import { useSite } from '@/lib/site';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiCheckCircle, FiClock, FiCopy, FiSend, FiSlash } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Badge, Button, Combobox, Dialog, ErrorState, FormField, Input, RadioGroup, Select, SkeletonList, showToast } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { personName, useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';
import { nameOf, rolesBelow, usePlaces } from '@/lib/people';
import type { Access, Person, StaffRole } from '@/lib/people';
import { DecisionSheet, Reason } from './incident-sheets';
import { isReason } from './reason-dialog';

const LOOK: Record<Access, [Tone, IconType]> = { active: ['success', FiCheckCircle], invited: ['info', FiSend], expired: ['warning', FiClock], off: ['neutral', FiSlash] };
export function AccessBadge({ access }: { access: Access }) {
  const t = useTranslations('people');
  return <Badge tone={LOOK[access][0]} icon={LOOK[access][1]}>{t(`access.${access}`)}</Badge>;
}

type Place = { role: string; departmentId: string; wardId: string; zoneId: string };
const needs = (role: string) => ({ department: role === 'FIELD_WORKER' || role === 'DEPARTMENT_HEAD', ward: role === 'WARD_OFFICER', zone: role === 'ZONAL_OFFICER' });
const isComplete = (place: Place) => { const need = needs(place.role); return Boolean(place.role) && (!need.department || Boolean(place.departmentId)) && (!need.ward || Boolean(place.wardId)) && (!need.zone || Boolean(place.zoneId)); };
const toBody = ({ role, departmentId, wardId, zoneId }: Place) => { const need = needs(role); return { role, departmentId: need.department ? departmentId : null, wardId: need.ward || role === 'FIELD_WORKER' ? wardId || null : null, zoneId: need.zone ? zoneId : null }; };

function PlaceFields({ value, set, places, mine, tried }: { value: Place; set: (change: Partial<Place>) => void; places: NonNullable<ReturnType<typeof usePlaces>['places']>; mine: string; tried: boolean }) {
  const t = useTranslations('people');
  const roles = useTranslations('role');
  const need = needs(value.role);
  return <>
    <div className="cq-stack" data-gap="2"><RadioGroup label={t('role')} value={value.role} onChange={(role) => set({ role })} options={rolesBelow(mine).map((role) => ({ value: role, label: roles(role), hint: t(`does.${role}`) }))} />{tried && !value.role && <p className="cq-error" role="alert">{t('needRole')}</p>}</div>
    {need.department && <FormField label={t('department')} error={tried && !value.departmentId ? t('needDepartment') : ''}><Select value={value.departmentId} onChange={(event) => set({ departmentId: event.target.value })} options={[{ value: '', label: t('chooseDepartment') }, ...places.departments]} /></FormField>}
    {need.zone && <FormField label={t('zone')} error={tried && !value.zoneId ? t('needZone') : ''}><Combobox options={places.zones} value={value.zoneId} onChange={(zoneId) => set({ zoneId })} placeholder={t('searchZone')} /></FormField>}
    {(need.ward || value.role === 'FIELD_WORKER') && <FormField label={t('ward')} optional={!need.ward} hint={need.ward ? undefined : t('wardHint')} error={need.ward && tried && !value.wardId ? t('needWard') : ''}><Combobox options={need.ward ? places.wards : [{ value: '', label: t('anyWard') }, ...places.wards]} value={value.wardId} onChange={(wardId) => set({ wardId })} placeholder={t('searchWard')} /></FormField>}
  </>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export type Issued = { userId: string; email: string; temporaryPassword: string; expiresAt: string };

/** The only time the temporary password can be read. If it is lost, a new one is made on the person's page. */
export function PasswordDialog({ name, issued, onClose }: { name: string; issued: Issued; onClose: () => void }) {
  const t = useTranslations('people');
  const locale = useLocale();
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => showToast(t('copied')), () => showToast(t('copyFailed'), 'danger'));
  return (
    <Dialog open title={t('passwordTitle', { name })} description={t('passwordText')} onClose={onClose}
      actions={<><Button type="button" variant="secondary" icon={FiCopy} onClick={() => copy(`${t('email')}: ${issued.email}\n${t('temporaryPassword')}: ${issued.temporaryPassword}`)}>{t('copyBoth')}</Button><Button type="button" onClick={onClose}>{t('passwordDone')}</Button></>}>
      <dl className="cq-dl" data-one>
        <div><dt>{t('email')}</dt><dd>{issued.email}</dd></div>
        <div><dt>{t('temporaryPassword')}</dt><dd><code className="cq-mono cq-secret">{issued.temporaryPassword}</code></dd></div>
      </dl>
      <p className="cq-small cq-muted">{t('passwordEnds', { time: shortDateTime(issued.expiresAt, locale) })}</p>
    </Dialog>
  );
}

export function AddPersonSheet({ mine, cityId, onClose, onDone }: { mine: string; cityId: string | null; onClose: () => void; onDone: (name: string, issued: Issued) => void }) {
  const t = useTranslations('people');
  const site = useSite();
  const { places, state, reload } = usePlaces(cityId ?? site?.cityId ?? null);
  const [name, setName] = useState(''), [email, setEmail] = useState('');
  const [place, setPlace] = useState<Place>({ role: '', departmentId: '', wardId: '', zoneId: '' });
  const goodEmail = EMAIL.test(email.trim());
  return (
    <DecisionSheet title={t('addTitle')} subject={t('addText')} confirm={t('create')} disabled={!places} valid={Boolean(name.trim()) && goodEmail && isComplete(place)} onClose={onClose}
      onSave={async () => { onDone(name.trim(), await apiFetch<Issued>('/users', { method: 'POST', body: JSON.stringify({ ...toBody(place), name: name.trim(), email: email.trim(), cityId: places!.cityId }) })); }}>
      {(tried) => state === 'loading' ? <SkeletonList rows={5} /> : !places ? <ErrorState onRetry={reload} /> : <>
        <FormField label={t('name')} error={tried && !name.trim() ? t('needName') : ''}><Input value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} /></FormField>
        <FormField label={t('email')} error={tried && !goodEmail ? t('needEmail') : ''}><Input type="email" value={email} maxLength={254} autoComplete="off" onChange={(event) => setEmail(event.target.value)} /></FormField>
        <PlaceFields value={place} set={(change) => setPlace((old) => ({ ...old, ...change }))} places={places} mine={mine} tried={tried} />
      </>}
    </DecisionSheet>
  );
}

/** Open jobs never stay with someone who cannot do them any more. */
function TakeOver({ person, jobs, value, onChange, tried }: { person: Person; jobs: number; value: string; onChange: (id: string) => void; tried: boolean }) {
  const t = useTranslations('people');
  const { data, state, reload } = useLoaded<{ workers: Array<{ id: string; email: string; displayName: string | null; departmentId: string | null; ward?: { name: string } | null; openJobs: number }> }>('/users/workers');
  if (state !== 'ready') return state === 'loading' ? <SkeletonList rows={1} /> : <ErrorState onRetry={reload} />;
  const crew = (data?.workers ?? []).filter((item) => item.id !== person.id).sort((a, b) => Number(b.departmentId === person.departmentId) - Number(a.departmentId === person.departmentId) || a.openJobs - b.openJobs);
  if (!crew.length) return <Alert tone="warning" title={t('nobodyElse')}>{t('nobodyElseText')}</Alert>;
  return <FormField label={t('takesOver', { count: jobs })} hint={t('takesOverHint')} error={tried && !value ? t('needTakeover') : ''}><Combobox options={crew.map((item) => ({ value: item.id, label: item.displayName || personName(item.email), hint: [item.ward?.name, t('openWork', { count: item.openJobs })].filter(Boolean).join(' · ') }))} value={value} onChange={onChange} placeholder={t('searchName')} /></FormField>;
}

type Common = { person: Person; jobs: number; owned: number; onClose: () => void };
export function RoleSheet({ person, jobs, owned, mine, onClose, onDone }: Common & { mine: string; onDone: (role: StaffRole) => void }) {
  const t = useTranslations('people');
  const { places, state, reload } = usePlaces(person.cityId);
  const [place, setPlace] = useState<Place>({ role: person.role, departmentId: person.departmentId ?? '', wardId: person.wardId ?? '', zoneId: person.zoneId ?? '' });
  const [next, setNext] = useState(''), [reason, setReason] = useState('');
  const body = toBody(place);
  const same = body.role === person.role && (body.departmentId ?? null) === person.departmentId && (body.wardId ?? null) === person.wardId && (person.role !== 'ZONAL_OFFICER' || body.zoneId === person.zoneId);
  const handsOver = person.role === 'FIELD_WORKER' && jobs > 0 && Boolean(place.role) && (place.role !== 'FIELD_WORKER' || place.departmentId !== person.departmentId);
  return (
    <DecisionSheet title={t('changeRole')} subject={nameOf(person)} confirm={t('changeRole')} disabled={!places || same} valid={isComplete(place) && isReason(reason) && (!handsOver || Boolean(next))} onClose={onClose}
      onSave={async () => { await apiFetch(`/users/${person.id}/role`, { method: 'POST', body: JSON.stringify({ ...body, reason: reason.trim(), nextUserId: handsOver ? next : null }) }); onDone(place.role as StaffRole); }}>
      {(tried) => state === 'loading' ? <SkeletonList rows={5} /> : !places ? <ErrorState onRetry={reload} /> : <>
        <Alert tone="neutral" title={t('signsOut')}>{t('signsOutText')}</Alert>
        <PlaceFields value={place} set={(change) => setPlace((old) => ({ ...old, ...change }))} places={places} mine={mine} tried={tried} />
        {handsOver && <TakeOver person={person} jobs={jobs} value={next} onChange={setNext} tried={tried} />}
        {person.role === 'WARD_OFFICER' && owned > 0 && !same && <p>{t('ownedMove', { count: owned })}</p>}
        <Reason value={reason} onChange={setReason} tried={tried} hint={t('kept')} placeholder={t('roleExample')} />
      </>}
    </DecisionSheet>
  );
}

export function OffSheet({ person, jobs, owned, onClose, onDone }: Common & { onDone: () => void }) {
  const t = useTranslations('people');
  const [next, setNext] = useState(''), [reason, setReason] = useState('');
  const handsOver = person.role === 'FIELD_WORKER' && jobs > 0;
  return (
    <DecisionSheet title={t('turnOff')} subject={nameOf(person)} confirm={t('turnOff')} destructive valid={isReason(reason) && (!handsOver || Boolean(next))} onClose={onClose}
      onSave={async () => { await apiFetch(`/users/${person.id}/status`, { method: 'PATCH', body: JSON.stringify({ active: false, reason: reason.trim(), nextUserId: handsOver ? next : null }) }); onDone(); }}>
      {(tried) => <>
        <p>{t('offText')}</p>
        {handsOver && <TakeOver person={person} jobs={jobs} value={next} onChange={setNext} tried={tried} />}
        {person.role === 'WARD_OFFICER' && owned > 0 && <p>{t('ownedMove', { count: owned })}</p>}
        <Reason value={reason} onChange={setReason} tried={tried} hint={t('kept')} placeholder={t('offExample')} />
      </>}
    </DecisionSheet>
  );
}
