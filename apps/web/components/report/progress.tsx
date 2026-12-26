'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertTriangle, FiArrowUpCircle, FiCamera, FiCheck, FiCheckCircle, FiCheckSquare, FiClock, FiCopy, FiEye, FiImage, FiInbox, FiLock, FiRotateCcw, FiSearch, FiSlash, FiTool, FiUserCheck } from 'react-icons/fi';
import { Alert, Badge, Breadcrumb, Button, ButtonLink, Card, EmptyState, Icon, Skeleton, Tabs, Timeline } from '@/components/ui';
import type { TimelineItem, Tone } from '@/components/ui';
import { useCategoryLabel } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import type { ReportProgress, Stage } from '@/lib/report/progress';
import { Compare } from '@/components/civique/compare';
import { AfterClosing, RepairAnswer } from './answer';
import type { AnswerView } from './answer';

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
export function ReportView({ report, back, aside, onChanged }: { report: ReportProgress; back: { label: string; href: string }; aside?: ReactNode; onChanged: () => void }) {
  const t = useTranslations('progress');
  const answer = useTranslations('answer');
  const locale = useLocale();
  const category = useCategoryLabel();
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get('tab') === 'evidence' ? 'evidence' : 'progress'));
  const [answering, setAnswering] = useState<AnswerView | ''>(() => (new URLSearchParams(window.location.search).has('answer') && report.canAnswer ? 'ask' : ''));
  const { stage, steps, updates, targetDate, answerBy } = report;
  const late = stage === 'late' || stage === 'lateEscalated';
  const time = (iso: string) => shortDateTime(iso, locale);
  const sentence = stage === 'fixed' ? ({ you: 'fixedYou', reporter: 'fixedReporter', official: 'fixedOfficial' } as const)[report.fixedBy ?? 'official'] : stage;

  const icons = { received: FiInbox, checked: FiEye, assigned: FiUserCheck, repair: FiTool, confirm: FiCheckCircle };
  const timeline: TimelineItem[] = steps.map(({ key, state, at }) => {
    const started = key === 'repair' && state === 'current' && at;
    const title = key === 'checked' && stage === 'rejected' ? 'closed'
      : key === 'repair' ? (state === 'done' ? 'repaired' : started ? 'repairing' : 'repair')
      : key === 'confirm' ? (stage === 'fixed' && report.fixedBy === 'official' ? 'confirmOfficial' : report.fixedBy === 'reporter' ? 'confirmGuest' : 'confirm') : key;
    const details = [
      started ? t('started', { date: time(at) }) : state === 'done' && at ? time(at) : '',
      key === 'repair' && state !== 'done' && targetDate ? t(late ? 'wasExpected' : 'expected', { date: shortDate(targetDate, locale) }) : '',
      key === 'confirm' && state !== 'done' ? t('weAsk') : '',
    ].filter(Boolean);
    return { title: t(`step.${title}`), time: details.join('. ') || undefined, icon: state === 'done' ? FiCheck : icons[key], state: state === 'done' ? undefined : state };
  });

  if (answering) return <RepairAnswer report={report} back={back} start={answering} onChanged={onChanged} onClose={() => setAnswering('')} />;
  return (
    <div className="cq-content">
      <div className="cq-stack" data-gap="3">
        <Breadcrumb items={[back, { label: report.trackingId ?? '' }]} />
        <h1 className="cq-lead">{t(`sentence.${sentence}`)}</h1>
        <div className="cq-row"><StageBadge stage={stage} /><span className="cq-muted">{report.ward ? t('typeAndWard', { type: category(report.category), ward: report.ward }) : category(report.category)}</span></div>
        {report.canAnswer && <div className="cq-row mt-1.5"><Button type="button" size="lg" icon={FiCheckSquare} onClick={() => setAnswering('ask')}>{t('check')}</Button>{answerBy && <span className="cq-small cq-muted">{t('answerBy', { date: time(answerBy) })}</span>}</div>}
        {stage === 'rejected' && <div className="cq-row mt-1.5"><ButtonLink href="/report">{t('newReport')}</ButtonLink></div>}
      </div>
      {stage === 'rejected' && <Alert tone="neutral" title={t('whyClosed')}>{report.closedReason ? `“${report.closedReason}”` : t('noReason')}</Alert>}
      {report.pausedUntil && <Alert tone="neutral" title={t('pausedTitle', { date: shortDate(report.pausedUntil, locale) })}>{t('pausedText')}</Alert>}
      {late && targetDate && <Alert tone="warning" title={t('lateTitle', { date: shortDate(targetDate, locale) })}>{t('lateText')}</Alert>}
      {report.yourAnswer && <Card title={answer('yours')}><div className="cq-stack" data-gap="2">{report.yourAnswer.category && <p className="cq-strong">{answer(`wrong.${report.yourAnswer.category as 'CAME_BACK'}`)}</p>}<p className="break-words">“{report.yourAnswer.words}”</p></div></Card>}
      <AfterClosing report={report} onAppeal={() => setAnswering('appeal')} />
      <Tabs label={t('tabs')} value={tab} onChange={setTab} items={[{ id: 'progress', label: t('tabProgress') }, { id: 'evidence', label: t('tabEvidence') }, { id: 'updates', label: t('tabUpdates'), count: updates.length }]} />
      <div className="cq-two">
        <div className="cq-stack">
          {tab === 'progress' && <Card title={t('tabProgress')}><Timeline items={timeline} /></Card>}
          {tab === 'evidence' && <>
            {report.repairPhotoUrl ? <Card title={t('tabEvidence')}><Compare before={{ url: report.photoUrl, at: report.sentAt }} after={{ url: report.repairPhotoUrl, at: report.repairedAt }} />{report.repairNote && <p className="mt-4">“{report.repairNote}”</p>}</Card> :
            <div className="cq-pair">
              <Photo title={t('yourPhoto')} alt={t('yourPhotoAlt')} url={report.photoUrl} empty={<EmptyState icon={FiImage} title={t('photoMissing')}>{t('photoMissingText')}</EmptyState>} />
              <Photo key={report.repairPhotoUrl ? 'repaired' : 'waiting'} title={t('after')} alt={t('afterAlt')} url={report.repairPhotoUrl} empty={stage === 'confirm' || stage === 'fixed' ? <EmptyState icon={FiImage} title={t('photoMissing')}>{t('photoMissingText')}</EmptyState> : <EmptyState icon={FiCamera} title={t('notYet')}>{t('notYetText')}</EmptyState>} />
            </div>}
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
