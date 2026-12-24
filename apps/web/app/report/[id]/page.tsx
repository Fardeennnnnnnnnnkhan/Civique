'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiLock, FiSearch } from 'react-icons/fi';
import { ButtonLink, Card, EmptyState, ErrorState } from '@/components/ui';
import { ReportSkeleton, ReportView, useReloadOnReturn } from '@/components/report/progress';
import { apiFetch, logout } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import type { PageState, ReportProgress } from '@/lib/report/progress';
import { useSessionUser } from '@/lib/session-user';
import Shell from '../../components/Shell';

/** One report of the person who is signed in. Officials are sent to their own page for the same problem. */
export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('progress');
  const nav = useTranslations('nav');
  const track = useTranslations('track');
  const shell = useTranslations('shell');
  const router = useRouter();
  const { user, checked, forget } = useSessionUser();
  const [report, setReport] = useState<ReportProgress | null>(null), [state, setState] = useState<PageState>('loading');
  const role = user?.role;
  const load = useCallback(() => {
    if (!role) return;
    if (role === 'FIELD_WORKER') { router.replace(`/admin/worker?job=${id}`); return; }
    apiFetch<{ report: ReportProgress & { incident?: { id: string } | null } }>(`/reports/${id}`).then((data) => {
      if (role !== 'CITIZEN') { router.replace(`/admin/incidents/${data.report.incident?.id ?? data.report.incidentId ?? id}`); return; }
      setReport(data.report); setState('ready');
    }).catch((error: ApiError) => setState(error.status === 404 ? 'missing' : 'error'));
  }, [id, role, router]);
  useEffect(load, [load]);
  useReloadOnReturn(load);

  const outside = checked && !user;
  return (
    <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(() => { forget(); router.push('/signin'); })}>
      {outside ? <div className="cq-content"><Card><EmptyState icon={FiLock} title={t('signInTitle')} action={<><ButtonLink href="/signin">{shell('signIn')}</ButtonLink><ButtonLink href="/track" variant="secondary">{track('title')}</ButtonLink></>}>{t('signInText')}</EmptyState></Card></div>
        : state === 'missing' ? <div className="cq-content"><Card><EmptyState icon={FiSearch} title={t('notFoundTitle')} action={<><ButtonLink href="/track">{track('title')}</ButtonLink><ButtonLink href="/my-reports" variant="secondary">{nav('myReports')}</ButtonLink></>}>{t('notFoundText')}</EmptyState></Card></div>
        : report ? <ReportView report={report} back={{ label: nav('myReports'), href: '/my-reports' }} onChanged={load} />
        : state === 'error' ? <div className="cq-content"><Card><ErrorState onRetry={load} /></Card></div> : <ReportSkeleton />}
    </Shell>
  );
}
