'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { FiArrowRight, FiCheckCircle, FiCircle, FiEye, FiEyeOff, FiLock } from 'react-icons/fi';
import { Alert, Button, FormField, Icon, IconButton, Input } from '@/components/ui';

const RULES = [
  ['length', (text: string) => text.length >= 8 && text.length <= 128],
  ['small', (text: string) => /[a-z]/.test(text)],
  ['capital', (text: string) => /[A-Z]/.test(text)],
  ['number', (text: string) => /[0-9]/.test(text)],
] as const;

/** Choose a password twice. `onSave` throws a message for the person when saving fails. */
export function PasswordForm({ button, email, onSave }: { button: string; email?: string | null; onSave: (password: string) => Promise<void> }) {
  const t = useTranslations('account');
  const [first, setFirst] = useState(''), [second, setSecond] = useState(''), [show, setShow] = useState(false), [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState('');
  const good = RULES.every(([, test]) => test(first)), same = first === second;
  const type = show ? 'text' : 'password';
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true); setFailed('');
    if (!good || !same) return;
    setBusy(true);
    try { await onSave(first); } catch (error) { setFailed(error instanceof Error ? error.message : t('tryAgain')); setBusy(false); }
  };
  return (
    <form className="cq-stack" noValidate onSubmit={submit}>
      {failed && <Alert tone="danger" title={t('notSaved')}>{failed}</Alert>}
      {/* Tells password managers which account this password belongs to. */}
      {email && <input type="email" autoComplete="username" value={email} readOnly hidden />}
      <FormField label={t('newPassword')} error={tried && !good ? t('passwordUnmet') : ''}>
        <Input icon={FiLock} type={type} autoComplete="new-password" value={first} onChange={(event) => setFirst(event.target.value)} endAdornment={<IconButton size="sm" icon={show ? FiEyeOff : FiEye} label={t(show ? 'hidePassword' : 'showPassword')} onClick={() => setShow(!show)} />} />
      </FormField>
      <ul className="cq-rules" aria-label={t('rulesLabel')}>
        {RULES.map(([rule, test]) => { const met = test(first); return <li key={rule} data-met={met || undefined}><Icon small as={met ? FiCheckCircle : FiCircle} />{t(`rule.${rule}`)}<span className="cq-sr">{t(met ? 'ruleMet' : 'ruleUnmet')}</span></li>; })}
      </ul>
      <FormField label={t('typeAgain')} error={tried && good && !same ? t('passwordsDiffer') : ''}>
        <Input icon={FiLock} type={type} autoComplete="new-password" value={second} onChange={(event) => setSecond(event.target.value)} />
      </FormField>
      <Button size="lg" block type="submit" iconEnd={FiArrowRight} isLoading={busy}>{button}</Button>
    </form>
  );
}
