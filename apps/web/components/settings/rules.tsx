'use client';

import { useLocale, useTranslations } from 'next-intl';
import { FiX } from 'react-icons/fi';
import { Card, DatePicker, FormField, IconButton, Input, RadioGroup, SaveBar, Switch } from '@/components/ui';
import { send, useDraft, useSettings } from '@/lib/city-settings';
import { dayOf } from '@/lib/incident-record';
import { toLocale } from '@/lib/locale';

/** Hours are kept as typed, so a field can be empty while someone corrects it. */
type Draft = { hours: Record<string, string>; warningHours: string; zoneLateHours: string; cityLateHours: string; stopOnDaysOff: boolean; holidays: string[] };
const isHours = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= 720;

export function RulesPart() {
  const t = useTranslations('settings.rulesPart');
  const locale = useLocale();
  const { settings: { rules, departments } } = useSettings();
  const saved: Draft = { hours: Object.fromEntries(departments.map((item) => [item.id, String(item.hours)])), warningHours: String(rules.warningHours), zoneLateHours: String(rules.zoneLateHours), cityLateHours: String(rules.cityLateHours), stopOnDaysOff: rules.stopOnDaysOff, holidays: rules.holidays };
  const { draft, set, bar } = useDraft<Draft>('rules', saved, (next) => send('/rules', 'PUT', { mark: rules.mark, stopOnDaysOff: next.stopOnDaysOff, holidays: next.holidays, warningHours: Number(next.warningHours), zoneLateHours: Number(next.zoneLateHours), cityLateHours: Number(next.cityLateHours), hours: Object.fromEntries(Object.entries(next.hours).map(([id, value]) => [id, Number(value)])) }), t('saved'));
  const change = (part: Partial<Draft>) => set({ ...draft, ...part });
  const inOrder = Number(draft.cityLateHours) > Number(draft.zoneLateHours);
  const fine = Object.values(draft.hours).every(isHours) && isHours(draft.zoneLateHours) && isHours(draft.cityLateHours) && inOrder;
  const field = (label: string, value: string, onChange: (value: string) => void, error = '') => <FormField key={label} label={label} error={isHours(value) ? error : t('range')}><Input inputMode="numeric" value={value} maxLength={3} endAdornment={<span className="cq-small cq-muted pr-3">{t('hours')}</span>} onChange={(event) => onChange(event.target.value)} /></FormField>;
  const day = (value: string) => new Intl.DateTimeFormat(`${toLocale(locale)}-IN`, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
  return <>
    <Card title={t('time')} description={t('timeText')}><div className="cq-pair">{departments.map((item) => field(item.name, draft.hours[item.id] ?? String(item.hours), (value) => change({ hours: { ...draft.hours, [item.id]: value } })))}</div></Card>
    <Card title={t('steps')}><div className="cq-stack" data-gap="6">
      <RadioGroup label={t('warn')} value={draft.warningHours} onChange={(warningHours) => change({ warningHours })} options={[...new Set(['4', '8', saved.warningHours])].map((value) => ({ value, label: t('before', { hours: value }) }))} />
      <p>{t.rich('atDeadline', { strong: (text) => <strong>{text}</strong> })}</p>
      <div className="cq-pair">{field(t('zone'), draft.zoneLateHours, (zoneLateHours) => change({ zoneLateHours }))}{field(t('city'), draft.cityLateHours, (cityLateHours) => change({ cityLateHours }), isHours(draft.zoneLateHours) && !inOrder ? t('later') : '')}</div>
    </div></Card>
    <Card title={t('daysOff')}><div className="cq-stack">
      <Switch label={t('stop')} hint={t('stopHint')} checked={draft.stopOnDaysOff} onChange={(event) => change({ stopOnDaysOff: event.target.checked })} />
      {draft.stopOnDaysOff && <><FormField label={t('addHoliday')}><DatePicker value="" min={dayOf(new Date().toISOString())} onChange={(value) => { if (value) change({ holidays: [...new Set([...draft.holidays, value])].sort() }); }} /></FormField>
        <ul className="cq-stack" data-gap="2">{draft.holidays.map((value) => <li key={value} className="cq-row" data-between data-nowrap><span>{day(value)}</span><IconButton type="button" size="sm" icon={FiX} label={t('removeDay', { day: day(value) })} onClick={() => change({ holidays: draft.holidays.filter((item) => item !== value) })} /></li>)}{!draft.holidays.length && <li className="cq-small cq-muted">{t('noHolidays')}</li>}</ul></>}
    </div></Card>
    <p className="cq-small cq-muted">{t('keep')}</p>
    <SaveBar {...bar} blocked={fine ? undefined : t('correct')} />
  </>;
}
