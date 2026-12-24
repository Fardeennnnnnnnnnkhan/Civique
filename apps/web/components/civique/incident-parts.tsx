'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Button, ButtonLink, Combobox, EmptyState, ErrorState, FormField, PriorityBadge, Sheet, Skeleton, SlaClock, StatusBadge, Textarea, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { canAssign, incidentTitle, minutesLeft, personName, useCategoryLabel, useLoaded, workChanged } from '@/lib/incidents';
import type { PhotoCheck, QueueIncident } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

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

type Analysis = { category: string | null; confidence: number | null; status: string; photo: PhotoCheck; rationale: string | null; observations: string[] };
type SentReport = { id: string; title: string | null; description: string | null; landmark: string | null; photoUrl: string | null; latitude: number; longitude: number; createdAt: string; analysis: Analysis | null };

/** What the AI said about a photo. Advice only, and nothing is claimed when it gave no answer. */
export function PhotoAdvice({ analysis }: { analysis: Analysis | null }) {
  const t = useTranslations('incidents');
  const category = useCategoryLabel();
  if (!analysis || (analysis.photo === 'none' && !analysis.rationale && analysis.confidence === null)) return <Alert tone="neutral" title={t('aiNoneTitle')}>{t(analysis?.status === 'PENDING' ? 'aiWaiting' : 'aiNone')}</Alert>;
  const sure = analysis.confidence === null ? null : Math.round(analysis.confidence * 100);
  return (
    <Alert tone={analysis.photo === 'doubt' ? 'warning' : 'neutral'} title={!analysis.category ? t('aiTitle') : sure === null ? t('aiType', { type: category(analysis.category) }) : t('aiTypeSure', { type: category(analysis.category), sure })}>
      <span className="cq-stack" data-gap="2">
        <span>{t(`photoSays.${analysis.photo}`)}</span>
        {analysis.rationale && <span>{analysis.rationale}</span>}
        {analysis.observations.length > 0 && <span className="cq-small cq-muted">{analysis.observations.join(' · ')}</span>}
        <span className="cq-small cq-muted">{t('aiAdvice')}</span>
      </span>
    </Alert>
  );
}

export function IncidentPreview({ row, now, onClose, onAssign }: { row: QueueIncident; now: number; onClose: () => void; onAssign: () => void }) {
  const t = useTranslations('incidents');
  const locale = useLocale();
  const category = useCategoryLabel();
  // Newest first. The first person to report it describes it.
  const { data, state, reload } = useLoaded<{ incident: { reports: SentReport[] } }>(`/incidents/${row.id}`);
  const reports = [...(data?.incident.reports ?? [])].reverse();
  const first = reports[0];
  return (
    <Sheet open title={incidentTitle(row, category)} description={<span className="cq-row mt-1.5"><StatusBadge status={row.status} />{row.publicTrackingId}</span>} onClose={onClose}
      footer={<><ButtonLink href={`/admin/incidents/${row.id}`} variant="secondary">{t('openRecord')}</ButtonLink>{canAssign(row) && <Button type="button" onClick={onAssign}>{t('assign')}</Button>}</>}>
      <div className="cq-stack" data-gap="6">
        {state !== 'ready' && state !== 'loading' ? <ErrorState kind={state} onRetry={reload} /> : <CitizenPhoto url={first?.photoUrl} loading={state === 'loading'} />}
        <IncidentFacts row={row} now={now} />
        {first && <section className="cq-stack" data-gap="3">
          <h3 className="cq-cardtitle">{t('reported')}</h3>
          <p>{first.description || t('noWords')}</p>
          <dl className="cq-dl">
            {first.landmark && <div><dt>{t('landmark')}</dt><dd>{first.landmark}</dd></div>}
            <div><dt>{t('sent')}</dt><dd>{shortDateTime(first.createdAt, locale)}</dd></div>
            <div><dt>{t('spot')}</dt><dd>{first.latitude.toFixed(5)}, {first.longitude.toFixed(5)}</dd></div>
            <div><dt>{t('reportId')}</dt><dd className="break-all">{first.id}</dd></div>
          </dl>
          <PhotoAdvice analysis={first.analysis} />
        </section>}
        {reports.length > 1 && <section className="cq-stack" data-gap="3"><h3 className="cq-cardtitle">{t('alsoReported')}</h3><ul className="cq-stack" data-gap="3">{reports.slice(1).map((report) => <li key={report.id}><span className="cq-strong block">{report.title}</span><span className="cq-small cq-muted">{[shortDateTime(report.createdAt, locale), report.landmark].filter(Boolean).join(', ')}</span></li>)}</ul></section>}
      </div>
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
      workChanged();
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
