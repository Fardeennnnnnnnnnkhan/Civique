'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiCheck, FiClock } from 'react-icons/fi';
import { AuthPage, BackToSignIn } from '@/components/account/auth-page';
import { PasswordForm } from '@/components/account/password-form';
import { useOnOpen, useToken } from '@/components/account/use-link';
import type { PageProps } from '@/components/account/use-link';
import { ButtonLink, ErrorState, SkeletonList } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';

const post = <T,>(path: string, body: object) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });

export default function ResetPasswordPage({ searchParams }: PageProps) {
  const t = useTranslations('account');
  const token = useToken(searchParams);
  const { data, error, retry } = useOnOpen(() => post<{ state: string; email: string | null }>('/auth/password-recovery/check', { token }));
  const [done, setDone] = useState(false), [ended, setEnded] = useState(false);
  const save = async (password: string) => {
    try { await post('/auth/password-recovery/reset', { token, password }); setDone(true); }
    catch (failure) { if ((failure as ApiError).code === 'INVALID_OR_EXPIRED_TOKEN') setEnded(true); else throw failure; }
  };
  if (done) return <AuthPage icon={FiCheck} tone="success" title={t('passwordChanged')} intro={t('passwordChangedText')} line="password"><ButtonLink href="/signin" size="lg" block>{t('signIn')}</ButtonLink></AuthPage>;
  if (error) return <AuthPage title={t('setPassword')} line="password"><ErrorState onRetry={retry} /></AuthPage>;
  if (!data) return <AuthPage title={t('checkingLink')} line="password"><SkeletonList rows={3} /></AuthPage>;
  if (ended || data.state !== 'VALID') return <AuthPage icon={FiClock} tone="warning" title={t('linkEnded')} intro={t('resetEnded')} line="password"><ButtonLink href="/forgot-password" size="lg" block>{t('getNewLink')}</ButtonLink><BackToSignIn /></AuthPage>;
  return <AuthPage title={t('setPassword')} intro={data.email && t('forEmail', { email: data.email })} line="password"><PasswordForm button={t('savePassword')} email={data.email} onSave={save} /></AuthPage>;
}
