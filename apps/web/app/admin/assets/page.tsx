'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiPackage, FiPlus, FiRotateCcw, FiUpload } from 'react-icons/fi';
import { Alert, Button, Card, ConfirmDialog, DataTable, EmptyState, PageHeader, StatCard, TABLE_START, showToast } from '@/components/ui';
import type { Column } from '@/components/ui';
import { ImportSheet } from '@/components/assets/import-sheet';
import { AssetSheet, ConditionBadge } from '@/components/assets/parts';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import { CONDITIONS, KINDS } from '@/lib/assets';
import type { Asset } from '@/lib/assets';
import { useLoaded } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';

type Row = Asset & { openProblems: number };
type List = { assets: Row[]; counts: { active: number; bad: number }; pagination: { total: number }; mayManage: boolean };
type Import = { id: string; file: string; status: 'APPLIED' | 'ROLLED_BACK'; summary: { added: number; changed: number } | null; at: string; undoneAt: string | null };

export default function AssetsPage() {
  return <FeaturePage feature="assets"><Assets /></FeaturePage>;
}
function Assets() {
  const t = useTranslations('assets');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const router = useRouter();
  const [query, setQuery] = useState({ ...TABLE_START, limit: 25 });
  const [open, setOpen] = useState<'add' | 'import' | 'undo' | ''>(''), [busy, setBusy] = useState(false);
  const { data, state, busy: loading, stale, reload, refresh } = useLoaded<List>(`/assets?${new URLSearchParams({ search: query.search, kind: query.filters.kind ?? '', condition: query.filters.condition ?? '', retired: query.filters.state === 'retired' ? 'true' : 'false', page: String(query.page), limit: String(query.limit) })}`);
  const files = useLoaded<{ imports: Import[] }>(data?.mayManage ? '/assets/imports' : null), newest = files.data?.imports.find((item) => item.status === 'APPLIED');
  const columns = useMemo<Column<Row>[]>(() => [
    { key: 'name', header: t('name'), render: (row) => <><Link href={`/admin/assets/${row.id}`} className="cq-link" onClick={(event) => event.stopPropagation()}>{row.name}</Link><span className="cq-small cq-muted block">{row.code}</span></> },
    { key: 'kind', header: t('kindLabel'), render: (row) => t(`kind.${row.kind}`) },
    { key: 'ward', header: t('ward'), render: (row) => <>{row.ward ?? ''}<span className="cq-small cq-muted block">{row.department ?? t('nobody')}</span></> },
    { key: 'open', header: t('openProblems'), numeric: true, hideMedium: true, render: (row) => row.openProblems },
    { key: 'condition', header: t('conditionLabel'), render: (row) => <ConditionBadge condition={row.condition} /> },
  ], [t]);
  const undo = async () => { setBusy(true); try { const { removed, restored, kept } = await apiFetch<{ removed: number; restored: number; kept: number }>(`/assets/imports/${newest!.id}/rollback`, { method: 'POST', body: '{}' }); showToast(t('undone', { removed, restored, kept })); await Promise.all([refresh(), files.refresh()]); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(false); setOpen(''); } };
  const add = data?.mayManage && <Button type="button" icon={FiPlus} onClick={() => setOpen('add')}>{t('add')}</Button>;
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={data?.mayManage && <><Button type="button" variant="secondary" icon={FiUpload} onClick={() => setOpen('import')}>{t('import.title')}</Button>{add}</>} />
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {data && data.counts.active > 0 && <div className="cq-pair"><StatCard label={t('inUse')} value={data.counts.active} /><StatCard label={t('needRepair')} value={data.counts.bad} tone={data.counts.bad ? 'warning' : undefined} /></div>}
      <DataTable<Row> label={t('title')} rows={data?.assets ?? []} columns={columns} state={state} onRetry={reload} search={(row) => row.name} rowLabel={(row) => row.name} onRowClick={(row) => router.push(`/admin/assets/${row.id}`)}
        remote={{ query, onChange: setQuery, total: data?.pagination.total ?? 0, busy: loading }}
        filters={[{ key: 'kind', label: t('allKinds'), options: KINDS.map((value) => ({ value, label: t(`kind.${value}`) })) }, { key: 'condition', label: t('anyCondition'), options: CONDITIONS.map((value) => ({ value, label: t(`condition.${value}`) })) }, { key: 'state', label: t('inUse'), options: [{ value: 'retired', label: t('outOfUse') }] }]}
        empty={<EmptyState icon={FiPackage} title={t('emptyTitle')} action={add}>{t('emptyText')}</EmptyState>}
        mobile={(row) => <Link href={`/admin/assets/${row.id}`} className="cq-personcard"><span className="cq-cardtitle">{row.name}</span><span className="cq-small cq-muted">{[t(`kind.${row.kind}`), row.code, row.ward].filter(Boolean).join(', ')}</span><span><ConditionBadge condition={row.condition} /></span></Link>} />
      {files.data && files.data.imports.length > 0 && <Card title={t('files')} action={newest && <Button type="button" size="sm" variant="ghost" icon={FiRotateCcw} onClick={() => setOpen('undo')}>{t('undo')}</Button>} flush><ul className="cq-list">{files.data.imports.map((item) => <li key={item.id} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{item.file}</span><span className="cq-small cq-muted">{[shortDate(item.at, locale), item.summary && t('fileSummary', { added: item.summary.added, changed: item.summary.changed }), item.undoneAt && t('fileUndone', { date: shortDate(item.undoneAt, locale) })].filter(Boolean).join('. ')}</span></span></li>)}</ul></Card>}
      {open === 'add' && <AssetSheet onClose={() => setOpen('')} onDone={(id) => { showToast(t('added')); router.push(`/admin/assets/${id}`); }} />}
      {open === 'import' && <ImportSheet onClose={() => setOpen('')} onDone={({ added, changed }) => { setOpen(''); showToast(t('imported', { added, changed })); void refresh(); void files.refresh(); }} />}
      <ConfirmDialog open={open === 'undo'} title={t('undoTitle')} description={t('undoText', { file: newest?.file ?? '' })} confirmLabel={t('undo')} isLoading={busy} onClose={() => setOpen('')} onConfirm={() => void undo()} />
    </div>
  );
}
