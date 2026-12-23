'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiCamera, FiChevronRight, FiClock, FiNavigation, FiPlay } from 'react-icons/fi';
import { Alert, Button, ButtonLink, EmptyState, ErrorState, Icon, PageHeader, PriorityBadge, SkeletonList, StatusBadge, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { failure, incidentTitle, minutesLeft, useCategoryLabel, useNow } from '@/lib/incidents';
import type { LoadState } from '@/lib/incidents';
import { CitizenPhoto, Deadline } from './incident-parts';

type Order = { id: string; status: string; incident: { id: string; publicTrackingId: string; category: string; status: string; priority: string; latitude: number; longitude: number; slaDeadline?: string | null; ward?: { name: string } | null; reports?: Array<{ title?: string; description?: string | null; photoUrl?: string | null }> } };
const isCurrent = (order: Order) => ['ASSIGNED', 'IN_PROGRESS'].includes(order.status);
const titleOf = (order: Order, category: (key: string) => string) => incidentTitle({ title: order.incident.reports?.[0]?.title, category: order.incident.category }, category);

export function WorkerJobs({ finished }: { finished?: boolean }) {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const category = useCategoryLabel();
  const now = useNow();
  const [orders, setOrders] = useState<Order[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [jobId, setJobId] = useState<string | null>(null);
  const load = useCallback(() => apiFetch<{ workOrders?: Order[] }>('/work-orders').then((data) => { setOrders(data.workOrders ?? []); setState('ready'); }).catch((error) => setState(failure(error))), []);
  useEffect(() => { void load(); }, [load]);

  const jobs = orders.filter((order) => isCurrent(order) !== Boolean(finished)).sort((a, b) => finished ? 0 : (minutesLeft(a.incident, now) ?? Infinity) - (minutesLeft(b.incident, now) ?? Infinity) || 0);
  const job = orders.find((order) => order.id === jobId);
  if (job) return <Job order={job} now={now} onBack={() => setJobId(null)} onChange={load} />;

  return (
    <div className="cq-content">
      <PageHeader title={t(finished ? 'historyTitle' : 'title')} note={finished ? t('historyNote') : state === 'ready' && t('note', { count: jobs.length })} />
      <div className="cq-card">
        {state === 'loading' ? <SkeletonList /> : state !== 'ready' ? <ErrorState kind={state} onRetry={() => { setState('loading'); void load(); }} />
          : !jobs.length ? <EmptyState art={!finished} icon={FiClock} title={t(finished ? 'emptyHistory' : 'emptyTitle')}>{t(finished ? 'emptyHistoryText' : 'emptyText')}</EmptyState>
          : <ul className="cq-list">{jobs.map((order) => <li key={order.id}><button type="button" className="cq-listrow" onClick={() => setJobId(order.id)}><span className="cq-grow cq-stack" data-gap="1"><span className="cq-cardtitle">{titleOf(order, category)}</span><span className="cq-small cq-muted">{order.incident.ward?.name ?? incidents('noWard')}</span><span className="cq-row"><StatusBadge status={order.incident.status} />{!finished && <Deadline row={order.incident} now={now} />}</span></span><Icon as={FiChevronRight} /></button></li>)}</ul>}
      </div>
    </div>
  );
}

function Job({ order, now, onBack, onChange }: { order: Order; now: number; onBack: () => void; onChange: () => Promise<void> }) {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const category = useCategoryLabel();
  const [report, setReport] = useState<{ description?: string | null; photoUrl?: string | null } | null>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const { incident } = order;
  useEffect(() => {
    let live = true;
    apiFetch<{ workOrder: Order }>(`/work-orders/${order.id}`).then(({ workOrder }) => { if (live) setReport(workOrder.incident.reports?.[0] ?? null); }).catch(() => { if (live) setReport(null); });
    return () => { live = false; };
  }, [order.id]);
  const start = async () => {
    setSaving(true);
    setProblem('');
    try {
      await apiFetch(`/incidents/${incident.id}/start`, { method: 'POST', body: '{}' });
      showToast(t('started'));
      await onChange();
    } catch (error) {
      setProblem((error as Error).message);
    }
    setSaving(false);
  };
  return (
    <div className="flex min-h-full flex-col">
      <div className="cq-content w-full flex-1 content-start">
        <PageHeader crumbs={[{ label: t(isCurrent(order) ? 'title' : 'historyTitle'), onSelect: onBack }, { label: incident.publicTrackingId }]} title={titleOf(order, category)} />
        {problem && <Alert tone="danger">{problem}</Alert>}
        <div className="cq-row"><StatusBadge status={incident.status} /><PriorityBadge priority={incident.priority} />{isCurrent(order) && <Deadline row={incident} now={now} />}</div>
        <CitizenPhoto url={report?.photoUrl} loading={report === undefined} />
        {report?.description && <p className="max-w-[65ch]">{report.description}</p>}
        <dl className="cq-dl"><div><dt>{incidents('category')}</dt><dd>{category(incident.category)}</dd></div><div><dt>{incidents('ward')}</dt><dd>{incident.ward?.name ?? incidents('noWard')}</dd></div></dl>
        <ButtonLink variant="secondary" icon={FiNavigation} href={`https://www.openstreetmap.org/directions?to=${incident.latitude}%2C${incident.longitude}`} target="_blank" rel="noreferrer">{t('directions')}</ButtonLink>
      </div>
      {isCurrent(order) && <div className="cq-sticky sticky bottom-0">{order.status === 'ASSIGNED'
        ? <Button type="button" size="lg" block icon={FiPlay} isLoading={saving} onClick={start}>{t('start')}</Button>
        : <ButtonLink href={`/admin/incidents/${incident.id}`} size="lg" block icon={FiCamera}>{t('evidence')}</ButtonLink>}</div>}
    </div>
  );
}
