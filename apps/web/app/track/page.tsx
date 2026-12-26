'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiArrowRight, FiChevronDown, FiHash, FiKey } from 'react-icons/fi';
import { Alert, Button, Card, FormField, Icon, Input, PageHeader , CityMapArt } from '@/components/ui';
import { apiFetch, logout } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { saveTrackKeys } from '@/lib/report/progress';
import { useSessionUser } from '@/lib/session-user';
import Shell from '../components/Shell';

/** Opens a report that was sent without an account. */
export default function TrackPage() {
  const t = useTranslations('track');
  const router = useRouter();
  const { user, forget } = useSessionUser();
  const [number, setNumber] = useState(''), [code, setCode] = useState('');
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<'missing' | 'locked' | 'other' | null>(null);
  const badNumber = !/^CIV-[A-Z]+-\d{4,}$/i.test(number.trim()), badCode = !/^[A-Z0-9]{8}$/i.test(code.replace(/[\s-]/g, ''));

  const open = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true); setProblem(null);
    if (badNumber || badCode) return;
    const keys = { trackingNumber: number.trim().toUpperCase(), secretCode: code.trim().toUpperCase() };
    setBusy(true);
    try {
      await apiFetch('/reports/track', { method: 'POST', body: JSON.stringify(keys) });
      saveTrackKeys(keys);
      router.push('/track/report');
    } catch (error) {
      const { status } = error as ApiError;
      setProblem(status === 404 ? 'missing' : status === 429 ? 'locked' : 'other');
      setBusy(false);
    }
  };

  return (
    <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(forget)}><div className="cq-content cq-split"><div className="cq-stack" data-gap="6">
      <PageHeader title={t('title')} note={t('note')} />
      <div role="alert" className="empty:hidden">
        {problem === 'locked' && <Alert tone="warning" title={t('lockedTitle')}>{t('lockedText')}</Alert>}
        {problem === 'missing' && <Alert tone="danger" title={t('missingTitle')}>{t('missingText')}</Alert>}
        {problem === 'other' && <Failed />}
      </div>
      <Card className="p-5"><form className="cq-stack" noValidate onSubmit={(event) => void open(event)}>
        <FormField label={t('number')} error={tried && badNumber ? t('numberError') : ''}><Input icon={FiHash} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="CIV-IND-204121" value={number} onChange={(event) => setNumber(event.target.value)} /></FormField>
        <FormField label={t('code')} hint={t('codeHint')} error={tried && badCode ? t('codeError') : ''}><Input icon={FiKey} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7QM-29XD" value={code} onChange={(event) => setCode(event.target.value)} /></FormField>
        <Button size="lg" type="submit" isLoading={busy} iconEnd={FiArrowRight}>{t('open')}</Button>
      </form></Card>
      <div>{([['lostCode', 'lostCodeText'], ['haveAccount', 'haveAccountText']] as const).map(([question, answer]) => <details key={question} className="cq-faq"><summary>{t(question)}<Icon as={FiChevronDown} /></summary><p className="cq-muted">{t(answer)}</p></details>)}</div>
    </div><aside className="cq-splitart"><CityMapArt /></aside></div></Shell>
  );
}

function Failed() {
  const t = useTranslations('state');
  return <Alert tone="danger" title={t('errorTitle')}>{t('errorText')}</Alert>;
}
