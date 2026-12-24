'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Button, Combobox, DatePicker, ErrorState, FormField, RadioGroup, Sheet, Skeleton, SkeletonList, Textarea, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { dayOf } from '@/lib/incident-record';
import type { IncidentRecord, SentReport } from '@/lib/incident-record';
import { CATEGORIES, incidentTitle, personName, useCategoryLabel, useLoaded, workChanged } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { CitizenPhoto, PhotoAdvice } from './incident-parts';
import { isReason } from './reason-dialog';

type SheetProps = { title: string; subject: string; confirm: string; disabled?: boolean; other?: { label: string; run: () => Promise<void>; valid: boolean }; valid: boolean; onSave: () => Promise<void>; onClose: () => void; children: (tried: boolean) => ReactNode };
/** One side panel for one decision. It stays open, with everything kept, when saving fails. */
function DecisionSheet({ title, subject, confirm, disabled, other, valid, onSave, onClose, children }: SheetProps) {
  const common = useTranslations('common');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState<'main' | 'other' | ''>('');
  const [problem, setProblem] = useState('');
  const run = async (which: 'main' | 'other', ok: boolean, work: () => Promise<void>) => {
    setTried(true);
    if (!ok) return;
    setSaving(which);
    setProblem('');
    try { await work(); } catch (error) { setProblem((error as Error).message); setSaving(''); }
  };
  return (
    <Sheet open title={title} description={subject} onClose={onClose}
      footer={<><Button type="button" variant={other ? 'ghost' : 'secondary'} onClick={onClose}>{common('cancel')}</Button>{other && <Button type="button" variant="secondary" disabled={Boolean(saving)} isLoading={saving === 'other'} onClick={() => run('other', other.valid, other.run)}>{other.label}</Button>}<Button type="button" disabled={disabled || saving === 'other'} isLoading={saving === 'main'} onClick={() => run('main', valid, onSave)}>{confirm}</Button></>}>
      <div className="cq-stack" data-gap="6">{problem && <Alert tone="danger">{problem}</Alert>}{children(tried)}</div>
    </Sheet>
  );
}

function Reason({ value, onChange, tried, label, hint, placeholder }: { value: string; onChange: (value: string) => void; tried: boolean; label?: string; hint?: string; placeholder?: string }) {
  const t = useTranslations('record');
  const reviews = useTranslations('reviews');
  return <FormField label={label ?? t('why')} hint={hint ?? t('kept')} error={tried && !isReason(value) ? reviews('reasonShort') : ''}><Textarea rows={3} maxLength={500} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /></FormField>;
}

type Common = { row: IncidentRecord; subject: string; onClose: () => void; onDone: (message: string) => void };
const post = (row: IncidentRecord, command: string, body: Record<string, unknown>) => apiFetch(`/incidents/${row.id}/${command}`, { method: 'POST', body: JSON.stringify(body) });

export function TypeSheet({ row, first, subject, onClose, onDone }: Common & { first?: SentReport }) {
  const t = useTranslations('record');
  const label = useCategoryLabel();
  const known = (key?: string | null) => CATEGORIES.find((item) => item === key?.replace(/^OTHER$/, 'OTHERS')) ?? '';
  // Before anyone confirmed a type, the AI's suggestion comes first and the citizen's own choice second.
  const [type, setType] = useState<string>((row.status === 'OPEN' ? '' : known(first?.analysis?.category)) || known(row.category));
  const [reason, setReason] = useState('');
  return (
    <DecisionSheet title={t(row.status === 'OPEN' ? 'changeType' : 'confirmType')} subject={subject} confirm={t('confirmType')} valid={Boolean(type) && isReason(reason)} onClose={onClose}
      onSave={async () => { await post(row, 'confirm-classification', { category: type, reason: reason.trim() }); onDone(t('typeDone', { type: label(type) })); }}>
      {(tried) => <>
        <CitizenPhoto url={first?.photoUrl} />
        <PhotoAdvice analysis={first?.analysis ?? null} />
        <RadioGroup label={t('typeOfProblem')} value={type} onChange={setType} options={CATEGORIES.map((value) => ({ value, label: label(value) }))} />
        <Reason value={reason} onChange={setReason} tried={tried} placeholder={t('typeExample')} />
      </>}
    </DecisionSheet>
  );
}

export function RouteSheet({ row, subject, onClose, onDone }: Common) {
  const t = useTranslations('record');
  const category = useCategoryLabel();
  const { data, state, reload } = useLoaded<{ departments: Array<{ id: string; name: string; cityId: string | null }> }>('/geography/departments');
  const usual = row.usualDepartment?.id;
  const [chosen, setChosen] = useState(row.department?.id ?? usual ?? '');
  const [reason, setReason] = useState('');
  const byHand = chosen !== usual;
  const departments = [...(data?.departments ?? [])].sort((a, b) => Number(b.id === usual) - Number(a.id === usual));
  return (
    <DecisionSheet title={t('changeDepartment')} subject={subject} confirm={t('send')} disabled={!departments.length || chosen === row.department?.id} valid={Boolean(chosen) && (!byHand || isReason(reason))} onClose={onClose}
      onSave={async () => { await post(row, 'route', byHand ? { departmentId: chosen, reason: reason.trim() } : {}); onDone(t('routeDone', { department: departments.find((item) => item.id === chosen)?.name ?? '' })); }}>
      {(tried) => state === 'loading' ? <SkeletonList rows={4} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} /> : <>
        <RadioGroup label={t('department')} value={chosen} onChange={setChosen} options={departments.map((item) => ({ value: item.id, label: item.name, hint: [item.id === usual && t('usual', { type: category(row.category) }), item.id === row.department?.id && t('now')].filter(Boolean).join(' · ') || undefined }))} />
        {byHand && chosen !== row.department?.id && <Reason label={usual ? t('whyNotUsual') : undefined} value={reason} onChange={setReason} tried={tried} />}
      </>}
    </DecisionSheet>
  );
}

type Worker = { id: string; email: string; phoneNumber: string | null; wardId: string | null; departmentId: string | null; ward?: { name: string } | null; openJobs: number };
type JobRow = { id: string; category: string; status: string; title?: string | null; departmentId?: string | null; ward?: { id: string; name: string } | null; assignee?: { id: string } | null; job?: { dueAt: string | null; heldAt: string | null } | null };
/** Gives the job to someone, gives it to someone else, or changes the plan of the person who has it. */
export function JobSheet({ row, subject, onClose, onDone }: { row: JobRow; subject?: string; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('assign');
  const category = useCategoryLabel();
  const working = ['ASSIGNED', 'IN_PROGRESS'].includes(row.status);
  const holder = working ? row.assignee?.id ?? '' : '';
  const { data, state, reload } = useLoaded<{ workers: Worker[] }>('/users/workers');
  const today = dayOf(new Date().toISOString());
  const planned = holder && row.job?.dueAt ? dayOf(row.job.dueAt) : '';
  const [workerId, setWorkerId] = useState(holder);
  const [dueOn, setDueOn] = useState(planned >= today ? planned : '');
  const [reason, setReason] = useState('');
  // One key per opened form, so sending it twice cannot assign twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  // People who cover this ward and department come first.
  const near = (worker: Worker) => Number(worker.wardId === row.ward?.id) * 2 + Number(Boolean(worker.departmentId) && worker.departmentId === row.departmentId);
  const workers = [...(data?.workers ?? [])].sort((a, b) => near(b) - near(a) || a.openJobs - b.openJobs || a.email.localeCompare(b.email));
  const worker = workers.find((item) => item.id === workerId);
  const same = Boolean(holder) && workerId === holder;
  return (
    <DecisionSheet title={t(holder ? 'planTitle' : 'title')} subject={subject ?? incidentTitle(row, category)} confirm={t(same ? 'savePlan' : 'submit')} disabled={!workers.length} valid={Boolean(workerId && dueOn) && isReason(reason)} onClose={onClose}
      onSave={async () => {
        await apiFetch(`/incidents/${row.id}/assign-worker`, { method: 'POST', body: JSON.stringify({ workerId, dueOn, reason: reason.trim(), idempotencyKey }) });
        showToast(t(same ? 'planned' : 'done', { name: personName(worker?.email) }));
        workChanged();
        onDone();
      }}>
      {(tried) => state === 'loading' ? <><Skeleton height={44} /><Skeleton height={44} /></> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} /> : !workers.length ? <Alert tone="warning">{t('none')}</Alert> : <>
        {row.job?.heldAt && <Alert tone="neutral">{t('endsHold')}</Alert>}
        <FormField label={t('worker')} hint={worker ? [worker.ward?.name, worker.phoneNumber].filter(Boolean).join(' · ') || undefined : t('workerHint')} error={tried && !workerId ? t('workerError') : ''}><Combobox options={workers.map((item) => ({ value: item.id, label: personName(item.email), hint: [item.ward?.name, t('openJobs', { count: item.openJobs })].filter(Boolean).join(' · ') }))} value={workerId} onChange={setWorkerId} placeholder={t('workerPlaceholder')} /></FormField>
        <FormField label={t('due')} error={tried && !dueOn ? t('dueError') : ''}><DatePicker value={dueOn} min={today} onChange={setDueOn} /></FormField>
        <Reason label={t('note')} hint={t('noteHint')} placeholder={t('notePlaceholder')} value={reason} onChange={setReason} tried={tried} />
        {holder && !same && workerId && <p className="cq-small cq-muted">{t('startsAgain')}</p>}
      </>}
    </DecisionSheet>
  );
}

const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const SIGNALS = ['CATEGORY_RISK', 'OBSERVED_SEVERITY', 'PUBLIC_HAZARD', 'SENSITIVE_LOCATION', 'CORROBORATION', 'AGE', 'SLA_PROXIMITY', 'AI_CONFIDENCE_BONUS'] as const;
type Explained = { evaluation: { score: number; level: string; signals: Array<{ key: string; points: number }> }; activeOverride: { id: string; overrideLevel: string; reason: string; expiresAt: string | null } | null };
export function PrioritySheet({ row, subject, onClose, onDone }: Common) {
  const t = useTranslations('record');
  const priority = useTranslations('priority');
  const category = useCategoryLabel();
  const locale = useLocale();
  const { data, state, reload } = useLoaded<Explained>(`/incidents/${row.id}/priority-explanation`);
  const [level, setLevel] = useState(row.priority);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const name = (value: string) => priority(value as (typeof LEVELS)[number]);
  const byHand = data?.activeOverride;
  const changed = level !== row.priority;
  const [now] = useState(() => Date.now());
  const detail = (key: string, points: number) => key === 'CATEGORY_RISK' ? category(row.category) : key === 'PUBLIC_HAZARD' ? t(points ? 'signalText.dangerRead' : 'signalText.dangerUnread') : key === 'CORROBORATION' ? t('signalText.reports', { count: row.reportCount }) : key === 'OBSERVED_SEVERITY' ? t('signalText.start') : '';
  return (
    <DecisionSheet title={t('priority')} subject={subject} confirm={t('changePriority')} disabled={!changed} valid={isReason(reason)} onClose={onClose}
      other={byHand ? { label: t('useCalculated'), valid: isReason(reason), run: async () => { await apiFetch(`/incidents/priority-overrides/${byHand.id}/revoke`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) }); onDone(t('calculatedDone', { level: name(data.evaluation.level) })); } } : undefined}
      onSave={async () => { await post(row, 'priority-override', { level, reason: reason.trim(), ...(until ? { expiresAt: `${until}T23:59:59+05:30` } : {}) }); onDone(t('priorityDone', { level: name(level) })); }}>
      {(tried) => state === 'loading' ? <SkeletonList rows={5} /> : state !== 'ready' || !data ? <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} /> : <>
        {byHand && <Alert tone="neutral" title={t('byHand', { level: name(byHand.overrideLevel) })}>{byHand.reason}{byHand.expiresAt && ` ${t('byHandUntil', { date: shortDate(byHand.expiresAt, locale) })}`}</Alert>}
        <section className="cq-stack" data-gap="3">
          <div className="cq-row" data-between><h3 className="cq-cardtitle">{t('whyLevel', { level: name(data.evaluation.level) })}</h3><span className="cq-strong">{t('score', { score: data.evaluation.score })}</span></div>
          <ul className="cq-points">{data.evaluation.signals.map(({ key, points }) => { const known = SIGNALS.find((item) => item === key); return <li key={key}><span><strong>{known ? t(`signal.${known}`) : key}</strong><span className="cq-small cq-muted">{detail(key, points)}</span></span><i style={{ width: `${Math.min(100, points * 4)}%` }} /><b>{points}</b></li>; })}</ul>
          <p className="cq-small cq-muted">{t('scale')}</p>
        </section>
        <RadioGroup label={t('setYourself')} value={level} onChange={setLevel} options={LEVELS.map((value) => ({ value, label: value === row.priority ? t('levelNow', { level: name(value) }) : name(value) }))} />
        {(changed || byHand) && <Reason value={reason} onChange={setReason} tried={tried} />}
        {changed && <FormField label={t('until')} optional hint={t('untilHint')}><DatePicker value={until} min={dayOf(now)} onChange={setUntil} /></FormField>}
      </>}
    </DecisionSheet>
  );
}

/** Both photos side by side, and the official's answer. The AI's opinion has its own page in Module 8. */
export function RepairSheet({ row, first, subject, onClose, onDone }: Common & { first?: SentReport }) {
  const t = useTranslations('record');
  const locale = useLocale();
  const [reason, setReason] = useState('');
  const sent = row.resolutionSubmissions[0];
  const decide = (outcome: 'APPROVE' | 'REJECT') => async () => { await post(row, 'verification-review', { outcome, reason: reason.trim() }); onDone(t(outcome === 'APPROVE' ? 'repairAccepted' : 'repairRefused')); };
  return (
    <DecisionSheet title={t('checkRepair')} subject={subject} confirm={t('acceptRepair')} valid={isReason(reason)} onSave={decide('APPROVE')} other={{ label: t('refuseRepair'), valid: isReason(reason), run: decide('REJECT') }} onClose={onClose}>
      {(tried) => <>
        <section className="cq-stack" data-gap="2"><h3 className="cq-cardtitle">{t('before')}</h3><CitizenPhoto url={first?.photoUrl} /></section>
        <section className="cq-stack" data-gap="2"><h3 className="cq-cardtitle">{t('after')}</h3><CitizenPhoto url={row.afterPhotoUrls.at(-1)} alt={t('afterAlt')} />{sent && <p className="cq-small cq-muted">{shortDateTime(sent.submittedAt, locale)}, {sent.metersAway === null ? t('placeUnknown') : t('away', { meters: sent.metersAway })}</p>}{sent?.notes && <p>{sent.notes}</p>}{sent?.siteSafe && <p className="cq-small cq-muted">{t('siteSafe')}</p>}</section>
        {sent?.placeCheck === 'FAR' && <Alert tone="warning" title={t('farTitle')}>{t('farText')}</Alert>}{sent?.placeCheck === 'UNKNOWN' && <Alert tone="warning" title={t('noPlaceTitle')}>{t('noPlaceText')}</Alert>}
        <Reason value={reason} onChange={setReason} tried={tried} placeholder={t('repairExample')} />
      </>}
    </DecisionSheet>
  );
}

/** Keeps the page current: another official or the field worker may act while it is open. */
export function useMinute(run: () => void) {
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) run(); }, 60_000); return () => clearInterval(timer); }, [run]);
}
