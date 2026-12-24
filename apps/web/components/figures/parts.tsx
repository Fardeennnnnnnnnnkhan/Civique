'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Card, Select } from '@/components/ui';
import { share } from '@/lib/figures';
import type { FigureSet, Group } from '@/lib/figures';
import { toLocale } from '@/lib/locale';

/** Days without a clock time. They are Indian days already, so no time zone may move them. */
export function useDays() {
  const locale = useLocale();
  const format = (day: string, year?: boolean) => new Intl.DateTimeFormat(`${toLocale(locale)}-IN`, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const t = useTranslations('figures');
  return { day: format, range: ({ from, to }: FigureSet['period']) => t('range', { from: format(from, from.slice(0, 4) !== to.slice(0, 4)), to: format(to, true) }), number: (value: number) => new Intl.NumberFormat('en-IN').format(value) };
}

export type Days = '30' | '90';
export function PeriodSelect({ value, onChange }: { value: Days; onChange: (days: Days) => void }) {
  const t = useTranslations('figures');
  return <span className="cq-period"><Select aria-label={t('period')} value={value} onChange={(event) => onChange(event.target.value as Days)} options={(['30', '90'] as const).map((days) => ({ value: days, label: t('lastDays', { days }) }))} /></span>;
}

/** Reported and fixed, side by side. The values stand on the columns, so colour is never the only sign. */
export function PairChart({ title, set }: { title: string; set: FigureSet }) {
  const t = useTranslations('figures');
  const common = useTranslations('common');
  const { day } = useDays();
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...set.slices.map((slice) => slice.reported));
  return (
    <Card title={title} description={t('chartText', { days: set.period.sliceDays })} action={<Button type="button" size="sm" variant="ghost" onClick={() => setTable(!table)}>{common(table ? 'chart' : 'table')}</Button>}>
      {table ? <table className="cq-table"><thead><tr><th scope="col">{t('reportedFrom')}</th><th scope="col" className="cq-num">{t('reported')}</th><th scope="col" className="cq-num">{t('fixedSoFar')}</th></tr></thead><tbody>{set.slices.map((slice) => <tr key={slice.from}><td>{day(slice.from)}</td><td className="cq-num">{slice.reported}</td><td className="cq-num">{slice.fixed}</td></tr>)}</tbody></table>
        : <div className="cq-stack" data-gap="3">
          <div className="cq-row cq-small"><span className="cq-key"><i className="cq-swatch" data-second />{t('reported')}</span><span className="cq-key"><i className="cq-swatch" />{t('fixedSoFar')}</span></div>
          <div className="cq-columns" role="img" aria-label={`${title}. ${set.slices.map((slice) => t('sliceText', { day: day(slice.from), reported: slice.reported, fixed: slice.fixed })).join(' ')}`}>
            {set.slices.map((slice) => <div key={slice.from} title={t('sliceText', { day: day(slice.from), reported: slice.reported, fixed: slice.fixed })}><div className="cq-columnpair"><span><b>{slice.reported}</b><i data-second style={{ height: `${(slice.reported / max) * 85}%` }} /></span><span><b>{slice.fixed}</b><i style={{ height: `${(slice.fixed / max) * 85}%` }} /></span></div><span className="cq-small cq-muted">{day(slice.from)}</span></div>)}
          </div>
        </div>}
    </Card>
  );
}

const SHORT = 10;
export function RateTable({ title, first, rows, minimum, note, nameOf }: { title: string; first: string; rows: Group[]; minimum: number; note?: string; nameOf: (row: Group) => string }) {
  const t = useTranslations('figures');
  const [all, setAll] = useState(false);
  return (
    <Card title={title} description={note} flush>
      <div className="cq-ratescroll" tabIndex={0} role="region" aria-label={title}><table className="cq-table"><thead><tr><th scope="col">{first}</th><th scope="col" className="cq-num">{t('reported')}</th><th scope="col" className="cq-num">{t('fixed')}</th><th scope="col" className="cq-num">{t('onTime')}</th></tr></thead>
        <tbody>{(all ? rows : rows.slice(0, SHORT)).map((row) => <tr key={row.key}><td className="cq-strong">{nameOf(row)}</td>{row.reported === null ? <td colSpan={3} className="cq-num cq-muted">{t('small', { count: minimum })}</td> : <><td className="cq-num">{row.reported}</td><td className="cq-num">{share(row.fixed, row.reported)}</td><td className="cq-num">{share(row.onTime, row.timed) ?? <span className="cq-muted">{t('tooFew')}</span>}</td></>}</tr>)}</tbody></table></div>
      {rows.length > SHORT && <div className="p-3"><Button type="button" size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? t('showLess') : t('showAll', { count: rows.length })}</Button></div>}
    </Card>
  );
}

const TERMS = ['reported', 'fixed', 'onTime', 'time', 'small', 'until'] as const;
/** The rules the server counts by (services/figures.ts), in words. */
export function Method({ minimum }: { minimum: number }) {
  const t = useTranslations('figures.method');
  return <Card title={t('title')}><dl className="cq-method">{TERMS.map((term) => <div key={term}><dt className="cq-strong">{t(`${term}.term`)}</dt><dd>{t(`${term}.text`, { count: minimum })}</dd></div>)}</dl></Card>;
}
