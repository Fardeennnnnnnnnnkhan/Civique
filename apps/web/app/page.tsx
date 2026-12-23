'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCamera } from 'react-icons/fi';
import { ButtonLink, Card, EmptyState, ErrorState, Skyline, SkeletonList, StatusBadge } from '@/components/ui';
import type { IncidentStatus } from '@/components/ui';
import { apiFetch, logout } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel } from '@/lib/incidents';
import type { LoadState } from '@/lib/incidents';
import LoadingState from './components/LoadingState';
import Shell from './components/Shell';
import type { ShellUser } from './components/Shell';

type CitizenReport = { id: string; title?: string | null; categoryConfirmed?: string | null; categorySuggested?: string | null; incident?: { status: string; category?: string } | null };

export default function Home() {
  const t = useTranslations('home');
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [state, setState] = useState<LoadState>('loading');

  const loadReports = useCallback(() => apiFetch<{ reports?: CitizenReport[] }>('/reports').then((data) => { setReports(data.reports ?? []); setState('ready'); }).catch(() => setState('error')), []);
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

  return (
    <Shell user={user} onLogout={signOut}>
      <div className="cq-content">
        <div className="cq-two items-center">
          <div className="cq-stack">
            <h1 className="cq-title" style={{ fontSize: 'clamp(28px, 4.4vw, 40px)', lineHeight: 1.12 }}>{t('title')}</h1>
            <p className="cq-muted max-w-[48ch]">{t('text')}{!user && ` ${t('needsAccount')}`}</p>
            <div className="cq-row"><ButtonLink href="/report" size="lg" icon={FiCamera}>{t('report')}</ButtonLink><ButtonLink href="/map" size="lg" variant="secondary">{t('seeMap')}</ButtonLink></div>
          </div>
          <Skyline />
        </div>
        {user && <Card title={t('yourReports')} flush action={reports.length > 5 && <Link href="/profile" className="cq-link cq-small">{t('all')}</Link>}>
          {state === 'loading' ? <SkeletonList rows={3} /> : state === 'error' ? <ErrorState onRetry={() => { setState('loading'); void loadReports(); }} />
            : !reports.length ? <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
            : <ul className="cq-list">{reports.slice(0, 5).map((report) => <ReportRow key={report.id} report={report} />)}</ul>}
        </Card>}
        <footer className="cq-row cq-small cq-muted" data-between><span>{t('pilot')}</span>{!user && <Link href="/signin" className="cq-link">{t('officials')}</Link>}</footer>
      </div>
    </Shell>
  );
}

function ReportRow({ report }: { report: CitizenReport }) {
  const t = useTranslations('home');
  const category = useCategoryLabel();
  const status = report.incident?.status ?? 'REPORTED';
  const key = `progress.${status as IncidentStatus}` as const;
  return <li><Link href={`/report/${report.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle({ title: report.title, category: report.incident?.category ?? report.categoryConfirmed ?? report.categorySuggested ?? 'OTHERS' }, category)}</span>{t.has(key) && <span className="cq-small cq-muted">{t(key)}</span>}</span><StatusBadge status={status} /></Link></li>;
}
