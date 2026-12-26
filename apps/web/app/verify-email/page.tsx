'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { FiArrowRight, FiCheck, FiClock, FiMail } from 'react-icons/fi';
import { AuthPage, BackToSignIn, ResendButton } from '@/components/account/auth-page';
import { useOnOpen, useToken } from '@/components/account/use-link';
import type { PageProps } from '@/components/account/use-link';
import { ButtonLink, ErrorState, SkeletonList } from '@/components/ui';
import { PENDING_EMAIL_KEY, apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';

const post = (path: string, body: object) => apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
const noChanges = () => () => undefined;

function LinkSent() {
  const t = useTranslations('account');
  const email = useSyncExternalStore(noChanges, () => sessionStorage.getItem(PENDING_EMAIL_KEY), () => null);
  return (
    <AuthPage icon={FiMail} title={t('checkEmail')} intro={email ? t.rich('verifySent', { email, strong: (text) => <strong>{text}</strong> }) : t('verifySentPlain')} line="report">
      {email && <ResendButton onSend={() => post('/auth/email-verification/resend', { email })} />}
      <ButtonLink href="/report" variant="ghost" block>{t('reportMeanwhile')}</ButtonLink>
      {!email && <BackToSignIn />}
      <p className="cq-small cq-muted text-center">{t('checkSpam')}</p>
    </AuthPage>
  );
}

function OpenedLink({ token }: { token: string }) {
  const t = useTranslations('account');
  const { data, error, retry } = useOnOpen(() => post('/auth/email-verification/confirm', { token }));
  if (data) return <AuthPage icon={FiCheck} tone="success" title={t('verified')} intro={t('verifiedText')} line="report"><ButtonLink href="/signin" size="lg" block iconEnd={FiArrowRight}>{t('signIn')}</ButtonLink><ButtonLink href="/report" variant="ghost" block>{t('reportProblem')}</ButtonLink></AuthPage>;
  if (error && (error as ApiError).code !== 'INVALID_OR_EXPIRED_TOKEN') return <AuthPage title={t('checkEmail')} line="report"><ErrorState onRetry={retry} /></AuthPage>;
  if (error) return <AuthPage icon={FiClock} tone="warning" title={t('linkExpired')} intro={t('verifyExpired')} line="report"><ResendButton label={t('sendNewLink')} onSend={() => post('/auth/email-verification/resend', { token })} /><BackToSignIn /></AuthPage>;
  return <AuthPage title={t('checkingLink')} line="report"><SkeletonList rows={2} /></AuthPage>;
}

export default function VerifyEmailPage({ searchParams }: PageProps) {
  const token = useToken(searchParams);
  return token ? <OpenedLink token={token} /> : <LinkSent />;
}
