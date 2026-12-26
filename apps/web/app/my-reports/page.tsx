'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiCamera, FiLock } from 'react-icons/fi';
import { ButtonLink, Card, DataTable, EmptyState, PageHeader, Tabs } from '@/components/ui';
import { StageBadge } from '@/components/report/progress';
import { apiFetch, logout } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel } from '@/lib/incidents';
import type { LoadState } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';
import { isDone } from '@/lib/report/progress';
import type { ReportSummary } from '@/lib/report/progress';
import { useSessionUser } from '@/lib/session-user';
import Shell from '../components/Shell';

const VIEWS = {
  all: () => true,
  needs: (row: ReportSummary) => row.stage === 'confirm',
  open: (row: ReportSummary) => row.stage !== 'confirm' && !isDone(row.stage),
  closed: (row: ReportSummary) => isDone(row.stage),
};
type View = keyof typeof VIEWS;

export default function MyReportsPage() {
  const t = useTranslations('myReports');
  const home = useTranslations('home');
  const progress = useTranslations('progress');
  const track = useTranslations('track');
  const shell = useTranslations('shell');
  const locale = useLocale();
  const router = useRouter();
  const category = useCategoryLabel();
  const { user, checked, forget } = useSessionUser();
  const [rows, setRows] = useState<ReportSummary[]>([]), [state, setState] = useState<LoadState>('loading'), [view, setView] = useState<View>('all');
  const role = user?.role;
  const load = useCallback(() => apiFetch<{ reports: ReportSummary[] }>('/reports').then((data) => { setRows(data.reports); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { if (role === 'CITIZEN') void load(); else if (role) router.replace(role === 'FIELD_WORKER' ? '/admin/worker' : '/admin/incidents'); }, [role, load, router]);

  const title = (row: ReportSummary) => <Link className="cq-rowtitle" href={`/report/${row.id}`} onClick={(event) => event.stopPropagation()}>{incidentTitle(row, category)}</Link>;
  const report = <ButtonLink href="/report" icon={FiCamera}>{home('report')}</ButtonLink>;
  return (
    <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(() => { forget(); router.push('/signin'); })}>
      <div className="cq-content"><PageHeader title={t('title')} actions={user && report} />
        {checked && !user ? <Card><EmptyState icon={FiLock} title={t('signInTitle')} action={<><ButtonLink href="/signin">{shell('signIn')}</ButtonLink><ButtonLink href="/track" variant="secondary">{track('title')}</ButtonLink></>}>{progress('signInText')}</EmptyState></Card> : <div className="cq-stack">
          <Tabs label={t('views')} value={view} onChange={(id) => setView(id as View)} items={(Object.keys(VIEWS) as View[]).map((id) => ({ id, label: t(id), count: rows.filter(VIEWS[id]).length }))} />
          <DataTable key={view} label={t('title')} rows={rows.filter(VIEWS[view])} state={state} onRetry={() => { setState('loading'); void load(); }} onRowClick={(row) => router.push(`/report/${row.id}`)}
            empty={<EmptyState art="report" title={t('emptyTitle')} action={report}>{t('emptyText')}</EmptyState>}
            columns={[
              { key: 'title', header: t('problem'), sort: (row) => incidentTitle(row, category), render: (row) => <>{title(row)}<span className="cq-small cq-muted block">{row.ward}</span></> },
              { key: 'sentence', header: t('happening'), render: (row) => progress(`sentence.${row.stage}`) },
              { key: 'status', header: t('status'), sort: (row) => progress(`badge.${row.stage}`), render: (row) => <StageBadge stage={row.stage} /> },
              { key: 'updated', header: t('updated'), hideMedium: true, sort: (row) => Date.parse(row.updatedAt), render: (row) => shortDate(row.updatedAt, locale) },
            ]}
            mobile={(row) => <div className="cq-stack" data-gap="2">{title(row)}<span className="cq-small cq-muted">{progress(`sentence.${row.stage}`)}</span><span><StageBadge stage={row.stage} /></span></div>} />
        </div>}
      </div>
    </Shell>
  );
}
