'use client';

import { useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertTriangle, FiMap, FiRotateCcw, FiUpload } from 'react-icons/fi';
import { Alert, Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, showToast } from '@/components/ui';
import type { Column } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import type { ApiError } from '@/lib/api/client';
import { apiFetch } from '@/lib/api/client';
import { send, useSettings } from '@/lib/city-settings';
import type { WardRow } from '@/lib/city-settings';
import { workChanged } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';

type Check = { checksum: string; wards: number; same: number; moved: string[]; added: string[]; removed: string[]; renamed: Array<{ from: string; to: string }>; points: number; uncovered: number; doubled: number; problems: number; outside: number; officers: number };
type Chosen = { name: string; file: unknown; check: Check };
const MAX_MEGABYTES = 10;

export function AreasPart() {
  const t = useTranslations('settings.areasPart');
  const locale = useLocale();
  const { settings: { areas }, refresh } = useSettings();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false), [chosen, setChosen] = useState<Chosen | null>(null);
  const [wrong, setWrong] = useState<{ message: string; details: string[] } | null>(null);
  const [undoing, setUndoing] = useState(false), [busy, setBusy] = useState(false);

  const read = async (file?: File) => {
    if (!file) return;
    setWrong(null);
    if (file.size > MAX_MEGABYTES * 1024 * 1024) return setWrong({ message: t('tooLarge', { max: MAX_MEGABYTES }), details: [] });
    let content: unknown;
    try { content = JSON.parse(await file.text()); } catch { return setWrong({ message: t('notJson'), details: [] }); }
    setReading(true);
    try { setChosen({ name: file.name, file: content, check: await apiFetch<Check>('/settings/wards/check', { method: 'POST', body: JSON.stringify({ file: content }) }) }); }
    catch (error) { setWrong({ message: (error as Error).message, details: (error as ApiError).details ?? [] }); } finally { setReading(false); }
  };
  const undo = async () => {
    setBusy(true);
    try { await send('/wards/undo', 'POST', {}); showToast(t('undone')); workChanged(); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(false); setUndoing(false); }
  };
  const coverOf = (row: WardRow) => (row.officers.length ? 'own' : 'missing');
  const columns = useMemo<Column<WardRow>[]>(() => [
    { key: 'number', header: t('number'), sort: (row) => Number(row.number) || 0, render: (row) => row.number ?? '' },
    { key: 'name', header: t('name'), sort: (row) => row.name, render: (row) => <><span className="cq-strong">{row.name}</span><span className="cq-small cq-muted block">{row.zone}</span></> },
    { key: 'officer', header: t('officer'), sort: (row) => (row.officers.length ? 1 : 0), render: (row) => <Officer row={row} /> },
  ], [t]);
  return <>
    <Card title={t('title')} description={areas.map ? t('loaded', { count: areas.wards.length, date: shortDate(areas.map.at, locale) }) : t('none')}
      action={<Button type="button" size="sm" variant="secondary" icon={FiUpload} isLoading={reading} onClick={() => input.current?.click()}>{t('replace')}</Button>}>
      <div className="cq-stack">
        <p className="cq-small cq-muted">{t('text')}</p>
        <input ref={input} type="file" accept=".geojson,.json,application/geo+json,application/json" className="cq-sr" tabIndex={-1} aria-label={t('replace')} onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ''; }} />
        {wrong && <Alert tone="danger" title={t('badFile')} onDismiss={() => setWrong(null)}><p>{wrong.message} {t('nothingChanged')}</p>{wrong.details.length > 0 && <ul className="cq-small mt-2">{wrong.details.slice(0, 5).map((detail) => <li key={detail}>{detail}</li>)}</ul>}</Alert>}
        {areas.map?.mayUndo && <div className="cq-row" data-between><span className="cq-small">{t('mayUndo', { file: areas.map.file, days: areas.map.undoDays })}</span><Button type="button" size="sm" variant="ghost" icon={FiRotateCcw} onClick={() => setUndoing(true)}>{t('undo')}</Button></div>}
        {areas.maps.length > 0 && <details><summary className="cq-link">{t('history')}</summary><ul className="cq-stack cq-small mt-2" data-gap="2">{areas.maps.map((map) => <li key={map.id}><span className="cq-strong">{map.file}</span>, {shortDate(map.at, locale)}{map.undoneAt && `. ${t('undoneOn', { date: shortDate(map.undoneAt, locale) })}`}</li>)}</ul></details>}
      </div>
    </Card>
    <DataTable<WardRow> label={t('wards')} rows={areas.wards} columns={columns} search={(row) => [row.name, row.number, row.zone, ...row.officers, ...row.invited, ...row.zonal].join(' ')} rowLabel={(row) => row.name}
      filters={[{ key: 'cover', label: t('allWards'), options: [{ value: 'missing', label: t('withoutOfficer') }], value: coverOf }]} empty={<EmptyState icon={FiMap} title={t('emptyTitle')}>{t('emptyText')}</EmptyState>}
      mobile={(row) => <div className="cq-row" data-between data-nowrap><span><span className="cq-strong block">{row.name}</span><span className="cq-small cq-muted">{[row.number && t('wardNumber', { number: row.number }), row.zone].filter(Boolean).join(', ')}</span></span><span className="cq-small"><Officer row={row} /></span></div>} />
    {chosen && <ReplaceSheet chosen={chosen} onClose={() => setChosen(null)} onDone={() => { setChosen(null); showToast(t('replaced', { days: areas.map?.undoDays ?? 30 })); workChanged(); void refresh(); }} />}
    <ConfirmDialog open={undoing} title={t('undoTitle')} description={t('undoText')} confirmLabel={t('undo')} isLoading={busy} onClose={() => setUndoing(false)} onConfirm={() => void undo()} />
  </>;
}

/** The ward's own officer, or who covers it until there is one. */
function Officer({ row }: { row: WardRow }) {
  const t = useTranslations('settings.areasPart');
  if (row.officers.length) return <>{row.officers.join(', ')}</>;
  const help = row.invited.length ? t('invited', { name: row.invited.join(', ') }) : row.zonal.length ? t('zoneCovers', { name: row.zonal.join(', ') }) : '';
  return help ? <>{help}</> : <Badge tone="warning" icon={FiAlertTriangle}>{t('nobody')}</Badge>;
}

function ReplaceSheet({ chosen: { name, file, check }, onClose, onDone }: { chosen: Chosen; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('settings.areasPart');
  const changed = check.moved.length + check.added.length + check.removed.length + check.renamed.length > 0;
  const share = (points: number) => `${Math.max(0.1, (points / Math.max(1, check.points)) * 100).toFixed(1)}%`;
  const list = (names: string[]) => (names.length ? `${t('count', { count: names.length })}: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` ${t('andMore', { count: names.length - 8 })}` : ''}` : t('noWards'));
  const clean = !check.uncovered && !check.doubled;
  return (
    <DecisionSheet title={t('replaceTitle')} subject={name} confirm={t('use')} disabled={!changed} valid onClose={onClose} onSave={async () => { await send('/wards/replace', 'POST', { file, name, checksum: check.checksum }); onDone(); }}>
      {() => <>
        {!changed ? <Alert tone="neutral" title={t('sameTitle')}>{t('sameText')}</Alert> : clean ? <Alert tone="success" title={t('complete')}>{t('completeText')}</Alert>
          : <Alert tone="warning" title={t('look')}>{[check.uncovered && t('gaps', { share: share(check.uncovered) }), check.doubled && t('overlaps', { share: share(check.doubled) })].filter(Boolean).join(' ')}</Alert>}
        <dl className="cq-dl" data-one>{[[t('same'), t('count', { count: check.same })], [t('moved'), list(check.moved)], [t('new'), list(check.added)], [t('removed'), list(check.removed)], ...(check.renamed.length ? [[t('renamed'), check.renamed.map(({ from, to }) => `${from} → ${to}`).join(', ')]] : [])].map(([term, value]) => <div key={term} style={{ gridColumn: '1 / -1' }}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
        {changed && <p>{t('problemsMove', { count: check.problems })}</p>}
        {check.outside > 0 && <Alert tone="warning">{t('outside', { count: check.outside })}</Alert>}
        {check.officers > 0 && <Alert tone="warning">{t('officersLeft', { count: check.officers })}</Alert>}
      </>}
    </DecisionSheet>
  );
}
