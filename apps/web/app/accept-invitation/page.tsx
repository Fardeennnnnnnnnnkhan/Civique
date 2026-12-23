'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiClock } from 'react-icons/fi';
import { AuthPage, BackToSignIn } from '@/components/account/auth-page';
import { PasswordForm } from '@/components/account/password-form';
import { useOnOpen, useToken } from '@/components/account/use-link';
import type { PageProps } from '@/components/account/use-link';
import { Card, ErrorState, SkeletonList } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { shortDateTime } from '@/lib/locale';

type Role = 'FIELD_WORKER' | 'WARD_OFFICER' | 'DEPARTMENT_HEAD' | 'ZONAL_OFFICER' | 'COMMISSIONER' | 'CITY_ADMIN' | 'SUPER_ADMIN';
type Invitation = { role: Role; email: string | null; area: string | null; invitedBy: { role: Role; city: string | null } | null; endsAt: string };
type Answer = { state: 'VALID' | 'EXPIRED' | 'USED' | 'UNKNOWN'; invitation: Invitation | null };

const Details = ({ rows }: { rows: Array<[string, string | null | undefined]> }) => (
  <Card className="p-5"><dl className="cq-dl">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label} data-wide={value?.includes('@') || undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></Card>
);

export default function AcceptInvitationPage({ searchParams }: PageProps) {
  const t = useTranslations('account');
  const role = useTranslations('role');
  const locale = useLocale();
  const router = useRouter();
  const token = useToken(searchParams);
  const { data, error, retry } = useOnOpen(() => apiFetch<Answer>('/auth/invitations/check', { method: 'POST', body: JSON.stringify({ token }) }));
  const [ended, setEnded] = useState(false);
  const time = (iso: string) => shortDateTime(iso, locale);

  const accept = async (password: string) => {
    try { await apiFetch(`/auth/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST', body: JSON.stringify({ password }) }); router.replace('/two-step-setup'); }
    catch (failure) { if ((failure as ApiError).code === 'INVALID_OR_EXPIRED_TOKEN') setEnded(true); else throw failure; }
  };

  if (error) return <AuthPage title={t('inviteTitle')} line="official"><ErrorState onRetry={retry} /></AuthPage>;
  if (!data) return <AuthPage title={t('checkingLink')} line="official"><SkeletonList rows={4} /></AuthPage>;
  const { state, invitation } = data;
  if (state === 'USED') return <AuthPage icon={FiClock} tone="warning" title={t('inviteUsed')} intro={t('inviteUsedText')} line="official"><BackToSignIn /></AuthPage>;
  if (ended || state !== 'VALID' || !invitation) {
    const by = invitation?.invitedBy;
    return (
      <AuthPage icon={FiClock} tone="warning" title={t('inviteEnded')} intro={t('inviteEndedText')} line="official">
        {invitation && <Details rows={[[t('invitedBy'), by && [role(by.role), by.city].filter(Boolean).join(', ')], [t('ended'), ended ? null : time(invitation.endsAt)]]} />}
      </AuthPage>
    );
  }
  return (
    <AuthPage title={t('inviteTitle')} intro={t('inviteText')} line="official">
      <Details rows={[[t('role'), role(invitation.role)], [t('area'), invitation.area], [t('email'), invitation.email], [t('inviteEnds'), time(invitation.endsAt)]]} />
      <PasswordForm button={t('createAccount')} email={invitation.email} onSave={accept} />
      <p className="cq-small cq-muted">{t('inviteWrong')}</p>
    </AuthPage>
  );
}
