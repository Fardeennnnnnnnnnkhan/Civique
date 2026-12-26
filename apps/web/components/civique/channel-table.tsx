'use client';

import { useTranslations } from 'next-intl';
import { Checkbox } from '@/components/ui';

export type ChannelRow = { id: string; title: string; hint: string; /** null: this way does not exist for this kind. */ app: boolean | null; email: boolean | null; appLocked?: boolean; emailLocked?: boolean };
/** One row per kind of notice, one column per way it arrives. */
export function ChannelTable({ label, rows, emailOff, onChange }: { label: string; rows: ChannelRow[]; emailOff?: boolean; onChange: (id: string, way: 'app' | 'email', on: boolean) => void }) {
  const t = useTranslations('channels');
  const cell = (row: ChannelRow, way: 'app' | 'email') => row[way] === null ? <span className="cq-small cq-muted">{t('no')}</span>
    : <Checkbox label={<span className="sr-only">{`${row.title}: ${t(way)}`}</span>} checked={Boolean(row[way]) && !(way === 'email' && emailOff)} disabled={way === 'email' ? emailOff || row.emailLocked : row.appLocked} onChange={(event) => onChange(row.id, way, event.target.checked)} />;
  return <table className="cq-channels" aria-label={label}><thead><tr><th scope="col"><span className="sr-only">{t('event')}</span></th><th scope="col">{t('app')}</th><th scope="col">{t('email')}</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id}><th scope="row"><span className="cq-strong">{row.title}</span><span className="cq-small cq-muted">{row.hint}</span></th><td>{cell(row, 'app')}</td><td>{cell(row, 'email')}</td></tr>)}</tbody></table>;
}
