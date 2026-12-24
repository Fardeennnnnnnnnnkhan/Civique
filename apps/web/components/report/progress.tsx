'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertTriangle, FiArrowUpCircle, FiCamera, FiCheck, FiCheckCircle, FiCheckSquare, FiClock, FiCopy, FiEye, FiImage, FiInbox, FiLock, FiRotateCcw, FiSearch, FiSlash, FiTool, FiUserCheck } from 'react-icons/fi';
import { Alert, Badge, Breadcrumb, Button, ButtonLink, Card, Dialog, EmptyState, FormField, Icon, Skeleton, Tabs, Textarea, Timeline, showToast } from '@/components/ui';
import type { TimelineItem, Tone } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useCategoryLabel } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { newKey } from '@/lib/report/draft';
import type { ReportProgress, Stage } from '@/lib/report/progress';

const LOOK: Record<Stage, [Tone, IconType]> = {
  review: ['neutral', FiEye], accepted: ['info', FiCheck], assigned: ['info', FiUserCheck], repairing: ['info', FiTool], late: ['danger', FiAlertTriangle], lateEscalated: ['danger', FiAlertTriangle], escalated: ['warning', FiArrowUpCircle],
  checking: ['warning', FiSearch], confirm: ['warning', FiClock], fixed: ['success', FiCheckCircle], reopened: ['warning', FiRotateCcw], rejected: ['neutral', FiSlash], duplicate: ['neutral', FiCopy],
};
/** The state of a report in the words of the person who sent it. */
export function StageBadge({ stage, guest }: { stage: Stage; guest?: boolean }) {
  const t = useTranslations('progress');
  const [tone, icon] = LOOK[stage];
  return <Badge tone={guest && stage === 'confirm' ? 'info' : tone} icon={icon}>{t(`badge.${guest && stage === 'confirm' ? 'confirmGuest' : stage}`)}</Badge>;
}

/** Reads again when the person comes back to the tab, so an open page does not go stale. */
export function useReloadOnReturn(reload: () => void) {
  useEffect(() => {
    const onChange = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [reload]);
}

export function ReportSkeleton() {
  const t = useTranslations('common');
  return <div className="cq-content" role="status" aria-label={t('loading')}><div className="cq-stack"><Skeleton width="30%" /><Skeleton width="70%" height={32} /><Skeleton width="45%" /></div><Card><div className="cq-stack">{[60, 80, 50, 70].map((width) => <Skeleton key={width} width={`${width}%`} />)}</div></Card></div>;
}

function Photo({ title, alt, url, empty }: { title: string; alt: string; url: string | null; empty: ReactNode }) {
  const [failed, setFailed] = useState(false);
  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires cannot be optimised
  return <Card title={title}>{url && !failed ? <a href={url} target="_blank" rel="noreferrer" className="cq-photo"><img src={url} alt={alt} onError={() => setFailed(true)} /></a> : empty}</Card>;
}

/** One report: a plain sentence, then the steps. Used by guests and account holders alike. */
export function ReportView({ report, guest, back, aside, onChanged }: { report: ReportProgress; guest?: boolean; back: { label: string; href: string }; aside?: ReactNode; onChanged?: () => void }) {
  const t = useTranslations('progress');
  const locale = useLocale();
  const category = useCategoryLabel();
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get('tab') === 'evidence' ? 'evidence' : 'progress'));
  const { stage, steps, updates, targetDate, answerBy } = report;
  const late = stage === 'late' || stage === 'lateEscalated';
  const time = (iso: string) => shortDateTime(iso, locale);
  const sentence = stage === 'fixed' ? ({ you: 'fixedYou', reporter: 'fixedReporter', official: 'fixedOfficial' } as const)[report.fixedBy ?? 'official'] : stage === 'confirm' && guest ? 'confirmGuest' : stage;

  const icons = { received: FiInbox, checked: FiEye, assigned: FiUserCheck, repair: FiTool, confirm: FiCheckCircle };
  const timeline: TimelineItem[] = steps.map(({ key, state, at }) => {
    const started = key === 'repair' && state === 'current' && at;
    const title = key === 'checked' && stage === 'rejected' ? 'closed'
      : key === 'repair' ? (state === 'done' ? 'repaired' : started ? 'repairing' : 'repair')
      : key === 'confirm' ? (stage === 'fixed' && report.fixedBy === 'official' ? 'confirmOfficial' : guest || report.fixedBy === 'reporter' ? 'confirmGuest' : 'confirm') : key;
    const details = [
      started ? t('started', { date: time(at) }) : state === 'done' && at ? time(at) : '',
      key === 'repair' && state !== 'done' && targetDate ? t(late ? 'wasExpected' : 'expected', { date: shortDate(targetDate, locale) }) : '',
      key === 'confirm' && state !== 'done' && !guest ? t('weAsk') : '',
    ].filter(Boolean);
    return { title: t(`step.${title}`), time: details.join('. ') || undefined, icon: state === 'done' ? FiCheck : icons[key], state: state === 'done' ? undefined : state };
  });

  return (
    <div className="cq-content">
      <div className="cq-stack" data-gap="3">
        <Breadcrumb items={[back, { label: report.trackingId ?? '' }]} />
        <h1 className="cq-lead">{t(`sentence.${sentence}`)}</h1>
        <div className="cq-row"><StageBadge stage={stage} guest={guest} /><span className="cq-muted">{report.ward ? t('typeAndWard', { type: category(report.category), ward: report.ward }) : category(report.category)}</span></div>
        {report.canAnswer && <div className="cq-row mt-1.5"><Button type="button" size="lg" icon={FiCheckSquare} onClick={() => setTab('evidence')}>{t('check')}</Button>{answerBy && <span className="cq-small cq-muted">{t('answerBy', { date: time(answerBy) })}</span>}</div>}
        {guest && stage === 'confirm' && answerBy && <p className="cq-muted">{t('guestConfirm', { date: time(answerBy) })}</p>}
        {stage === 'rejected' && <div className="cq-row mt-1.5"><ButtonLink href="/report">{t('newReport')}</ButtonLink></div>}
      </div>
      {stage === 'rejected' && <Alert tone="neutral" title={t('whyClosed')}>{report.closedReason ? `“${report.closedReason}”` : t('noReason')}</Alert>}
      {late && targetDate && <Alert tone="warning" title={t('lateTitle', { date: shortDate(targetDate, locale) })}>{t('lateText')}</Alert>}
      <Tabs label={t('tabs')} value={tab} onChange={setTab} items={[{ id: 'progress', label: t('tabProgress') }, { id: 'evidence', label: t('tabEvidence') }, { id: 'updates', label: t('tabUpdates'), count: updates.length }]} />
      <div className="cq-two">
        <div className="cq-stack">
          {tab === 'progress' && <Card title={t('tabProgress')}><Timeline items={timeline} /></Card>}
          {tab === 'evidence' && <>
            {report.canAnswer && report.incidentId && <Answer incidentId={report.incidentId} onDone={onChanged} />}
            <div className="cq-pair">
              <Photo title={t('yourPhoto')} alt={t('yourPhotoAlt')} url={report.photoUrl} empty={<EmptyState icon={FiImage} title={t('photoMissing')}>{t('photoMissingText')}</EmptyState>} />
              <Photo key={report.repairPhotoUrl ? 'repaired' : 'waiting'} title={t('after')} alt={t('afterAlt')} url={report.repairPhotoUrl} empty={stage === 'confirm' || stage === 'fixed' ? <EmptyState icon={FiImage} title={t('photoMissing')}>{t('photoMissingText')}</EmptyState> : <EmptyState icon={FiCamera} title={t('notYet')}>{t('notYetText')}</EmptyState>} />
            </div>
            {report.canAppeal && report.incidentId && <Appeal incidentId={report.incidentId} onDone={onChanged} />}
          </>}
          {tab === 'updates' && <Card title={t('updatesTitle')}><ul>{updates.map((update, index) => { const key = `update.${update.type}` as 'update.REPORT_RECEIVED'; return t.has(key) && <li key={index} className="cq-linkrow"><span className="cq-grow cq-strong">{t(key)}</span><time dateTime={update.at} className="cq-small cq-muted">{time(update.at)}</time></li>; })}</ul></Card>}
        </div>
        <Card title={t('yourReport')}><div className="cq-stack">
          {(report.description || report.title) && <p className="break-words">“{report.description || report.title}”</p>}
          <dl className="cq-dl">
            <div><dt>{t('sent')}</dt><dd>{time(report.sentAt)}</dd></div>
            <div><dt>{t('place')}</dt><dd>{[report.landmark, report.ward].filter(Boolean).join(', ')}</dd></div>
            <div><dt>{t('reportedBy')}</dt><dd>{t('people', { count: report.reportCount })}</dd></div>
            <div><dt>{t('handledBy')}</dt><dd>{report.department ?? t('notDecided')}</dd></div>
          </dl>
          {report.joinedTrackingId && <p className="cq-small cq-muted">{t('joined', { number: report.joinedTrackingId })}</p>}
          <p className="cq-small cq-muted flex items-center gap-1.5"><Icon as={FiLock} small />{t('private')}</p>
          {aside}
        </div></Card>
      </div>
    </div>
  );
}

/** Closing or reopening after a repair. Module 8 redesigns this step. */
function Answer({ incidentId, onDone }: { incidentId: string; onDone?: () => void }) {
  const t = useTranslations('progress');
  const [asking, setAsking] = useState<'yes' | 'no' | null>(null), [busy, setBusy] = useState(false);
  const send = async (action: 'CONFIRM' | 'DISPUTE', notes = '') => {
    setBusy(true);
    try {
      await apiFetch(`/incidents/${incidentId}/confirm-resolution`, { method: 'POST', body: JSON.stringify({ action, notes, idempotencyKey: newKey() }) });
      showToast(t(action === 'CONFIRM' ? 'thanksYes' : 'thanksNo'));
      setAsking(null);
      onDone?.();
    } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(false); }
  };
  return <Card title={t('isFixed')} description={t('isFixedText')}>
    <div className="cq-row"><Button type="button" onClick={() => setAsking('yes')}>{t('yes')}</Button><Button type="button" variant="secondary" onClick={() => setAsking('no')}>{t('no')}</Button></div>
    <Dialog open={asking === 'yes'} title={t('isFixed')} description={t('yesText')} onClose={() => setAsking(null)} actions={<Button type="button" isLoading={busy} onClick={() => void send('CONFIRM')}>{t('yes')}</Button>} />
    <WhatIsWrong open={asking === 'no'} least={5} busy={busy} onClose={() => setAsking(null)} onSend={(text) => void send('DISPUTE', text)} />
  </Card>;
}

function Appeal({ incidentId, onDone }: { incidentId: string; onDone?: () => void }) {
  const t = useTranslations('progress');
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const send = async (reason: string) => {
    setBusy(true);
    try {
      await apiFetch(`/incidents/${incidentId}/appeal`, { method: 'POST', body: JSON.stringify({ reason }) });
      showToast(t('thanksNo'));
      setOpen(false);
      onDone?.();
    } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(false); }
  };
  return <Card title={t('appealTitle')} description={t('appealText')}><Button type="button" variant="secondary" onClick={() => setOpen(true)}>{t('appeal')}</Button><WhatIsWrong open={open} least={10} busy={busy} onClose={() => setOpen(false)} onSend={(text) => void send(text)} /></Card>;
}

function WhatIsWrong({ open, least, busy, onClose, onSend }: { open: boolean; least: number; busy: boolean; onClose: () => void; onSend: (text: string) => void }) {
  const t = useTranslations('progress');
  const [text, setText] = useState(''), [tried, setTried] = useState(false);
  const short = text.trim().length < least;
  return <Dialog open={open} title={t('noTitle')} description={t('noText')} onClose={onClose} actions={<Button type="button" isLoading={busy} onClick={() => { setTried(true); if (!short) onSend(text.trim()); }}>{t('sendAnswer')}</Button>}>
    <FormField label={t('whatWrong')} error={tried && short ? t('whatWrongShort') : ''}><Textarea maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} /></FormField>
  </Dialog>;
}
