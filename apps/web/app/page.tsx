'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiCamera, FiChevronRight, FiMap } from 'react-icons/fi';
import { Alert, ButtonLink, Card, EmptyState, ErrorState, Icon, PageHeader, Skyline, SkeletonList } from '@/components/ui';
import { StageBadge } from '@/components/report/progress';
import { apiFetch, logout } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel } from '@/lib/incidents';
import type { LoadState } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { isStarted, loadDraft } from '@/lib/report/draft';
import { isDone } from '@/lib/report/progress';
import type { ReportSummary } from '@/lib/report/progress';
import LoadingState from './components/LoadingState';
import Shell from './components/Shell';
import type { ShellUser } from './components/Shell';

export default function Home() {
  const t = useTranslations('home');
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [state, setState] = useState<LoadState>('loading');

  const loadReports = useCallback(() => apiFetch<{ reports: ReportSummary[] }>('/reports').then((data) => { setReports(data.reports); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => {
    let live = true;
    apiFetch<{ user: ShellUser }>('/auth/me').then(({ user: current }) => {
      if (!live) return;
      if (current.role !== 'CITIZEN') { router.replace(current.role === 'FIELD_WORKER' ? '/admin/worker' : '/admin'); return; }
      setUser(current);
      setChecking(false);
      void loadReports();
      // Not signed in is normal here: the page is public.
    }).catch(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [router, loadReports]);

  if (checking) return <LoadingState fullscreen />;
  const signOut = async () => { await logout().catch(() => undefined); setUser(null); router.push('/signin'); };

  if (user) return <Shell user={user} onLogout={signOut}><CitizenHome reports={reports} state={state} onRetry={() => { setState('loading'); void loadReports(); }} /></Shell>;

  return (
    <Shell user={null} onLogout={signOut}>
      <div className="cq-content">
        <div className="cq-two items-center">
          <div className="cq-stack">
            <h1 className="cq-title" style={{ fontSize: 'clamp(28px, 4.4vw, 40px)', lineHeight: 1.12 }}>{t('title')}</h1>
            <p className="cq-muted max-w-[48ch]">{t('text')}</p>
            <div className="cq-row"><ButtonLink href="/report" size="lg" icon={FiCamera}>{t('report')}</ButtonLink><ButtonLink href="/map" size="lg" variant="secondary">{t('seeMap')}</ButtonLink></div>
          </div>
          <Skyline />
        </div>
        <footer className="cq-row cq-small cq-muted" data-between><span>{t('pilot')}</span><Link href="/signin" className="cq-link">{t('officials')}</Link></footer>
      </div>
    </Shell>
  );
}

/** What needs an answer first, then what is moving. Everything here comes from the person's own reports. */
function CitizenHome({ reports, state, onRetry }: { reports: ReportSummary[]; state: LoadState; onRetry: () => void }) {
  const t = useTranslations('home');
  const progress = useTranslations('progress');
  const locale = useLocale();
  const category = useCategoryLabel();
  const [draftFrom, setDraftFrom] = useState('');
  useEffect(() => { void loadDraft().then((draft) => { if (draft && isStarted(draft)) setDraftFrom(draft.startedAt); }); }, []);
  const waiting = reports.filter((report) => report.stage === 'confirm');
  const open = reports.filter((report) => report.stage !== 'confirm' && !isDone(report.stage));
  const send = (size?: 'lg') => <ButtonLink href="/report" size={size} icon={FiCamera}>{t('report')}</ButtonLink>;
  return (
    <div className="cq-content">
      <PageHeader title={t('yourReports')} note={t('note')} actions={(state !== 'ready' || reports.length > 0) && send()} />
      {draftFrom && <Alert tone="neutral" title={t('draftTitle')}><p>{t('draftText', { when: shortDateTime(draftFrom, locale) })}</p><div className="mt-2"><ButtonLink href="/report" size="sm">{t('draftContinue')}</ButtonLink></div></Alert>}
      {state === 'loading' ? <Card flush><SkeletonList rows={4} /></Card> : state !== 'ready' ? <Card><ErrorState onRetry={onRetry} /></Card>
        : !reports.length ? <Card><EmptyState art title={t('emptyTitle')} action={send('lg')}>{t('emptyText')}</EmptyState></Card> : <>
          {waiting.map((report) => <section key={report.id} className="cq-card cq-card-body cq-stack" data-gap="3"><div><StageBadge stage="confirm" /></div><h2 className="cq-lead">{t('needsTitle', { title: incidentTitle(report, category) })}</h2><p className="cq-muted">{report.answerBy ? t('needsText', { date: shortDate(report.answerBy, locale) }) : t('needsTextPlain')}</p><div><ButtonLink size="lg" href={`/report/${report.id}?tab=evidence`}>{progress('check')}</ButtonLink></div></section>)}
          <div className="cq-two">
            <Card title={t('inProgress')} flush action={<ButtonLink href="/my-reports" size="sm" variant="ghost">{t('all')}</ButtonLink>}>
              {open.length ? <ul className="cq-list">{open.slice(0, 5).map((report) => <li key={report.id}><Link href={`/report/${report.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{progress(`sentence.${report.stage}`)}</span><span className="cq-small cq-muted">{[incidentTitle(report, category), report.ward].filter(Boolean).join(', ')}</span></span><Icon as={FiChevronRight} /></Link></li>)}</ul>
                : <EmptyState title={t('noneOpen')}>{t('noneOpenText')}</EmptyState>}
            </Card>
            <Card title={t('near')} description={t('nearText')}><ButtonLink href="/map" variant="secondary" icon={FiMap} block>{t('openMap')}</ButtonLink></Card>
          </div>
        </>}
    </div>
  );
}
