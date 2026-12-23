'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiArrowRight, FiCopy, FiShield } from 'react-icons/fi';
import { renderSVG } from 'uqr';
import { AuthPage, InlineError } from '@/components/account/auth-page';
import { useOnOpen } from '@/components/account/use-link';
import { Button, Card, Checkbox, ErrorState, FormField, Input, SkeletonList, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';

const post = <T,>(path: string, body: object = {}) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** Drawn in the browser, so the secret is never sent to an image service. */
function SetupCode({ url }: { url: string }) {
  const t = useTranslations('account');
  const source = useMemo(() => `data:image/svg+xml,${encodeURIComponent(renderSVG(url, { ecc: 'M', border: 2 }))}`, [url]);
  // eslint-disable-next-line @next/next/no-img-element -- an inline drawing; there is nothing to optimise
  return <img className="cq-qr" src={source} alt={t('qrLabel')} />;
}

function SaveCodes({ codes }: { codes: string[] }) {
  const t = useTranslations('account');
  const router = useRouter();
  const [saved, setSaved] = useState(false), [tried, setTried] = useState(false);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    if (!saved) window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saved]);
  const copy = () => navigator.clipboard.writeText(codes.join('\n')).then(() => showToast(t('codesCopied')), () => showToast(t('copyFailed'), 'danger'));
  const finish = () => { setTried(true); if (saved) router.replace('/admin'); };
  return (
    <AuthPage title={t('codesTitle')} intro={t('codesText')} line="twoStep">
      <Card className="p-5"><ul className="cq-codes cq-mono">{codes.map((code) => <li key={code}>{code}</li>)}</ul></Card>
      <Button variant="secondary" icon={FiCopy} block onClick={copy}>{t('copyCodes')}</Button>
      <Checkbox checked={saved} onChange={(event) => setSaved(event.target.checked)} label={t('codesSaved')} />
      {tried && !saved && <InlineError>{t('codesUnsaved')}</InlineError>}
      <Button size="lg" block onClick={finish}>{t('finish')}</Button>
    </AuthPage>
  );
}

export default function TwoStepSetupPage() {
  const t = useTranslations('account');
  const router = useRouter();
  const { data, error, retry } = useOnOpen(() => post<{ secret: string; otpauthUrl: string }>('/auth/mfa/enroll'));
  const [code, setCode] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [codes, setCodes] = useState<string[]>();
  const { status, code: reason } = (error ?? {}) as Partial<ApiError>;
  const leave = reason === 'MFA_ALREADY_ENABLED' ? '/admin' : reason === 'OFFICIAL_MFA_REQUIRED' ? '/' : status === 401 || status === 403 ? '/signin' : '';
  useEffect(() => { if (leave) router.replace(leave); }, [leave, router]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6) return setProblem(t('codeShort'));
    setBusy(true);
    try { setCodes((await post<{ recoveryCodes: string[] }>('/auth/mfa/confirm', { code })).recoveryCodes); }
    catch (failure) { setProblem((failure as ApiError).code === 'MFA_INVALID' ? t('codeWrong') : t('tryAgain')); }
    finally { setBusy(false); }
  };

  if (codes) return <SaveCodes codes={codes} />;
  return (
    <AuthPage title={t('twoStepTitle')} intro={t('twoStepText')} line="twoStep">
      {error && !leave ? <ErrorState onRetry={retry} /> : !data ? <SkeletonList rows={4} /> : <>
        <div className="cq-scan">
          <SetupCode url={data.otpauthUrl} />
          <div className="cq-stack" data-gap="2"><p>{t.rich('scan', { strong: (text) => <strong>{text}</strong> })}</p><p className="cq-small cq-muted">{t('cannotScan')}</p><p className="cq-mono cq-strong cq-small">{data.secret.match(/.{1,4}/g)?.join(' ')}</p></div>
        </div>
        <form className="cq-stack" noValidate onSubmit={submit}>
          <FormField label={t('codeLabel')} hint={t('codeHint')} error={problem}><Input icon={FiShield} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setProblem(''); }} /></FormField>
          <Button size="lg" block type="submit" iconEnd={FiArrowRight} isLoading={busy}>{t('continue')}</Button>
        </form>
      </>}
    </AuthPage>
  );
}
