'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiMail } from 'react-icons/fi';
import { Alert, Button, Card, Dialog, ErrorState, FormField, Input, showToast } from '@/components/ui';
import { ReportSkeleton, ReportView, useReloadOnReturn } from '@/components/report/progress';
import { apiFetch, logout } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { clearTrackKeys, readTrackKeys } from '@/lib/report/progress';
import type { ReportProgress } from '@/lib/report/progress';
import { useSessionUser } from '@/lib/session-user';
import Shell from '../../components/Shell';

/** A guest's report. The number and code stay in this tab and are never part of the address. */
export default function TrackedReportPage() {
  const t = useTranslations('track');
  const router = useRouter();
  const { user, forget } = useSessionUser();
  const [report, setReport] = useState<ReportProgress | null>(null), [failed, setFailed] = useState<'locked' | 'error' | null>(null);
  const load = useCallback(() => {
    const keys = readTrackKeys();
    if (!keys) { router.replace('/track'); return; }
    apiFetch<{ report: ReportProgress }>('/reports/track', { method: 'POST', body: JSON.stringify(keys) }).then((data) => { setReport(data.report); setFailed(null); }).catch((error: ApiError) => {
      if (error.status === 404) { clearTrackKeys(); router.replace('/track'); } else setFailed(error.status === 429 ? 'locked' : 'error');
    });
  }, [router]);
  useEffect(load, [load]);
  useReloadOnReturn(load);
  return (
    <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(forget)}>
      {report ? <ReportView report={report} back={{ label: t('title'), href: '/track' }} onChanged={load} aside={<EmailUpdates on={Boolean(report.emailUpdates)} onChanged={load} />} />
        : failed === 'locked' ? <div className="cq-content" data-narrow><Alert tone="warning" title={t('lockedTitle')}>{t('lockedText')}</Alert></div>
        : failed ? <div className="cq-content"><Card><ErrorState onRetry={load} /></Card></div> : <ReportSkeleton />}
    </Shell>
  );
}

function EmailUpdates({ on, onChanged }: { on: boolean; onChanged: () => void }) {
  const t = useTranslations('track');
  const [open, setOpen] = useState(false), [email, setEmail] = useState(''), [tried, setTried] = useState(false), [busy, setBusy] = useState(false);
  const bad = !/^\S+@\S+\.\S+$/.test(email.trim());
  const save = async (address: string) => {
    setBusy(true);
    try {
      await apiFetch('/reports/track/email', { method: 'POST', body: JSON.stringify({ ...readTrackKeys(), email: address }) });
      showToast(t(address ? 'emailSaved' : 'emailStopped'));
      setOpen(false); setEmail(''); setTried(false);
      onChanged();
    } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(false); }
  };
  return <>
    {on ? <div className="cq-row" data-between><span className="cq-small cq-strong">{t('emailOn')}</span><Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('emailChange')}</Button></div> : <Button type="button" variant="secondary" icon={FiMail} onClick={() => setOpen(true)}>{t('emailOff')}</Button>}
    <Dialog open={open} title={t('emailTitle')} description={t('emailText')} onClose={() => setOpen(false)} actions={<>{on && <Button type="button" variant="secondary" disabled={busy} onClick={() => void save('')}>{t('emailStop')}</Button>}<Button type="button" isLoading={busy} onClick={() => { setTried(true); if (!bad) void save(email.trim()); }}>{t('emailSave')}</Button></>}>
      <FormField label={t('email')} error={tried && bad ? t('emailInvalid') : ''}><Input icon={FiMail} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></FormField>
    </Dialog>
  </>;
}
