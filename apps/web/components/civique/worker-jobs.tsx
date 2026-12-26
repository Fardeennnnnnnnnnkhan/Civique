'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiCamera, FiCheckCircle, FiCircle, FiClock, FiNavigation, FiPause, FiPlay, FiRotateCcw, FiSearch, FiSlash, FiTool, FiUser } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { AssetCard } from '@/components/assets/record-card';
import { useAdminUser } from '@/app/admin/admin-user';
import { Alert, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Icon, PageHeader, PriorityBadge, Progress, SkeletonList, showToast } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { incidentTitle, minutesLeft, useCategoryLabel, useLoaded, useNow } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { useOnline } from '@/lib/online';
import { useFieldJobs, withSteps } from '@/lib/worker/jobs';
import type { FieldJob, JobState, SentRepair } from '@/lib/worker/jobs';
import { addStep, dropStep, retryStep, sendWaiting, stepNow, useOutbox } from '@/lib/worker/outbox';
import type { NewStep, Step } from '@/lib/worker/outbox';
import { CitizenPhoto, Deadline } from './incident-parts';
import { HoldSheet, SendRepair } from './worker-repair';

const LOOK: Record<JobState, [Tone, IconType]> = { new: ['info', FiCircle], started: ['info', FiTool], hold: ['warning', FiPause], returned: ['warning', FiRotateCcw], stopped: ['neutral', FiSlash] };
function JobBadge({ state }: { state: JobState }) {
  const t = useTranslations('worker');
  const [tone, icon] = LOOK[state];
  return <Badge tone={tone} icon={icon}>{t(`state.${state}`)}</Badge>;
}
const titleOf = (job: { title: string | null; category: string }, label: (key: string) => string) => incidentTitle(job, label);

/** Pages of a field worker change without the network, because the address changes on the phone only. */
const go = (query = '') => window.history.pushState(null, '', `/admin/worker${query}`);
/** Without a signal the browser would leave Civique for its own error page. "Today" always works; other pages say what they need. */
function useOfflineLinks(home: boolean) {
  const t = useTranslations('worker');
  const guard = useEffectEvent((event: MouseEvent) => {
    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!link || link.target === '_blank' || link.origin !== window.location.origin || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const today = home && link.pathname === '/admin/worker';
    if (!today && navigator.onLine) return;
    event.preventDefault();
    event.stopPropagation();
    if (today) go(); else showToast(t('needsSignal'), 'danger');
  });
  useEffect(() => { const listen = (event: MouseEvent) => guard(event); document.addEventListener('click', listen, true); return () => document.removeEventListener('click', listen, true); }, []);
}
/** The main button stays at the thumb. */
const Bar = ({ children }: { children: ReactNode }) => <div className="cq-sticky sticky bottom-0"><div className="cq-stickyin">{children}</div></div>;

export function WorkerApp() {
  const user = useAdminUser();
  const t = useTranslations('worker');
  const label = useCategoryLabel();
  const online = useOnline();
  const now = useNow();
  useOfflineLinks(true);
  const { jobs, state, oldFrom, load, retry } = useFieldJobs(user.id);
  const outbox = useOutbox(user.id, load);
  const params = useSearchParams();
  const jobId = params.get('job'), view = params.has('waiting') ? 'waiting' : jobId ? (params.has('repair') ? 'repair' : 'job') : 'today';
  const heading = useRef<HTMLDivElement>(null);
  const place = `${view}:${jobId ?? ''}`, shown = useRef(place);
  /* A new page starts at its heading. */
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    heading.current?.closest('.cq-page')?.scrollTo(0, 0);
    const title = heading.current?.querySelector<HTMLElement>('h1');
    title?.setAttribute('tabindex', '-1');
    title?.focus({ preventScroll: true });
  }, [place]);

  /** Keeps the step on the phone first, then sends it. The page goes on at once either way. */
  const take = useCallback(async (step: NewStep, done: string) => {
    const key = await addStep(user.id, step);
    const sending = sendWaiting(user.id, load);
    if (step.kind === 'repair') go(navigator.onLine ? '' : '?waiting');
    await sending;
    const left = stepNow(key);
    if (!left) showToast(done); else if (left.refused) showToast(t('refusedShort'), 'danger'); else showToast(t('savedForLater'));
  }, [user.id, load, t]);

  const open = jobs.flatMap((job) => withSteps(job, outbox.steps) ?? []);
  const job = open.find((item) => item.id === jobId);
  const waitingFor = outbox.steps.some((step) => step.jobId === jobId && step.kind === 'repair');
  return (
    <div ref={heading} className="flex min-h-full flex-col">
      {view === 'today' ? <Today jobs={open} state={state} now={now} steps={outbox.steps} sending={outbox.sending} oldFrom={oldFrom} onRetry={retry} />
        : view === 'waiting' ? <Waiting steps={outbox.steps} sending={outbox.sending} safe={outbox.safe} online={online} onTry={async () => { await sendWaiting(user.id, load); if (!navigator.onLine) showToast(t('stillNoSignal'), 'danger'); }} />
        : job && view === 'repair' && job.state === 'started' ? <SendRepair key={job.id} job={job} owner={user.id} online={online} title={titleOf(job, label)} onBack={() => go(`?job=${job.id}`)} onToday={() => go()} onSend={(step) => take(step, t('repairSent'))} bar={(button) => <Bar>{button}</Bar>} />
        : job ? <Job key={job.id} job={job} now={now} waiting={outbox.steps.some((step) => step.jobId === job.id && !step.refused)} onTake={take} />
        : <div className="cq-content" data-narrow><PageHeader crumbs={[{ label: t('title'), onSelect: () => go() }]} title={t('job')} /><Card>{state === 'loading' || !outbox.ready ? <SkeletonList rows={4} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={retry} /> : <EmptyState icon={FiSearch} title={t(waitingFor ? 'waitingJob' : 'goneTitle')} action={<Button type="button" variant="secondary" onClick={() => go(waitingFor ? '?waiting' : '')}>{t(waitingFor ? 'seeWaiting' : 'title')}</Button>}>{waitingFor ? null : t('goneText')}</EmptyState>}</Card></div>}
    </div>
  );
}
function Today({ jobs, state, now, steps, sending, oldFrom, onRetry }: { jobs: FieldJob[]; state: ReturnType<typeof useFieldJobs>['state']; now: number; steps: Step[]; sending: { key: string; percent: number } | null; oldFrom: string | null; onRetry: () => void }) {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const closest = [...jobs].sort((a, b) => (minutesLeft(a, now) ?? Infinity) - (minutesLeft(b, now) ?? Infinity) || 0);
  const working = closest.filter((job) => job.state === 'started'), rest = closest.filter((job) => job.state !== 'started');
  const refused = steps.filter((step) => step.refused).length;
  const photo = sending && steps.find((step) => step.key === sending.key && step.kind === 'repair');
  const rows = (list: FieldJob[]) => <ul className="cq-list">{list.map((job) => <li key={job.id}><button type="button" className="cq-listrow" onClick={() => go(`?job=${job.id}`)}>
    <Thumb url={job.photoUrl} />
    <span className="cq-grow cq-stack" data-gap="1"><span className="cq-cardtitle">{titleOf(job, label)}</span><span className="cq-small cq-muted">{[job.ward?.name ?? incidents('noWard'), job.landmark].filter(Boolean).join('. ')}</span><span className="cq-row"><JobBadge state={job.state} /><Deadline row={job} now={now} /></span></span>
  </button></li>)}</ul>;
  return (
    <div className="cq-content cq-joblist" data-narrow>
      <PageHeader title={t('title')} note={state === 'ready' && t('note', { count: jobs.length })} />
      {photo && <Progress label={t('sendingPhoto')} value={sending.percent} />}
      {steps.length > 0 && !photo && <Alert tone={refused ? 'danger' : 'warning'} title={refused ? t('refusedTitle', { count: refused }) : t('waitingTitle', { count: steps.length })}><span className="cq-stack" data-gap="2"><span>{t(refused ? 'refusedText' : 'waitingText')}</span><span><Button type="button" size="sm" variant="secondary" onClick={() => go('?waiting')}>{t('seeWaiting')}</Button></span></span></Alert>}
      {oldFrom && <Alert tone="neutral">{t('oldList', { time: shortDateTime(oldFrom, locale) })}</Alert>}
      {state !== 'ready' ? <Card>{state === 'loading' ? <SkeletonList /> : <ErrorState kind={state} onRetry={onRetry} />}</Card>
        : !jobs.length ? <Card><EmptyState art="crew" title={t('emptyTitle')}>{t('emptyText')}</EmptyState></Card>
        : <>{working.length > 0 && <Card title={t('workingOn')} flush>{rows(working)}</Card>}{rest.length > 0 && <Card title={t('next')} flush>{rows(rest)}</Card>}</>}
    </div>
  );
}

function Thumb({ url }: { url: string | null }) {
  const [broken, setBroken] = useState(false);
  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires cannot be optimised
  return <span className="cq-photo cq-thumb" aria-hidden="true">{url && !broken ? <img src={url} alt="" onError={() => setBroken(true)} /> : <span className="grid h-14 place-items-center"><Icon as={FiCamera} /></span>}</span>;
}

function Job({ job, now, waiting, onTake }: { job: FieldJob; now: number; waiting: boolean; onTake: (step: NewStep, done: string) => Promise<void> }) {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const said = useTranslations('repair');
  const [holding, setHolding] = useState(false);
  const [saving, setSaving] = useState(false);
  const title = titleOf(job, label);
  const step = async (next: { kind: 'start' | 'resume' } | { kind: 'hold'; reason: string }, done: string) => { setSaving(true); await onTake({ ...next, jobId: job.id, title }, done); setSaving(false); };
  const main = job.state === 'new' || job.state === 'returned' ? <Button type="button" size="lg" block icon={FiPlay} isLoading={saving} onClick={() => void step({ kind: 'start' }, t('started'))}>{t(job.state === 'new' ? 'start' : 'startAgain')}</Button>
    : job.state === 'hold' ? <Button type="button" size="lg" block icon={FiPlay} isLoading={saving} onClick={() => void step({ kind: 'resume' }, t('goesOn'))}>{t('carryOn')}</Button>
    : job.state === 'started' ? <Button type="button" size="lg" block icon={FiCamera} onClick={() => go(`?job=${job.id}&repair`)}>{t('addPhoto')}</Button> : null;
  return <>
    <div className="cq-content w-full flex-1 content-start" data-narrow>
      <PageHeader crumbs={[{ label: t('title'), onSelect: () => go() }, { label: job.publicTrackingId }]} title={title} />
      <div className="cq-row"><JobBadge state={job.state} /><PriorityBadge priority={job.priority} /><Deadline row={job} now={now} /></div>
      {waiting && <Alert tone="warning">{t('stepWaiting')}</Alert>}
      {job.state === 'stopped' && <Alert tone="neutral" title={t('stoppedTitle')}>{t('stoppedText')}</Alert>}
      {job.state === 'hold' && <Alert tone="neutral" title={t('heldSince', { time: job.heldAt ? shortDateTime(job.heldAt, locale) : '' })}>{job.holdReason}</Alert>}
      {job.back && job.state !== 'hold' && <Alert tone="warning" title={t(job.back.byCitizen ? 'backCitizen' : 'backOfficial')}><span className="cq-stack" data-gap="2">{job.back.category && <span className="cq-strong">{said(`wrong.${job.back.category}`)}</span>}<span>{job.back.reason ? `“${job.back.reason}”` : t('backNoReason')}</span>{job.back.photoUrl && <CitizenPhoto url={job.back.photoUrl} />}</span></Alert>}
      <Card><div className="cq-stack p-5">
        <div className="cq-row" data-between><div className="cq-grow"><p className="cq-cardtitle">{job.landmark || job.ward?.name || incidents('noWard')}</p>{job.landmark && <p className="cq-muted">{job.ward?.name}</p>}</div><ButtonLink variant="secondary" icon={FiNavigation} href={`https://www.openstreetmap.org/directions?to=${job.latitude}%2C${job.longitude}`} target="_blank" rel="noreferrer">{t('directions')}</ButtonLink></div>
        {job.dueAt && <p className="cq-row"><Icon as={FiClock} small /><span>{t('finishBy', { date: shortDate(job.dueAt, locale) })}</span></p>}
        {job.note && <Alert tone="neutral" title={t('fromOfficer')}>{job.note}</Alert>}
      </div></Card>
      <Card title={incidents('reported')}><div className="cq-stack"><CitizenPhoto url={job.photoUrl} /><p>{job.description || incidents('noWords')}</p><dl className="cq-dl"><div><dt>{incidents('category')}</dt><dd>{label(job.category)}</dd></div><div><dt>{incidents('reports')}</dt><dd>{incidents('citizens', { count: job.reportCount })}</dd></div></dl><p className="cq-small cq-muted cq-row"><Icon as={FiUser} small />{t('noNames')}</p></div></Card>
      <AssetCard incidentId={job.id} links={false} />
      {['new', 'started', 'returned'].includes(job.state) && <div><Button type="button" variant="secondary" icon={FiPause} onClick={() => setHolding(true)}>{t('cannot')}</Button></div>}
    </div>
    {main && <Bar>{main}</Bar>}
    {holding && <HoldSheet onClose={() => setHolding(false)} onHold={(reason) => { setHolding(false); void step({ kind: 'hold', reason }, t('held')); }} />}
  </>;
}

function Waiting({ steps, sending, safe, online, onTry }: { steps: Step[]; sending: { key: string; percent: number } | null; safe: boolean; online: boolean; onTry: () => Promise<void> }) {
  const t = useTranslations('worker');
  const locale = useLocale();
  const stuck = online && steps.some((step) => step.failures >= 3 && !step.refused);
  return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={[{ label: t('title'), onSelect: () => go() }, { label: t('waitingPage') }]} title={t('waitingPage')} note={t('waitingNote')} />
      {!safe && <Alert tone="danger" title={t('notSafe')}>{t('notSafeText')}</Alert>}
      {stuck && <Alert tone="danger" title={t('stuckTitle')}>{t('stuckText')}</Alert>}
      <Card flush>{steps.length ? <ul className="cq-list">{steps.map((step) => <li key={step.key} className="cq-listrow">
        <span className="cq-grow cq-stack" data-gap="1"><span className="cq-cardtitle">{t(`step.${step.kind}`)}</span><span className="cq-small cq-muted">{t('savedAt', { title: step.title, time: shortDateTime(step.at, locale) })}</span>
          {step.refused && <><span className="cq-small" style={{ color: 'var(--cf-danger)' }}>{t(step.refused === 'moved' ? 'refusedMoved' : 'refusedOther')}</span><span className="cq-row"><Button type="button" size="sm" variant="secondary" onClick={() => void retryStep(step.key).then(onTry)}>{t('tryAgain')}</Button><Button type="button" size="sm" variant="ghost" onClick={() => void dropStep(step.key)}>{t('remove')}</Button></span></>}
          {sending?.key === step.key && step.kind === 'repair' && <Progress label={t('sendingPhoto')} value={sending.percent} />}</span>
      </li>)}</ul> : <EmptyState icon={FiCheckCircle} title={t('allSent')}>{t('allSentText')}</EmptyState>}</Card>
      {steps.some((step) => !step.refused) && <div><Button type="button" variant="secondary" icon={FiRotateCcw} isLoading={Boolean(sending)} onClick={() => void onTry()}>{t('tryNow')}</Button></div>}
    </div>
  );
}

const RESULT: Record<SentRepair['result'], [Tone, IconType]> = { checking: ['warning', FiSearch], waiting: ['info', FiClock], fixed: ['success', FiCheckCircle], back: ['warning', FiRotateCcw] };
export function WorkerHistory() {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  useOfflineLinks(false);
  const { data, state, reload } = useLoaded<{ repairs: SentRepair[] }>('/work-orders/sent');
  return (
    <div className="cq-content" data-narrow>
      <PageHeader title={t('historyTitle')} note={t('historyNote')} />
      <Card flush>{state === 'loading' ? <SkeletonList /> : state !== 'ready' ? <ErrorState kind={state} onRetry={reload} /> : !data?.repairs.length ? <EmptyState icon={FiClock} title={t('emptyHistory')}>{t('emptyHistoryText')}</EmptyState>
        : <ul className="cq-list" tabIndex={0} aria-label={t('historyTitle')}>{data.repairs.map((repair) => { const [tone, icon] = RESULT[repair.result]; return <li key={repair.id} className="cq-listrow"><Thumb url={repair.photoUrl} /><span className="cq-grow cq-stack" data-gap="1">
          <span className="cq-cardtitle">{incidentTitle({ title: repair.title, category: repair.incident.category }, label)}</span><span className="cq-small cq-muted">{[repair.incident.ward?.name ?? incidents('noWard'), shortDate(repair.submittedAt, locale), repair.incident.publicTrackingId].join(', ')}</span>
          <span><Badge tone={tone} icon={icon}>{t(`result.${repair.result}`)}</Badge></span>{repair.reason && <span className="cq-small">“{repair.reason}”</span>}<span className="cq-small cq-muted">{t('youWrote', { note: repair.notes })}</span></span></li>; })}</ul>}</Card>
    </div>
  );
}
