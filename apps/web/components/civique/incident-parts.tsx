'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, ButtonLink, Combobox, EmptyState, FormField, PriorityBadge, Sheet, Skeleton, SlaClock, StatusBadge, Textarea, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { canAssign, incidentTitle, minutesLeft, personName, useCategoryLabel } from '@/lib/incidents';
import type { QueueIncident } from '@/lib/incidents';

export function Deadline({ row, now }: { row: Pick<QueueIncident, 'status' | 'slaDeadline'>; now: number }) {
  const t = useTranslations('sla');
  const minutes = minutesLeft(row, now);
  return minutes === null ? <span className="cq-small cq-muted">{t('none')}</span> : <SlaClock minutes={minutes} />;
}

export function CitizenPhoto({ url, loading }: { url?: string | null; loading?: boolean }) {
  const t = useTranslations('incidents');
  const [broken, setBroken] = useState(false);
  if (loading) return <Skeleton height={200} />;
  if (!url || broken) return <div className="cq-photo grid h-40 place-items-center"><span className="cq-small cq-muted">{t('noPhoto')}</span></div>;
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, so it must not be cached by the image optimiser
  return <span className="cq-photo"><img src={url} alt={t('photoAlt')} className="max-h-80 w-full object-cover" onError={() => setBroken(true)} /></span>;
}

export function IncidentFacts({ row, now }: { row: QueueIncident; now: number }) {
  const t = useTranslations('incidents');
  const category = useCategoryLabel();
  return (
    <dl className="cq-dl">
      <div><dt>{t('category')}</dt><dd>{category(row.category)}</dd></div>
      <div><dt>{t('ward')}</dt><dd>{row.ward?.name ?? t('noWard')}</dd></div>
      <div><dt>{t('reports')}</dt><dd>{t('citizens', { count: row.reportCount })}</dd></div>
      <div><dt>{t('worker')}</dt><dd>{personName(row.assigneeEmail) || t('nobody')}</dd></div>
      <div><dt>{t('priority')}</dt><dd><PriorityBadge priority={row.priority} /></dd></div>
      <div><dt>{t('deadline')}</dt><dd><Deadline row={row} now={now} /></dd></div>
    </dl>
  );
}

export function IncidentPreview({ row, now, onClose, onAssign }: { row: QueueIncident; now: number; onClose: () => void; onAssign: () => void }) {
  const t = useTranslations('incidents');
  const category = useCategoryLabel();
  const [photo, setPhoto] = useState<string | null>();
  useEffect(() => {
    let live = true;
    apiFetch<{ incident: { reports?: Array<{ photoUrl?: string | null }> } }>(`/incidents/${row.id}`)
      .then(({ incident }) => { if (live) setPhoto(incident.reports?.at(-1)?.photoUrl ?? null); })
      .catch(() => { if (live) setPhoto(null); });
    return () => { live = false; };
  }, [row.id]);
  return (
    <Sheet open title={incidentTitle(row, category)} description={<span className="cq-row mt-1.5"><StatusBadge status={row.status} />{row.publicTrackingId}</span>} onClose={onClose}
      footer={<><ButtonLink href={`/admin/incidents/${row.id}`} variant="secondary">{t('openRecord')}</ButtonLink>{canAssign(row) && <Button type="button" onClick={onAssign}>{t('assign')}</Button>}</>}>
      <div className="cq-stack"><CitizenPhoto url={photo} loading={photo === undefined} /><IncidentFacts row={row} now={now} /></div>
    </Sheet>
  );
}

type Worker = { id: string; email: string; ward?: { name: string } | null };
export function AssignSheet({ row, onClose, onDone }: { row: QueueIncident; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('assign');
  const common = useTranslations('common');
  const incidents = useTranslations('incidents');
  const category = useCategoryLabel();
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [workerId, setWorkerId] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  // One key per opened form, so sending it twice cannot assign twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let live = true;
    apiFetch<{ workers?: Worker[] }>('/users/workers').then((data) => { if (live) setWorkers(data.workers ?? []); }).catch((error: Error) => { if (live) { setWorkers([]); setProblem(error.message); } });
    return () => { live = false; };
  }, []);
  const submit = async () => {
    setTried(true);
    if (!workerId || !reason.trim()) return;
    setSaving(true);
    setProblem('');
    try {
      await apiFetch(`/incidents/${row.id}/assign-worker`, { method: 'POST', body: JSON.stringify({ workerId, reason: reason.trim(), idempotencyKey }) });
      showToast(t('done', { name: personName(workers?.find((worker) => worker.id === workerId)?.email) }));
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };
  return (
    <Sheet open title={incidents('assign')} description={incidentTitle(row, category)} onClose={onClose}
      footer={<><Button type="button" variant="secondary" onClick={onClose}>{common('cancel')}</Button><Button type="button" isLoading={saving} disabled={!workers?.length} onClick={submit}>{t('submit')}</Button></>}>
      <div className="cq-stack" data-gap="6">
        {problem && <Alert tone="danger">{problem}</Alert>}
        {!workers ? <Skeleton height={44} /> : !workers.length ? !problem && <EmptyState title={t('none')} /> : <>
          <FormField label={t('worker')} hint={t('workerHint')} error={tried && !workerId ? t('workerError') : ''}><Combobox options={workers.map((worker) => ({ value: worker.id, label: personName(worker.email), hint: worker.ward?.name }))} value={workerId} onChange={setWorkerId} placeholder={t('workerPlaceholder')} /></FormField>
          <FormField label={t('note')} hint={t('noteHint')} error={tried && !reason.trim() ? t('noteError') : ''}><Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t('notePlaceholder')} /></FormField>
        </>}
      </div>
    </Sheet>
  );
}
