'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiArrowUpCircle, FiCalendar, FiCamera, FiCheck, FiCheckCircle, FiClock, FiCopy, FiCornerUpRight, FiDownload, FiInbox, FiInfo, FiMapPin, FiMoreHorizontal, FiPause, FiPlay, FiRotateCcw, FiSearch, FiSlash, FiTag, FiTool, FiTrendingUp, FiUserCheck } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import type { ShellUser } from '@/app/components/Shell';
import { Alert, Badge, Button, ButtonLink, Card, DropdownMenu, EmptyState, IconButton, PageHeader, PriorityBadge, StatusBadge, Tabs, Timeline, showToast } from '@/components/ui';
import type { TimelineItem } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { ALLOWED, NEXT, REACHED, stateOf } from '@/lib/incident-record';
import type { Decision, IncidentRecord, RecordState, TimelineEvent } from '@/lib/incident-record';
import { incidentTitle, isClosed, personName, useCategoryLabel, useNow, useSpan, workChanged } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { AssetCard } from '@/components/assets/record-card';
import { OtherNumbers } from '@/components/connections/other-numbers';
import { CitizenPhoto, Deadline, PhotoAdvice } from './incident-parts';
import { JobSheet, PrioritySheet, RouteSheet, TypeSheet } from './incident-sheets';
import { PairMap } from './pair-map';
import { PauseSheet, resumeDeadline } from './pause-sheet';
import { ReasonDialog } from './reason-dialog';

const READS_AUDIT = ['COMMISSIONER', 'CITY_ADMIN', 'SUPER_ADMIN'];
const NEXT_ICON: Partial<Record<Decision, IconType>> = { type: FiTag, accept: FiCheck, job: FiUserCheck, repair: FiCamera, close: FiCheckCircle };
/** A reason a person wrote. Rules and the AI store short codes in the same place. */
const written = (event?: TimelineEvent) => { const text = event?.metadata?.notes || event?.metadata?.reason || ''; return /^([A-Z0-9_]+(:|$)|Matched |No active routing)/.test(text) ? '' : text; };

export function IncidentRecordView({ row, user, stale, onChanged }: { row: IncidentRecord; user: ShellUser; stale: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('record');
  const incidents = useTranslations('incidents');
  const deadlines = useTranslations('deadlines');
  const label = useCategoryLabel();
  const locale = useLocale();
  const now = useNow();
  const [open, setOpen] = useState<Decision | 'pause' | ''>('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  // One key per opened page, so rejecting twice cannot run twice.
  const [key] = useState(() => crypto.randomUUID());
  const state = stateOf(row, now);
  const first = row.reports.at(-1);
  const title = incidentTitle({ title: first?.title, category: row.category }, label);
  const name = personName(row.assignee?.email) || t('someone');
  const last = (...types: string[]) => [...row.timeline].reverse().find((event) => types.includes(event.eventType));

  const done = (message: string) => { setOpen(''); setProblem(''); showToast(message); workChanged(); void onChanged(); };
  const post = (command: string, body: Record<string, unknown> = {}) => apiFetch(`/incidents/${row.id}/${command}`, { method: 'POST', body: JSON.stringify(body) });
  const atOnce = async (command: string, message: string) => {
    setSaving(true);
    setProblem('');
    // Someone else may have been faster. The page then shows what they did.
    try { await post(command); done(message); } catch (error) { setProblem((error as Error).message); void onChanged(); } finally { setSaving(false); }
  };
  const run = (decision: Decision) => decision === 'accept' ? void atOnce('acknowledge', t('accepted')) : decision === 'resume' ? void atOnce('resume', t('resumed')) : setOpen(decision);
  const next = row.mayDecide ? NEXT[state] : undefined;
  const may = (decision: keyof typeof ALLOWED) => ALLOWED[decision].includes(state);
  const holding = ['assigned', 'repairing', 'hold'].includes(state);

  const line = (): string => {
    const reason = (event?: TimelineEvent) => written(event);
    switch (state) {
      case 'review': return first?.analysis?.category ? t('line.reviewAi', { type: label(first.analysis.category) }) : t('line.review');
      case 'open': return t('line.open', { type: label(row.category) });
      case 'accepted': return row.department ? t('line.accepted', { department: row.department.name }) : t('line.acceptedNoDepartment');
      case 'assigned': return t('line.assigned', { name });
      case 'repairing': return row.job?.startedAt ? t('line.repairing', { name, time: shortDateTime(row.job.startedAt, locale) }) : t('line.assigned', { name });
      case 'hold': return t('line.hold', { time: shortDateTime(row.job!.heldAt!, locale), reason: row.job!.holdReason ?? '' });
      case 'evidence': return t('line.evidence', { name });
      case 'citizen': return row.citizenConfirmationDeadline ? t('line.citizen', { time: shortDateTime(row.citizenConfirmationDeadline, locale) }) : t('line.citizenOpen');
      case 'disputed': { const event = last('CITIZEN_DISPUTED', 'INCIDENT_REOPENED'); const why = reason(event); return t(event?.actorRole === 'CITIZEN' ? why ? 'line.disputedWhy' : 'line.disputed' : why ? 'line.sentBackWhy' : 'line.sentBack', { reason: why }); }
      case 'resolved': return row.appealUntil && new Date(row.appealUntil).getTime() > now ? t('line.resolved', { date: shortDate(row.resolvedAt!, locale), until: shortDate(row.appealUntil, locale) }) : t('line.resolvedFinal', { date: row.resolvedAt ? shortDate(row.resolvedAt, locale) : '' });
      case 'rejected': { const why = reason(last('REPORT_CLOSED')); return t(why ? 'line.rejectedWhy' : 'line.rejected', { reason: why }); }
      default: return t(`line.${state}`);
    }
  };

  const copy = () => void navigator.clipboard.writeText(row.publicTrackingId).then(() => showToast(incidents('copied', { id: row.publicTrackingId })), () => showToast(incidents('copyFailed', { id: row.publicTrackingId }), 'danger'));
  const common = { row, subject: title, onClose: () => setOpen(''), onDone: done };
  return (
    <div className="cq-content">
      <PageHeader crumbs={[{ label: incidents('title'), href: '/admin/incidents' }, { label: row.publicTrackingId }]} title={title} actions={<>
        {next === 'repair' && <ButtonLink icon={FiCamera} href={`/admin/incidents/${row.id}/repair`}>{t('next.repair')}</ButtonLink>}
        {next && next !== 'repair' && <Button type="button" icon={state === 'hold' ? FiCalendar : NEXT_ICON[next]} isLoading={saving} onClick={() => run(next)}>{t(state === 'hold' ? 'next.plan' : `next.${next as 'type' | 'accept' | 'job' | 'close'}`)}</Button>}
        <DropdownMenu label={t('more')} trigger={<IconButton type="button" bordered icon={FiMoreHorizontal} label={t('more')} />} items={[
          ...(row.mayDecide && !isClosed(row) ? [
            { icon: FiTag, label: t('changeType'), disabled: !may('type'), onSelect: () => setOpen('type') },
            { icon: FiCornerUpRight, label: t('changeDepartment'), disabled: !may('route'), onSelect: () => setOpen('route') },
            { icon: FiTrendingUp, label: t('seePriority'), onSelect: () => setOpen('priority') },
            { icon: FiUserCheck, label: t(holding ? 'planOrPerson' : 'assignWorker'), disabled: !may('job'), onSelect: () => setOpen('job') },
          ] : []),
          ...(row.mayDecide && holding ? [state === 'hold' ? { icon: FiPlay, label: t('resume'), onSelect: () => run('resume') } : { icon: FiPause, label: t('hold'), onSelect: () => setOpen('hold') }] : []),
          ...(row.mayDecide && !isClosed(row) ? ['-' as const, { icon: FiSlash, label: incidents('reject'), destructive: true, disabled: !may('reject'), onSelect: () => setOpen('reject') }, '-' as const] : []),
          ...(row.mayPause && !isClosed(row) && state !== 'citizen' && state !== 'noAnswer' ? [row.deadlinePause ? { icon: FiPlay, label: deadlines('resume'), onSelect: () => void resumeDeadline(row.id, deadlines('resumedDone')).then(() => onChanged(), (error: Error) => setProblem(error.message)) } : { icon: FiClock, label: deadlines('pause'), disabled: !row.slaDeadline, onSelect: () => setOpen('pause') }] : []),
          { icon: FiCopy, label: incidents('copy'), onSelect: copy },
          { icon: FiRotateCcw, label: t('refresh'), onSelect: () => void onChanged() },
        ]} />
      </>} />
      <div className="cq-stack" data-gap="3">
        <div className="cq-row"><StatusBadge status={row.status} />{state === 'hold' && <Badge tone="warning" icon={FiPause}>{t('onHold')}</Badge>}<PriorityBadge priority={row.priority} />{!isClosed(row) && <Deadline row={row} now={now} />}</div>
        <p className="cq-stateline">{line()}</p>
      </div>
      {problem && <Alert tone="danger">{problem}</Alert>}
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {row.deadlinePause && <Alert tone="neutral" title={row.deadlinePause.until ? deadlines('pausedUntil', { date: shortDate(row.deadlinePause.until, locale) }) : deadlines('tab.paused')}>{row.deadlinePause.reason && `“${row.deadlinePause.reason}”`}</Alert>}
      {!row.mayDecide && !isClosed(row) && <Alert tone="neutral" title={t('notYours')}>{row.triageOwner?.email ? t('notYoursOwner', { name: personName(row.triageOwner.email) }) : t('notYoursText')}</Alert>}
      {state === 'duplicate' && <Alert tone="neutral" title={incidents('duplicateTitle')}><span className="cq-stack" data-gap="2"><span>{incidents('duplicateText')}</span><span><ButtonLink size="sm" variant="secondary" href={`/admin/duplicates?id=${encodeURIComponent(row.publicTrackingId)}`}>{incidents('duplicateOpen')}</ButtonLink></span></span></Alert>}
      <RecordTabs row={row} state={state} audit={READS_AUDIT.includes(user.role)} />

      {open === 'type' && <TypeSheet {...common} first={first} />}
      {open === 'route' && <RouteSheet {...common} />}
      {open === 'priority' && <PrioritySheet {...common} />}
      {open === 'job' && <JobSheet row={row} subject={title} onClose={() => setOpen('')} onDone={() => { setOpen(''); setProblem(''); void onChanged(); }} />}
      {open === 'pause' && <PauseSheet id={row.id} subject={title} onClose={() => setOpen('')} onDone={() => { setOpen(''); void onChanged(); }} />}
      {open === 'hold' && <ReasonDialog title={t('holdTitle')} description={t('holdText')} label={t('holdWhy')} hint={t('kept')} placeholder={t('holdExample')} confirm={t('hold')} onClose={() => setOpen('')} onConfirm={async (reason) => { await post('hold', { reason }); done(t('held')); }} />}
      {open === 'reject' && <ReasonDialog destructive title={incidents('rejectTitle')} description={incidents('rejectText', { count: row.reportCount })} label={incidents('rejectLabel')} hint={incidents('rejectHint')} placeholder={incidents('rejectExample')} confirm={incidents('reject')} onClose={() => setOpen('')} onConfirm={async (reason) => { await post('transition', { to: 'REJECTED', reason, idempotencyKey: `reject:${key}` }); done(incidents('rejected')); }} />}
      {open === 'close' && <ReasonDialog title={incidents('closeTitle')} description={incidents('closeText')} label={incidents('closeLabel')} hint={incidents('keptHint')} confirm={incidents('closeConfirm')} onClose={() => setOpen('')} onConfirm={async (reason) => { await post('administrative-close', { reason }); done(incidents('closedUnanswered')); }} />}
    </div>
  );
}

const TABS = ['overview', 'evidence', 'work', 'history'] as const;
function RecordTabs({ row, state, audit }: { row: IncidentRecord; state: RecordState; audit: boolean }) {
  const t = useTranslations('record');
  const [tab, setTab] = useState<(typeof TABS)[number]>('overview');
  return <>
    <Tabs label={t('sections')} value={tab} onChange={(id) => setTab(TABS.find((item) => item === id) ?? 'overview')} items={TABS.map((id) => ({ id, label: t(`tab.${id}`) }))} />
    {tab === 'overview' && <Overview row={row} state={state} />}
    {tab === 'evidence' && <Evidence row={row} />}
    {tab === 'work' && <Work row={row} />}
    {tab === 'history' && <History row={row} audit={audit} />}
  </>;
}

function Overview({ row, state }: { row: IncidentRecord; state: RecordState }) {
  const t = useTranslations('record');
  const incidents = useTranslations('incidents');
  const urgency = useTranslations('priority');
  const label = useCategoryLabel();
  const locale = useLocale();
  const reports = [...row.reports].reverse();
  const first = reports[0];
  const nobody = incidents('nobody');
  const facts: Array<[string, string]> = [
    [t('type'), state === 'review' ? t('typeUnconfirmed', { type: label(row.category) }) : label(row.category)],
    [t('department'), row.department?.name ?? t('noDepartment')],
    [t('place'), [row.ward?.name ?? incidents('noWard'), first?.landmark].filter(Boolean).join(', ')],
    [incidents('spot'), `${row.latitude.toFixed(5)}, ${row.longitude.toFixed(5)}`],
    [incidents('reports'), incidents('citizens', { count: row.reportCount })],
    [t('sentBy'), first ? t(first.fromAccount ? 'account' : 'guest') : ''],
    [t('responsible'), personName(row.triageOwner?.email) || nobody],
    [incidents('worker'), personName(row.assignee?.email) || nobody],
  ];
  if (first?.severity) facts.push([t('urgency'), urgency(first.severity as 'LOW')]);
  const reached = REACHED[state];
  const details = [
    first && shortDateTime(first.createdAt, locale), label(row.category), row.department?.name, personName(row.assignee?.email), row.job?.completedAt && shortDateTime(row.job.completedAt, locale), undefined, undefined,
  ];
  const icons = [FiInbox, FiTag, FiCheck, FiUserCheck, FiTool, FiSearch, FiCheckCircle];
  const steps: TimelineItem[] = (['reported', 'type', 'accepted', 'assigned', 'repair', 'checked', 'answer'] as const).map((step, index) => {
    const past = index < reached;
    return { title: t(`step.${step}`), detail: past ? details[index] || undefined : undefined, icon: past ? FiCheck : icons[index], state: past ? undefined : index === reached && !isClosed(row) ? 'current' : 'next' };
  });
  return (
    <div className="cq-two">
      <Card title={incidents('reported')}>
        <div className="cq-stack" data-gap="6">
          <p className="max-w-[65ch]">{first?.description || incidents('noWords')}</p>
          <CitizenPhoto url={first?.photoUrl} />
          <dl className="cq-dl">{facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
            {(Array.isArray(first?.followUpAnswers) ? first.followUpAnswers : []).map((item) => <div key={item.id}><dt>{item.question}</dt><dd>{item.answer}</dd></div>)}</dl>
          <PhotoAdvice analysis={first?.analysis ?? null} />
          <PairMap first={row} label={t('map')} />
          {reports.length > 1 && <section className="cq-stack" data-gap="3"><h3 className="cq-cardtitle">{incidents('alsoReported')}</h3><ul className="cq-stack" data-gap="3">{reports.slice(1).map((report) => <li key={report.id}><span className="cq-strong block">{report.title}</span>{report.description && <span className="block">{report.description}</span>}<span className="cq-small cq-muted">{[shortDateTime(report.createdAt, locale), report.landmark].filter(Boolean).join(', ')}</span></li>)}</ul></section>}
        </div>
      </Card>
      <div className="cq-stack" data-gap="6"><Card title={t('progress')}><Timeline items={steps} /></Card><AssetCard incidentId={row.id} /><OtherNumbers incidentId={row.id} /></div>
    </div>
  );
}

function Evidence({ row }: { row: IncidentRecord }) {
  const t = useTranslations('record');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const reports = [...row.reports].reverse();
  const said = useTranslations('repair');
  const sent = row.resolutionSubmissions[0];
  const { answer } = row;
  return (
    <div className="cq-pair">
      <Card title={t('before')} description={reports[0] && shortDateTime(reports[0].createdAt, locale)}><div className="cq-stack">{reports.map((report, index) => <figure key={report.id} className="cq-stack" data-gap="1"><CitizenPhoto url={report.photoUrl} />{index > 0 && <figcaption className="cq-small cq-muted">{shortDateTime(report.createdAt, locale)}</figcaption>}</figure>)}</div></Card>
      <Card title={t('after')} description={sent && `${shortDateTime(sent.submittedAt, locale)}, ${sent.metersAway === null ? t('placeUnknown') : t('away', { meters: sent.metersAway })}`}>
        {sent ? <div className="cq-stack">{[...row.afterPhotoUrls].reverse().map((url) => <CitizenPhoto key={url} url={url} alt={t('afterAlt')} />)}{!row.afterPhotoUrls.length && <p className="cq-muted">{incidents('noPhoto')}</p>}<p>{sent.notes || t('noNote')}</p><div><ButtonLink variant="secondary" icon={FiCamera} href={`/admin/incidents/${row.id}/repair`}>{t('comparePhotos')}</ButtonLink></div></div>
          : <EmptyState icon={FiCamera} title={t('noRepairPhoto')}>{t('noRepairPhotoText')}</EmptyState>}
      </Card>
      {answer && answer.kind !== 'CONFIRM' && <Card title={t('citizenSays')} description={shortDateTime(answer.at, locale)}><div className="cq-stack">{answer.category && <p className="cq-strong">{said(`wrong.${answer.category}`)}</p>}<p>“{answer.words}”</p>{answer.photoUrl && <CitizenPhoto url={answer.photoUrl} />}</div></Card>}
    </div>
  );
}

function Work({ row }: { row: IncidentRecord }) {
  const t = useTranslations('record');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const span = useSpan();
  const { job } = row;
  if (!job || !row.assignee) return <Card title={t('tab.work')}><EmptyState icon={FiTool} title={t('noJob')}>{t('noJobText')}</EmptyState></Card>;
  const held = job.heldAt ? t('heldSince', { time: shortDateTime(job.heldAt, locale) }) : job.heldSeconds ? span(job.heldSeconds / 60) : t('none');
  const facts: Array<[string, string]> = [
    [incidents('worker'), personName(row.assignee.email)], [t('finishBy'), job.dueAt ? shortDate(job.dueAt, locale) : t('noDate')],
    [t('step.assigned'), shortDateTime(job.assignedAt, locale)], [t('startedAt'), job.startedAt ? shortDateTime(job.startedAt, locale) : t('notYet')],
    [t('finishedAt'), job.completedAt ? shortDateTime(job.completedAt, locale) : t('notYet')], [t('timeHeld'), held],
  ];
  if (job.holdReason) facts.push([t('holdWhy'), job.holdReason]);
  if (job.note) facts.push([t('note'), job.note]);
  return <Card title={t('tab.work')}><dl className="cq-dl">{facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl></Card>;
}

const EVENT_ICON: Record<string, IconType> = {
  REPORT_RECEIVED: FiInbox, WARD_OWNER_ASSIGNED: FiUserCheck, CLASSIFICATION_ACCEPTED: FiTag, INCIDENT_ACKNOWLEDGED: FiCheck, WARD_CHANGED: FiMapPin, DEPARTMENT_ROUTED: FiCornerUpRight, WORKER_ASSIGNED: FiUserCheck, WORK_PLAN_CHANGED: FiCalendar, WORK_STARTED: FiPlay, WORK_ON_HOLD: FiPause, WORK_RESUMED: FiPlay,
  RESOLUTION_SUBMITTED: FiCamera, AWAITING_CITIZEN_CONFIRMATION: FiCheck, CITIZEN_CONFIRMED: FiCheckCircle, CITIZEN_DISPUTED: FiRotateCcw, INCIDENT_REOPENED: FiRotateCcw, REPORT_CLOSED: FiSlash, REPORT_JOINED: FiCopy, REPORT_SEPARATED: FiCopy, PRIORITY_CHANGED: FiTrendingUp, PRIORITY_RETURNED: FiTrendingUp, SLA_ESCALATED: FiArrowUpCircle, DEADLINE_WARNED: FiClock, DEADLINE_PASSED: FiArrowUpCircle, DEADLINE_LATE: FiArrowUpCircle, DEADLINE_VERY_LATE: FiArrowUpCircle, DEADLINE_PAUSED: FiPause, DEADLINE_RESUMED: FiPlay,
};
const EVENTS = ['REPORT_RECEIVED', 'WARD_CHANGED', 'WARD_OWNER_ASSIGNED', 'WARD_OWNER_UNASSIGNED', 'AI_REVIEW_REQUIRED', 'CLASSIFICATION_ACCEPTED', 'INCIDENT_ACKNOWLEDGED', 'DEPARTMENT_ROUTED', 'WORKER_ASSIGNED', 'WORK_PLAN_CHANGED', 'WORK_STARTED', 'WORK_ON_HOLD', 'WORK_RESUMED', 'RESOLUTION_SUBMITTED', 'VERIFICATION_REVIEW_REQUIRED', 'AWAITING_CITIZEN_CONFIRMATION', 'CITIZEN_CONFIRMED', 'CITIZEN_DISPUTED', 'INCIDENT_REOPENED', 'REPORT_CLOSED', 'REPORT_JOINED', 'REPORT_SEPARATED', 'PRIORITY_CHANGED', 'PRIORITY_RETURNED', 'SLA_WARNING', 'SLA_ESCALATED', 'DEADLINE_WARNED', 'DEADLINE_PASSED', 'DEADLINE_LATE', 'DEADLINE_VERY_LATE', 'DEADLINE_PAUSED', 'DEADLINE_RESUMED'] as const;
type Integrity = { valid: boolean; checked: number };

function History({ row, audit }: { row: IncidentRecord; audit: boolean }) {
  const t = useTranslations('record');
  const roles = useTranslations('role');
  const priority = useTranslations('priority');
  const label = useCategoryLabel();
  const locale = useLocale();
  const [chain, setChain] = useState<{ integrity: Integrity; at: string } | null>(null);
  const [busy, setBusy] = useState<'check' | 'export' | ''>('');
  const [problem, setProblem] = useState('');
  const work = async (which: 'check' | 'export', run: () => Promise<void>) => { setBusy(which); setProblem(''); try { await run(); } catch (error) { setProblem((error as Error).message); } finally { setBusy(''); } };
  const check = () => work('check', async () => { const data = await apiFetch<{ integrity: Integrity }>(`/incidents/${row.id}/audit/integrity`); setChain({ integrity: data.integrity, at: new Date().toISOString() }); });
  const download = () => work('export', async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await apiFetch(`/incidents/${row.id}/audit/export`), null, 2)], { type: 'application/json' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `civique-${row.publicTrackingId}-audit.json` });
    link.click();
    URL.revokeObjectURL(url);
  });
  const items = [...row.timeline].reverse().map((event): TimelineItem => {
    const known = EVENTS.find((item) => item === event.eventType);
    const { metadata } = event;
    const about = [
      event.eventType === 'CLASSIFICATION_ACCEPTED' && metadata?.category && label(metadata.category), event.eventType === 'DEPARTMENT_ROUTED' && metadata?.departmentName,
      event.workerEmail && personName(event.workerEmail), metadata?.toldRole && roles(metadata.toldRole as 'WARD_OFFICER'), !event.eventType.startsWith('DEADLINE_') && metadata?.dueAt && t('finishByDate', { date: shortDate(metadata.dueAt, locale) }), metadata?.level && priority(metadata.level as 'LOW'), metadata?.until && t('untilDate', { date: shortDate(metadata.until, locale) }),
    ].filter(Boolean).join(', ');
    const who = event.actorRole && !event.eventType.startsWith('WARD_OWNER_') ? event.actorRole === 'CITIZEN' ? t('citizen') : roles(event.actorRole as 'WARD_OFFICER') : t('system');
    const why = written(event);
    return { title: `${known ? t(`event.${metadata?.administrative ? 'CLOSED_UNANSWERED' : known}`) : event.eventType.replaceAll('_', ' ').toLowerCase()}${about ? `: ${about}` : ''}`, detail: why ? `${who}: “${why}”` : who, time: shortDateTime(event.createdAt, locale), icon: EVENT_ICON[event.eventType] ?? FiInfo };
  });
  return (
    <Card title={t('tab.history')} description={t('historyText')} action={audit && <span className="cq-row"><Button type="button" size="sm" variant="secondary" isLoading={busy === 'check'} onClick={check}>{t('checkChain')}</Button><Button type="button" size="sm" variant="ghost" icon={FiDownload} isLoading={busy === 'export'} onClick={download}>{t('exportChain')}</Button></span>}>
      <div className="cq-stack" data-gap="6">
        {problem && <Alert tone="danger">{problem}</Alert>}
        {chain && <Alert tone={chain.integrity.valid ? 'success' : 'danger'} title={t(chain.integrity.valid ? 'chainGood' : 'chainBad')}>{t(chain.integrity.valid ? 'chainGoodText' : 'chainBadText', { count: chain.integrity.checked, time: shortDateTime(chain.at, locale) })}</Alert>}
        {items.length ? <Timeline items={items} /> : <EmptyState title={t('noHistory')} />}
      </div>
    </Card>
  );
}
