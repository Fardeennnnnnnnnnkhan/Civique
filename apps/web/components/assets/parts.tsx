'use client';

import { useSite } from '@/lib/site';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiAlertTriangle, FiCheckCircle, FiHelpCircle, FiMinusCircle, FiPrinter, FiXCircle } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { renderSVG } from 'uqr';
import { Badge, Button, Combobox, DatePicker, Dialog, ErrorState, FormField, Input, RadioGroup, Select, SkeletonList, Textarea } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { SpotMap } from '@/components/report/spot-map';
import type { City } from '@/components/report/spot-map';
import { apiFetch } from '@/lib/api/client';
import { CONDITIONS, KINDS, WORK, codeAddress } from '@/lib/assets';
import type { Asset, Condition } from '@/lib/assets';
import { dayOf } from '@/lib/incident-record';
import { useLoaded } from '@/lib/incidents';
import type { Spot } from '@/lib/report/draft';

const LOOK: Record<Condition, [Tone, IconType]> = { GOOD: ['success', FiCheckCircle], FAIR: ['info', FiMinusCircle], POOR: ['warning', FiAlertTriangle], BROKEN: ['danger', FiXCircle], UNKNOWN: ['neutral', FiHelpCircle] };
export function ConditionBadge({ condition }: { condition: Condition }) {
  const t = useTranslations('assets');
  return <Badge tone={LOOK[condition][0]} icon={LOOK[condition][1]}>{t(`condition.${condition}`)}</Badge>;
}

/** Adds something, or changes it. The ward follows from the place on the map. */
export function AssetSheet({ asset, onClose, onDone }: { asset?: Asset; onClose: () => void; onDone: (id: string) => void }) {
  const t = useTranslations('assets');
  const site = useSite();
  const city = useLoaded<City>('/geography/wards'), departments = useLoaded<{ departments: Array<{ id: string; name: string }> }>(site?.cityId ? `/geography/departments?cityId=${site.cityId}` : null);
  const [kind, setKind] = useState<string>(asset?.kind ?? 'STREETLIGHT'), [code, setCode] = useState(asset?.code ?? ''), [name, setName] = useState(asset?.name ?? ''), [condition, setCondition] = useState<string>(asset?.condition ?? 'GOOD');
  const [department, setDepartment] = useState(asset?.departmentId ?? ''), [installed, setInstalled] = useState(asset?.installedAt?.slice(0, 10) ?? '');
  const [spot, setSpot] = useState<Spot | null>(asset?.latitude != null && asset.longitude != null ? { lat: asset.latitude, lng: asset.longitude } : null), [ward, setWard] = useState('');
  const ready = Boolean(city.data && departments.data), failed = [city, departments].some((item) => item.state === 'error');
  return (
    <DecisionSheet title={t(asset ? 'change' : 'add')} subject={asset ? `${asset.name} (${asset.code})` : t('addText')} confirm={t(asset ? 'save' : 'add')} disabled={!ready} valid={Boolean(code.trim() && name.trim().length > 1 && spot)} onClose={onClose}
      onSave={async () => {
        const body = { kind, code: code.trim(), name: name.trim(), condition, departmentId: department || null, installedAt: installed || null, latitude: spot!.lat, longitude: spot!.lng, ...(asset ? { version: asset.version } : {}) };
        onDone((await apiFetch<{ id: string }>(asset ? `/assets/${asset.id}` : '/assets', { method: asset ? 'PUT' : 'POST', body: JSON.stringify(body) })).id);
      }}>
      {(tried) => failed ? <ErrorState onRetry={() => { void city.reload(); void departments.reload(); }} /> : !ready ? <SkeletonList rows={6} /> : <>
        <FormField label={t('kindLabel')}><Select value={kind} onChange={(event) => setKind(event.target.value)} options={KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))} /></FormField>
        <FormField label={t('code')} hint={t('codeHint')} error={tried && !code.trim() ? t('needCode') : ''}><Input value={code} maxLength={60} onChange={(event) => setCode(event.target.value)} /></FormField>
        <FormField label={t('name')} error={tried && name.trim().length < 2 ? t('needName') : ''}><Input value={name} maxLength={160} placeholder={t('nameExample')} onChange={(event) => setName(event.target.value)} /></FormField>
        <div className="cq-stack" data-gap="2">
          <FormField label={t('place')} hint={t('placeHint')}><Combobox options={city.data!.wards.map((item) => ({ value: item.id, label: item.name }))} value={ward} onChange={setWard} placeholder={t('searchWard')} /></FormField>
          <SpotMap city={city.data!} spot={spot} focus={city.data!.wards.find((item) => item.id === ward) ?? null} onPlace={(lat, lng) => setSpot({ lat, lng })} />
          {tried && !spot && <p className="cq-error" role="alert">{t('needPlace')}</p>}
        </div>
        <FormField label={t('conditionLabel')}><Select value={condition} onChange={(event) => setCondition(event.target.value)} options={CONDITIONS.map((value) => ({ value, label: t(`condition.${value}`) }))} /></FormField>
        <FormField label={t('department')} optional><Select value={department} onChange={(event) => setDepartment(event.target.value)} options={[{ value: '', label: t('nobody') }, ...departments.data!.departments.map((item) => ({ value: item.id, label: item.name }))]} /></FormField>
        <FormField label={t('installed')} optional><DatePicker value={installed} onChange={setInstalled} /></FormField>
      </>}
    </DecisionSheet>
  );
}

export function WorkSheet({ asset, onClose, onDone }: { asset: Asset; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('assets');
  const [kind, setKind] = useState<string>('INSPECTION'), [notes, setNotes] = useState(''), [condition, setCondition] = useState(''), [on, setOn] = useState(''), [today] = useState(() => dayOf(new Date().toISOString()));
  const future = on > today;
  return (
    <DecisionSheet title={t('addWork')} subject={asset.name} confirm={t('save')} valid={notes.trim().length >= 5 && !future} onClose={onClose}
      onSave={async () => { await apiFetch(`/assets/${asset.id}/maintenance-events`, { method: 'POST', body: JSON.stringify({ kind, notes: notes.trim(), condition: condition || null, ...(on ? { on } : {}) }) }); onDone(); }}>
      {(tried) => <>
        <RadioGroup label={t('what')} value={kind} onChange={setKind} options={WORK.map((value) => ({ value, label: t(`work.${value}`) }))} />
        <FormField label={t('notes')} error={tried && notes.trim().length < 5 ? t('needNotes') : ''}><Textarea rows={3} maxLength={1000} value={notes} placeholder={t('notesExample')} onChange={(event) => setNotes(event.target.value)} /></FormField>
        <FormField label={t('conditionAfter')}><Select value={condition} onChange={(event) => setCondition(event.target.value)} options={[{ value: '', label: t('unchanged') }, ...CONDITIONS.map((value) => ({ value, label: t(`condition.${value}`) }))]} /></FormField>
        <FormField label={t('when')} optional hint={t('whenHint')} error={future ? t('notFuture') : ''}><DatePicker value={on} onChange={setOn} /></FormField>
      </>}
    </DecisionSheet>
  );
}

/** The code to stick on the thing. Drawn in the browser; printing shows only the label. */
export function CodeDialog({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const t = useTranslations('assets');
  const address = codeAddress(asset.id), source = useMemo(() => `data:image/svg+xml,${encodeURIComponent(renderSVG(address, { ecc: 'M', border: 2 }))}`, [address]);
  return <Dialog open title={t('codeTitle')} description={t('codeText')} onClose={onClose} actions={<Button type="button" icon={FiPrinter} onClick={() => window.print()}>{t('print')}</Button>}>
    <div className="cq-codelabel">
      {/* eslint-disable-next-line @next/next/no-img-element -- an inline drawing; there is nothing to optimise */}
      <img src={source} alt={t('codeAlt', { name: asset.name })} /><p className="cq-strong">{t('codeCall')}</p><p>{asset.name}</p><p className="cq-small">{asset.code}</p>
    </div>
  </Dialog>;
}
