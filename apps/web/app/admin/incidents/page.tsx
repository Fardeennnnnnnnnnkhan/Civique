'use client';

import { Suspense, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCopy, FiDownload, FiEye, FiLayers, FiRefreshCw, FiUserCheck } from 'react-icons/fi';
import { Alert, Button, DataTable, EmptyState, INCIDENT_STATUSES, PRIORITIES, PageHeader, PriorityBadge, SkeletonList, StatusBadge, TABLE_START, Tabs, showToast } from '@/components/ui';
import type { Column, TableQuery } from '@/components/ui';
import { Deadline, IncidentPreview } from '@/components/civique/incident-parts';
import { JobSheet } from '@/components/civique/incident-sheets';
import { apiDownload } from '@/lib/api/client';
import { VIEWS, canAssign, incidentTitle, isClosed, personName, queueQuery, useCategoryLabel, useIncidentQueue, useNow } from '@/lib/incidents';
import type { QueueIncident } from '@/lib/incidents';

export default function IncidentsPage() {
  // The chosen view is in the address, so it needs a boundary while the page is prepared.
  return <Suspense fallback={<SkeletonList />}><IncidentQueue /></Suspense>;
}

function IncidentQueue() {
  const t = useTranslations('incidents');
  const common = useTranslations('common');
  const priorityLabel = useTranslations('priority');
  const statusLabel = useTranslations('status');
  const category = useCategoryLabel();
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get('view');
  const view = VIEWS.find((item) => item === asked) ?? 'all';
  const now = useNow();
  // Search, filters and page belong to one view: another view starts fresh.
  const [held, setHeld] = useState<{ view: string; query: TableQuery }>({ view, query: TABLE_START });
  const query = held.view === view ? held.query : TABLE_START;
  const setQuery = (next: TableQuery) => setHeld({ view, query: next });
  const { data, from, state, busy, stale, reload, refresh } = useIncidentQueue(view, query);
  const answered = Boolean(from?.includes(`view=${view}&`));
  const [preview, setPreview] = useState<QueueIncident | null>(null);
  const [assigning, setAssigning] = useState<QueueIncident | null>(null);
  const [exporting, setExporting] = useState(false);

  // The last incident of the last page may have left the view meanwhile.
  const lastPage = Math.max(1, Math.ceil((data?.pagination.total ?? 0) / query.limit));
  const beyond = answered && !busy && query.page > lastPage;
  if (beyond) setQuery({ ...query, page: lastPage });

  const columns: Column<QueueIncident>[] = [
    { key: 'title', header: t('problem'), sort: () => '', render: (row) => <><button type="button" className="cq-rowtitle" onClick={(event) => { event.stopPropagation(); setPreview(row); }}>{incidentTitle(row, category)}</button><span className="cq-small cq-muted">{row.ward?.name ?? t('noWard')}</span></> },
    { key: 'status', header: t('status'), sort: () => '', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'priority', header: t('priority'), sort: () => '', render: (row) => <PriorityBadge priority={row.priority} /> },
    { key: 'deadline', header: t('deadline'), sort: () => '', render: (row) => <Deadline row={row} now={now} /> },
    { key: 'reports', header: t('reports'), numeric: true, hideMedium: true, sort: () => '', render: (row) => row.reportCount },
    { key: 'worker', header: t('worker'), hideMedium: true, sort: () => '', render: (row) => personName(row.assigneeEmail) || <span className="cq-muted">{t('nobody')}</span> },
  ];
  const filters = [
    { key: 'priority', label: t('anyPriority'), options: PRIORITIES.map((value) => ({ value, label: priorityLabel(value) })) },
    { key: 'category', label: t('anyType'), options: (data?.categories ?? []).map((value) => ({ value, label: category(value) })) },
    { key: 'status', label: t('anyStatus'), options: INCIDENT_STATUSES.filter((value) => isClosed({ status: value }) === (view === 'closed')).map((value) => ({ value, label: statusLabel(value) })) },
    { key: 'photo', label: t('anyPhoto'), options: (['real', 'doubt', 'none'] as const).map((value) => ({ value, label: `${t(`photo.${value}`)}${answered && data ? ` (${data.photos[value]})` : ''}` })) },
  ];

  const copy = (id: string) => navigator.clipboard.writeText(id).then(() => showToast(t('copied', { id })), () => showToast(t('copyFailed', { id }), 'danger'));
  const save = async () => {
    setExporting(true);
    try { await apiDownload(`/incidents/admin-queue/export?${queueQuery(view, query)}`, `civique-incidents-${new Date().toISOString().slice(0, 10)}.csv`); }
    catch (error) { showToast((error as Error).message, 'danger'); }
    setExporting(false);
  };

  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={answered && data ? t('noteCount', { incidents: data.views[view], reports: data.reports }) : t('note')} actions={<><Button type="button" variant="secondary" icon={FiDownload} isLoading={exporting} onClick={save}>{t('export')}</Button><Button type="button" variant="secondary" icon={FiRefreshCw} onClick={reload}>{common('refresh')}</Button></>} />
      {stale && <Alert tone="warning">{t('stale')}</Alert>}
      <div className="cq-stack">
        <Tabs label={t('views')} value={view} onChange={(next) => router.replace(next === 'all' ? pathname : `${pathname}?view=${next}`, { scroll: false })} items={VIEWS.map((id) => ({ id, label: t(id), count: data?.views[id] }))} />
        <DataTable key={view} label={t('title')} rows={answered ? data?.incidents ?? [] : []} columns={columns} filters={filters} state={answered ? state : 'loading'} onRetry={reload} selectedId={preview?.id} onRowClick={setPreview} rowLabel={(row) => row.publicTrackingId}
          search={() => ''} remote={{ query, onChange: setQuery, total: data?.pagination.total ?? 0, busy }}
          empty={view === 'all' ? <EmptyState art title={t('emptyTitle')}>{t('emptyText')}</EmptyState> : <EmptyState title={t('emptyView')}>{t('emptyViewText')}</EmptyState>}
          mobile={(row) => <div className="cq-stack" data-gap="2"><button type="button" className="cq-rowtitle" onClick={() => setPreview(row)}>{incidentTitle(row, category)}</button><span className="cq-small cq-muted">{row.ward?.name ?? t('noWard')}</span><div className="cq-row"><StatusBadge status={row.status} /><Deadline row={row} now={now} /></div></div>}
          rowMenu={(row) => [{ icon: FiEye, label: t('preview'), onSelect: () => setPreview(row) }, { icon: FiUserCheck, label: t('assign'), disabled: !canAssign(row), onSelect: () => setAssigning(row) }, { icon: FiLayers, label: t('compare'), disabled: !['REPORTED', 'AI_REVIEW', 'OPEN', 'DUPLICATE'].includes(row.status), onSelect: () => router.push(`/admin/duplicates?id=${encodeURIComponent(row.publicTrackingId)}`) }, { icon: FiCopy, label: t('copy'), onSelect: () => copy(row.publicTrackingId) }]} />
      </div>
      {preview && <IncidentPreview key={preview.id} row={preview} now={now} onClose={() => setPreview(null)} onAssign={() => { setAssigning(preview); setPreview(null); }} />}
      {assigning && <JobSheet key={assigning.id} row={assigning} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); void refresh(); }} />}
    </div>
  );
}
