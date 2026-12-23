'use client';

import { Suspense, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCopy, FiEye, FiFileText, FiRefreshCw, FiUserCheck } from 'react-icons/fi';
import { Alert, Button, ButtonLink, DataTable, EmptyState, PRIORITIES, PageHeader, PriorityBadge, SkeletonList, StatusBadge, Tabs, showToast } from '@/components/ui';
import type { Column } from '@/components/ui';
import { AssignSheet, Deadline, IncidentPreview } from '@/components/civique/incident-parts';
import { canAssign, incidentTitle, isAtRisk, isClosed, isUnassigned, minutesLeft, needsTriage, personName, useCategoryLabel, useIncidentQueue, useNow } from '@/lib/incidents';
import type { QueueIncident } from '@/lib/incidents';

const VIEWS = ['all', 'triage', 'unassigned', 'risk', 'verify', 'closed'] as const;
type View = (typeof VIEWS)[number];
const inView = (view: View, row: QueueIncident, now: number) => ({
  all: !isClosed(row),
  triage: needsTriage(row),
  unassigned: isUnassigned(row),
  risk: isAtRisk(minutesLeft(row, now)),
  verify: ['RESOLUTION_SUBMITTED', 'AI_VERIFICATION'].includes(row.status),
  closed: isClosed(row),
})[view];

export default function IncidentsPage() {
  // The chosen view is in the address, so it needs a boundary while the page is prepared.
  return <Suspense fallback={<SkeletonList />}><IncidentQueue /></Suspense>;
}

function IncidentQueue() {
  const t = useTranslations('incidents');
  const nav = useTranslations('nav');
  const common = useTranslations('common');
  const priorityLabel = useTranslations('priority');
  const category = useCategoryLabel();
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get('view');
  const view = VIEWS.find((item) => item === asked) ?? 'all';
  const now = useNow();
  const { rows, state, partial, reload, refresh } = useIncidentQueue();
  const [preview, setPreview] = useState<QueueIncident | null>(null);
  const [assigning, setAssigning] = useState<QueueIncident | null>(null);

  const visible = useMemo(() => rows.filter((row) => inView(view, row, now)), [rows, view, now]);
  const { columns, filters } = useMemo(() => {
    const title = (row: QueueIncident) => <button type="button" className="cq-rowtitle" onClick={(event) => { event.stopPropagation(); setPreview(row); }}>{incidentTitle(row, category)}</button>;
    const list: Column<QueueIncident>[] = [
      { key: 'title', header: t('problem'), sort: (row) => incidentTitle(row, category), render: (row) => <>{title(row)}<span className="cq-small cq-muted">{row.ward?.name ?? t('noWard')}</span></> },
      { key: 'status', header: t('status'), sort: (row) => row.status, render: (row) => <StatusBadge status={row.status} /> },
      { key: 'priority', header: t('priority'), sort: (row) => PRIORITIES.findIndex((item) => item === row.priority), render: (row) => <PriorityBadge priority={row.priority} /> },
      { key: 'deadline', header: t('deadline'), sort: (row) => minutesLeft(row, now) ?? Number.MAX_SAFE_INTEGER, render: (row) => <Deadline row={row} now={now} /> },
      { key: 'reports', header: t('reports'), numeric: true, hideMedium: true, sort: (row) => row.reportCount, render: (row) => row.reportCount },
      { key: 'worker', header: t('worker'), hideMedium: true, sort: (row) => personName(row.assigneeEmail), render: (row) => personName(row.assigneeEmail) || <span className="cq-muted">{t('nobody')}</span> },
    ];
    return { columns: list, filters: [
      { key: 'priority', label: t('anyPriority'), options: PRIORITIES.map((value) => ({ value, label: priorityLabel(value) })), value: (row: QueueIncident) => row.priority },
      { key: 'category', label: t('anyType'), options: [...new Set(rows.map((row) => row.category))].sort().map((value) => ({ value, label: category(value) })), value: (row: QueueIncident) => row.category },
    ] };
  }, [rows, now, category, priorityLabel, t]);

  const copy = (id: string) => navigator.clipboard.writeText(id).then(() => showToast(t('copied', { id })), () => showToast(t('copyFailed', { id }), 'danger'));

  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} actions={<><ButtonLink href="/admin/reports" variant="secondary" icon={FiFileText}>{nav('reports')}</ButtonLink><Button type="button" variant="secondary" icon={FiRefreshCw} onClick={reload}>{common('refresh')}</Button></>} />
      {partial && <Alert tone="warning">{t('partial', { count: rows.length })}</Alert>}
      <div className="cq-stack">
        <Tabs label={t('views')} value={view} onChange={(next) => router.replace(next === 'all' ? pathname : `${pathname}?view=${next}`, { scroll: false })} items={VIEWS.map((id) => ({ id, label: t(id), count: state === 'ready' ? rows.filter((row) => inView(id, row, now)).length : undefined }))} />
        <DataTable key={view} label={t('title')} rows={visible} columns={columns} filters={filters} state={state} onRetry={reload} selectedId={preview?.id} onRowClick={setPreview} rowLabel={(row) => row.publicTrackingId}
          search={(row) => `${incidentTitle(row, category)} ${row.publicTrackingId} ${row.ward?.name ?? ''}`}
          empty={view === 'all' ? <EmptyState art title={t('emptyTitle')}>{t('emptyText')}</EmptyState> : <EmptyState title={t('emptyView')}>{t('emptyViewText')}</EmptyState>}
          mobile={(row) => <div className="cq-stack" data-gap="2"><button type="button" className="cq-rowtitle" onClick={() => setPreview(row)}>{incidentTitle(row, category)}</button><span className="cq-small cq-muted">{row.ward?.name ?? t('noWard')}</span><div className="cq-row"><StatusBadge status={row.status} /><Deadline row={row} now={now} /></div></div>}
          rowMenu={(row) => [{ icon: FiEye, label: t('preview'), onSelect: () => setPreview(row) }, { icon: FiUserCheck, label: t('assign'), disabled: !canAssign(row), onSelect: () => setAssigning(row) }, { icon: FiCopy, label: t('copy'), onSelect: () => copy(row.publicTrackingId) }]} />
      </div>
      {preview && <IncidentPreview key={preview.id} row={preview} now={now} onClose={() => setPreview(null)} onAssign={() => { setAssigning(preview); setPreview(null); }} />}
      {assigning && <AssignSheet key={assigning.id} row={assigning} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); void refresh(); }} />}
    </div>
  );
}
