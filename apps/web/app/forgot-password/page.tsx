'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { FiArrowRight, FiMail } from 'react-icons/fi';
import { AuthPage, BackToSignIn, ResendButton } from '@/components/account/auth-page';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';

export default function ForgotPasswordPage() {
  const t = useTranslations('account');
  const [email, setEmail] = useState(''), [tried, setTried] = useState(false), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const valid = /^\S+@\S+\.\S+$/.test(email.trim());
  const request = () => apiFetch('/auth/password-recovery/request', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true); setFailed(false);
    if (!valid) return;
    setBusy(true);
    try { await request(); setSent(true); } catch { setFailed(true); } finally { setBusy(false); }
  };
  if (sent) return <AuthPage icon={FiMail} title={t('checkEmail')} intro={t.rich('resetSent', { email: email.trim(), strong: (text) => <strong>{text}</strong> })} line="password"><ResendButton onSend={request} /><BackToSignIn /></AuthPage>;
  return (
    <AuthPage title={t('forgotTitle')} intro={t('forgotText')} line="password">
      {failed && <Alert tone="danger" title={t('emailFailed')}>{t('emailFailedText')}</Alert>}
      <form className="cq-stack" noValidate onSubmit={submit}>
        <FormField label={t('email')} error={tried && !valid ? t('emailInvalid') : ''}><Input icon={FiMail} type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></FormField>
        <Button size="lg" block type="submit" iconEnd={FiArrowRight} isLoading={busy}>{t('sendResetLink')}</Button>
      </form>
      <BackToSignIn />
    </AuthPage>
  );
}
