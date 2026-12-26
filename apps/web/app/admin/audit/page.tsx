'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { FiDownload, FiList, FiShield } from 'react-icons/fi';
import { Alert, Button, DataTable, EmptyState, PageHeader, Sheet, TABLE_START, showToast } from '@/components/ui';
import type { Column } from '@/components/ui';
import { apiDownload, apiFetch } from '@/lib/api/client';
import { KINDS, useHistoryText } from '@/lib/history';
import type { Entry } from '@/lib/history';
import { useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

type List = { entries: Entry[]; pagination: { total: number } };
type Check = { valid: boolean; checked: number; at: string; firstFailure: { entry: Entry | null; about: string | null; elsewhere: boolean } | null };

export default function HistoryPage() {
  const t = useTranslations('history');
  const common = useTranslations('common');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const say = useHistoryText(locale);
  const [query, setQuery] = useState({ ...TABLE_START, limit: 25 });
  const [open, setOpen] = useState<Entry | null>(null);
  const [result, setResult] = useState<Check | null>(null);
  const [busy, setBusy] = useState<'check' | 'save' | ''>('');
  const filter = { search: query.search, kind: query.filters.kind ?? '' };
  const list = useLoaded<List>(`/history?${new URLSearchParams({ ...filter, page: String(query.page), limit: String(query.limit) })}`);
  const work = async (which: 'check' | 'save', run: () => Promise<void>) => { setBusy(which); try { await run(); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(''); } };
  const check = () => work('check', async () => { setResult(null); setResult(await apiFetch<Check>('/history/check', { method: 'POST', body: '{}' })); });
  const save = () => work('save', () => apiDownload(`/history/export?${new URLSearchParams(filter)}`, 'civique-history.csv'));
  const time = (entry: Entry) => shortDateTime(entry.at, locale);
  const columns = useMemo<Column<Entry>[]>(() => [
    { key: 'what', header: t('what'), render: (row) => <><button type="button" className="cq-link" onClick={(event) => { event.stopPropagation(); setOpen(row); }}>{say.title(row)}</button><span className="cq-small cq-muted block">{say.detail(row)}</span></> },
    { key: 'about', header: t('about'), render: (row) => say.about(row) },
    { key: 'who', header: t('byWhom'), render: (row) => <>{say.who(row).name}<span className="cq-small cq-muted block">{say.who(row).role}</span></> },
    { key: 'time', header: t('when'), render: (row) => shortDateTime(row.at, locale) },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `say` only changes with the language
  ], [t, locale]);
  const failure = result?.firstFailure;
  const target = open?.about.type === 'incident' ? `/admin/incidents/${open.about.id}` : open?.about.type === 'person' && open.about.name ? `/admin/people/${open.about.id}` : null;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={list.state === 'ready' && <><Button type="button" variant="secondary" icon={FiDownload} isLoading={busy === 'save'} disabled={!list.data?.pagination.total} onClick={() => void save()}>{t('download')}</Button><Button type="button" icon={FiShield} isLoading={busy === 'check'} onClick={() => void check()}>{t('check')}</Button></>} />
      {list.stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      <div role="status" className="contents">{result && (result.valid ? <Alert tone="success" title={t('good', { count: result.checked })} onDismiss={() => setResult(null)}>{t('goodText', { time: shortDateTime(result.at, locale) })}</Alert>
        : <Alert tone="danger" title={failure?.entry ? t('bad', { number: failure.entry.number }) : failure?.about ? t('badIncident', { number: failure.about }) : t(failure?.elsewhere ? 'badElsewhere' : 'badEnd')}><p>{t('badText', { count: result.checked })}</p>{failure?.entry && <Button type="button" size="sm" variant="secondary" className="mt-2" onClick={() => setOpen(failure.entry)}>{t('seeEntry', { number: failure.entry.number })}</Button>}</Alert>)}</div>
      <DataTable<Entry> label={t('title')} rows={list.data?.entries ?? []} columns={columns} state={list.state} onRetry={list.reload} onRowClick={setOpen} selectedId={open?.id} rowLabel={say.title} search={say.title}
        remote={{ query, onChange: setQuery, total: list.data?.pagination.total ?? 0, busy: list.busy }} filters={[{ key: 'kind', label: t('everything'), options: KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) })) }]}
        empty={<EmptyState icon={FiList} title={t('emptyTitle')}>{t('emptyText')}</EmptyState>}
        mobile={(row) => <button type="button" className="cq-link cq-personcard" onClick={() => setOpen(row)}><span className="cq-cardtitle">{say.title(row)}</span><span className="cq-small">{[say.about(row), say.detail(row)].filter(Boolean).join(', ')}</span><span className="cq-small cq-muted">{[say.who(row).name, time(row)].join(', ')}</span></button>} />
      <p className="cq-small cq-muted">{t('searchHint')}</p>
      <Sheet open={Boolean(open)} title={open ? say.title(open) : ''} description={open ? t('entry', { number: open.number }) : ''} onClose={() => setOpen(null)} footer={<Button type="button" variant="secondary" onClick={() => setOpen(null)}>{common('close')}</Button>}>
        {open && <div className="cq-stack" data-gap="6">
          <dl className="cq-dl">{[[t('change'), say.detail(open)], [t('about'), target ? <Link key="about" href={target} className="cq-link">{say.about(open)}</Link> : say.about(open)], [t('byWhom'), say.who(open).name], [t('role'), say.who(open).role], [t('when'), time(open)]].map(([term, value], index) => (value ? <div key={index}><dt>{term}</dt><dd>{value}</dd></div> : null))}</dl>
          {open.changes.length > 1 && <dl className="cq-dl" data-one>{open.changes.map(say.change).map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
          {open.reason && <div><p className="cq-small cq-muted">{t('reason')}</p><p>“{open.reason}”</p></div>}
          {open.who.type === 'citizen' && <p className="cq-small cq-muted">{t('citizenHidden')}</p>}
          <dl className="cq-dl"><div><dt>{t('seal')}</dt><dd><code>{open.seal}</code></dd></div><div><dt>{t('sealBefore')}</dt><dd>{open.sealBefore ? <code>{open.sealBefore}</code> : t('first')}</dd></div></dl>
        </div>}
      </Sheet>
    </div>
  );
}
