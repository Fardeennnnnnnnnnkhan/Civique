'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCheckCircle, FiCopy, FiEye, FiUserCheck } from 'react-icons/fi';
import { Button, ButtonLink, Card, AllClearArt, Timeline, showToast } from '@/components/ui';
import { logout } from '@/lib/api/client';
import { readReceipt } from '@/lib/report/receipt';
import { saveTrackKeys } from '@/lib/report/progress';
import type { Receipt } from '@/lib/report/receipt';
import { useSessionUser } from '@/lib/session-user';
import LoadingState from '../../components/LoadingState';
import Shell from '../../components/Shell';

const noChanges = () => () => undefined;

/** Shown once after sending. A guest's secret code is on this page and nowhere else. */
export default function ReportSentPage() {
  const t = useTranslations('report');
  const router = useRouter();
  const { user, forget } = useSessionUser();
  const saved = useSyncExternalStore(noChanges, readReceipt, () => undefined);
  useEffect(() => { if (saved === null) router.replace('/report'); }, [saved, router]);
  if (!saved) return <LoadingState fullscreen />;
  const { trackingId, secretCode, ward, joinedTrackingId, reportId } = JSON.parse(saved) as Receipt;
  const joined = Boolean(joinedTrackingId);
  const copy = () => navigator.clipboard.writeText(`${t('trackingNumber')}: ${trackingId}\n${t('secretCode')}: ${secretCode}`).then(() => showToast(t('copied')), () => showToast(t('copyFailed'), 'danger'));
  return <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(forget)}><div className="cq-content" data-narrow><div className="cq-stack" data-gap="6">
    <div className="mx-auto w-full" style={{ maxWidth: 300 }}><AllClearArt /></div>
    <div className="cq-stack text-center" data-gap="2"><h1 className="cq-title">{t(joined ? 'sentJoined' : 'sentTitle')}</h1><p className="cq-muted">{t(secretCode ? 'sentGuest' : 'sentAccount')}</p></div>
    <Card><div className="cq-card-body cq-stack"><dl className="cq-dl" data-fit><div><dt>{t('trackingNumber')}</dt><dd className="cq-section">{trackingId}</dd></div>{secretCode ? <div><dt>{t('secretCode')}</dt><dd className="cq-section cq-mono">{secretCode}</dd></div> : <div><dt>{t('ward')}</dt><dd className="cq-section">{ward?.name}</dd></div>}</dl>
      <div className="cq-row">{secretCode ? <><Button type="button" icon={FiCopy} onClick={() => void copy()}>{t('copyBoth')}</Button><Button type="button" variant="secondary" onClick={() => { saveTrackKeys({ trackingNumber: trackingId, secretCode }); router.push('/track/report'); }}>{t('followGuest')}</Button></> : <><ButtonLink href={`/report/${reportId}`}>{t('follow')}</ButtonLink><ButtonLink href="/" variant="ghost">{t('done')}</ButtonLink></>}</div></div></Card>
    <Card title={t('nextTitle')}><Timeline items={[
      { title: t('next1'), detail: t(joined ? 'next1Joined' : 'next1Text'), state: 'current', icon: FiEye },
      { title: t('next2'), state: 'next', icon: FiUserCheck },
      { title: t('next3'), detail: t('next3Text'), state: 'next', icon: FiCheckCircle },
    ]} /></Card>
    {secretCode && <Card><div className="cq-card-body cq-row" data-between><div className="cq-grow" style={{ minWidth: 220 }}><p className="cq-strong">{t('oftenTitle')}</p><p className="cq-small cq-muted">{t('oftenText')}</p></div><ButtonLink href="/signup" variant="secondary">{t('createAccount')}</ButtonLink></div></Card>}
  </div></div></Shell>;
}
