'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiDownload, FiUpload } from 'react-icons/fi';
import { Alert, Button } from '@/components/ui';
import { DecisionSheet } from '@/components/civique/incident-sheets';
import { apiFetch } from '@/lib/api/client';

type Problem = { line: number; what: 'code' | 'kind' | 'name' | 'place' | 'outside' | 'condition' | 'department' | 'installed' | 'twice' };
type Look = { id: string; summary: { added: number; changed: number; same: number; wrong: number }; problems: Problem[] };
const MAX_MEGABYTES = 4;
const EXAMPLE = 'code,type,name,latitude,longitude,condition,department,installed\nSL-001,STREETLIGHT,Lamp at the school gate,22.7196,75.8577,GOOD,Electricity Department,2021-04-15\nDR-014,DRAIN,"Drain, Main Road",22.7201,75.8580,FAIR,,\n';

export function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: (summary: { added: number; changed: number }) => void }) {
  const t = useTranslations('assets.import');
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(''), [look, setLook] = useState<Look | null>(null), [reading, setReading] = useState(false), [problem, setProblem] = useState('');
  const read = async (file?: File) => {
    if (!file) return;
    setProblem(''); setLook(null); setName(file.name);
    if (file.size > MAX_MEGABYTES * 1024 * 1024) return setProblem(t('tooLarge', { max: MAX_MEGABYTES }));
    setReading(true);
    try { setLook(await apiFetch<Look>('/assets/imports', { method: 'POST', body: JSON.stringify({ name: file.name, text: await file.text() }) })); } catch (error) { setProblem((error as Error).message); } finally { setReading(false); }
  };
  const example = () => { const url = URL.createObjectURL(new Blob([EXAMPLE], { type: 'text/csv' })); Object.assign(document.createElement('a'), { href: url, download: 'civique-assets-example.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); };
  const useful = Boolean(look && look.summary.added + look.summary.changed);
  return (
    <DecisionSheet title={t('title')} subject={name || t('text')} confirm={t('use')} disabled={!useful} valid={useful} onClose={onClose} onSave={async () => onDone(await apiFetch<{ added: number; changed: number }>(`/assets/imports/${look!.id}/apply`, { method: 'POST', body: '{}' }))}>
      {() => <>
        <div className="cq-row"><Button type="button" variant="secondary" icon={FiUpload} isLoading={reading} onClick={() => input.current?.click()}>{t(look ? 'other' : 'choose')}</Button><Button type="button" variant="ghost" icon={FiDownload} onClick={example}>{t('example')}</Button></div>
        <input ref={input} type="file" accept=".csv,.geojson,.json,text/csv,application/geo+json" className="cq-sr" tabIndex={-1} aria-label={t('choose')} onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ''; }} />
        {!look && <p className="cq-small cq-muted">{t('columns')}</p>}
        {problem && <Alert tone="danger">{problem}</Alert>}
        {look && <>
          <dl className="cq-dl">{(['added', 'changed', 'same', 'wrong'] as const).map((key) => <div key={key}><dt>{t(key)}</dt><dd>{look.summary[key]}</dd></div>)}</dl>
          {!useful && <Alert tone="neutral">{t('nothing')}</Alert>}
          {look.problems.length > 0 && <Alert tone="warning" title={t('wrongTitle', { count: look.summary.wrong })}><ul className="cq-small">{look.problems.slice(0, 10).map((item) => <li key={`${item.line}${item.what}`}>{t('line', { line: item.line, what: t(`what.${item.what}`) })}</li>)}</ul>{look.summary.wrong > 10 && <p className="cq-small mt-2">{t('more', { count: look.summary.wrong - 10 })}</p>}</Alert>}
          <p className="cq-small cq-muted">{t('undoHint')}</p>
        </>}
      </>}
    </DecisionSheet>
  );
}
