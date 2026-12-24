'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiBell, FiCopy, FiHelpCircle, FiLock, FiMail, FiMonitor, FiShield, FiSmartphone, FiUser } from 'react-icons/fi';
import { Button, ButtonLink, Card, Dialog, EmptyState, ErrorState, FormField, Icon, Input, NavLink, PageHeader, RadioGroup, Select, SkeletonList, Switch, showToast } from '@/components/ui';
import { apiDownload, apiFetch, logout } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { saveLocale, shortDate, toLocale } from '@/lib/locale';
import { clearDraft } from '@/lib/report/draft';
import { useSessionUser } from '@/lib/session-user';
import Shell from '../components/Shell';

type Account = { email: string; displayName: string | null; role: string; department: string | null; ward: string | null; twoStep: boolean; recoveryCodesLeft: number; emailProgress: boolean; emailAction: boolean };
type Session = { id: string; device: string | null; createdAt: string; lastUsedAt: string | null; current: boolean };
const SECTIONS = [
  { id: 'details', icon: FiUser, shows: () => true },
  { id: 'updates', icon: FiBell, shows: (account: Account) => account.role === 'CITIZEN' },
  { id: 'devices', icon: FiSmartphone, shows: () => true },
  { id: 'twoStep', icon: FiShield, shows: (account: Account) => account.twoStep },
  { id: 'data', icon: FiLock, shows: (account: Account) => account.role === 'CITIZEN' },
] as const;
type Part = { account: Account; onSaved: (account: Account) => void };
const change = (body: object) => apiFetch<{ account: Account }>('/account', { method: 'PATCH', body: JSON.stringify(body) });

export default function ProfilePage() {
  const t = useTranslations('profile');
  const shell = useTranslations('shell');
  const router = useRouter();
  const { user, checked, forget } = useSessionUser();
  const [account, setAccount] = useState<Account | null>(null), [failed, setFailed] = useState(false), [chosen, setSection] = useState(() => (typeof window === 'undefined' ? 'details' : window.location.hash.slice(1)));
  const load = useCallback(() => { apiFetch<{ account: Account }>('/account').then((data) => { setAccount(data.account); setFailed(false); }).catch(() => setFailed(true)); }, []);
  const signedIn = Boolean(user);
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);
  const sections = account ? SECTIONS.filter((item) => item.shows(account)) : [];
  const section = sections.find((item) => item.id === chosen)?.id ?? 'details';
  const part = account && { account, onSaved: setAccount };
  return (
    <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(() => { forget(); router.push('/signin'); })}>
      <div className="cq-content"><PageHeader title={t('title')} />
        {checked && !user ? <Card><EmptyState icon={FiLock} title={t('signInTitle')} action={<ButtonLink href="/signin">{shell('signIn')}</ButtonLink>} /></Card>
          : !part ? <Card flush>{failed ? <ErrorState onRetry={load} /> : <SkeletonList rows={4} />}</Card>
          : <div className="cq-settings">
            <nav aria-label={t('sections')}>{sections.map((item) => <NavLink key={item.id} item={{ label: t(item.id), href: `#${item.id}`, icon: item.icon, active: item.id === section }} onNavigate={() => setSection(item.id)} />)}</nav>
            <div className="cq-stack">
              <div className="cq-settingspick"><Select aria-label={t('sections')} value={section} onChange={(event) => setSection(event.target.value)} options={sections.map((item) => ({ value: item.id, label: t(item.id) }))} /></div>
              {section === 'details' && <Details {...part} />}
              {section === 'updates' && <Updates {...part} />}
              {section === 'devices' && <Devices />}
              {section === 'twoStep' && <RecoveryCodes {...part} />}
              {section === 'data' && <YourData onDeleted={() => { forget(); router.replace('/'); }} />}
            </div>
          </div>}
      </div>
    </Shell>
  );
}

function Details({ account, onSaved }: Part) {
  const t = useTranslations('profile');
  const roles = useTranslations('role');
  const router = useRouter();
  const locale = useLocale();
  const [name, setName] = useState(account.displayName ?? ''), [language, setLanguage] = useState<string>(locale), [busy, setBusy] = useState(false), [sending, setSending] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      onSaved((await change({ displayName: name, locale: toLocale(language) })).account);
      if (language !== locale) { saveLocale(toLocale(language)); router.refresh(); }
      showToast(t('saved'));
    } catch { showToast(t('failed'), 'danger'); } finally { setBusy(false); }
  };
  const changePassword = async () => {
    setSending(true);
    try { await apiFetch('/auth/password-recovery/request', { method: 'POST', body: JSON.stringify({ email: account.email }) }); showToast(t('passwordSent')); }
    catch (error) { showToast((error as Error).message, 'danger'); } finally { setSending(false); }
  };
  return <Card title={t('details')} description={t(account.role === 'CITIZEN' ? 'detailsNote' : 'detailsNoteOfficial')}><form className="cq-stack" data-gap="6" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {account.role !== 'CITIZEN' && <dl className="cq-dl"><div><dt>{t('role')}</dt><dd>{roles(account.role as 'FIELD_WORKER')}</dd></div>{account.department && <div><dt>{t('department')}</dt><dd>{account.department}</dd></div>}{account.ward && <div><dt>{t('ward')}</dt><dd>{account.ward}</dd></div>}</dl>}
    <FormField label={t('name')} optional><Input autoComplete="name" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></FormField>
    <FormField label={t('email')} hint={t('emailConfirmed')}><Input icon={FiMail} type="email" value={account.email} readOnly /></FormField>
    <RadioGroup label={t('language')} value={language} onChange={setLanguage} options={[{ value: 'en', label: 'English' }, { value: 'hi', label: 'हिन्दी' }]} />
    <div className="cq-actions"><Button type="button" variant="secondary" isLoading={sending} onClick={() => void changePassword()}>{t('changePassword')}</Button><Button type="submit" isLoading={busy}>{t('save')}</Button></div>
  </form></Card>;
}

function Updates({ account, onSaved }: Part) {
  const t = useTranslations('profile');
  const flip = async (key: 'emailProgress' | 'emailAction', value: boolean) => {
    onSaved({ ...account, [key]: value });
    try { await change({ [key]: value }); showToast(t('saved')); } catch { onSaved(account); showToast(t('failed'), 'danger'); }
  };
  return <Card title={t('updates')} description={t('updatesNote')}><div className="cq-stack">
    <Switch label={t('moves')} hint={t('movesHint')} checked={account.emailProgress} onChange={(event) => void flip('emailProgress', event.target.checked)} />
    <Switch label={t('answer')} hint={t('answerHint')} checked={account.emailAction} onChange={(event) => void flip('emailAction', event.target.checked)} />
    <p className="cq-small cq-muted">{t('alwaysInside')}</p>
  </div></Card>;
}

function Devices() {
  const t = useTranslations('profile');
  const locale = useLocale();
  const [sessions, setSessions] = useState<Session[] | null>(null), [failed, setFailed] = useState(false), [leaving, setLeaving] = useState('');
  const load = useCallback(() => { apiFetch<{ sessions: Session[] }>('/auth/sessions').then((data) => { setSessions(data.sessions); setFailed(false); }).catch(() => setFailed(true)); }, []);
  useEffect(load, [load]);
  const signOut = async (id: string) => {
    setLeaving(id);
    try { await apiFetch(`/auth/sessions/${id}`, { method: 'DELETE' }); showToast(t('signedOut')); load(); } catch { showToast(t('failed'), 'danger'); } finally { setLeaving(''); }
  };
  return <Card title={t('devices')} description={t('devicesNote')}>{failed ? <ErrorState onRetry={load} /> : !sessions ? <SkeletonList rows={2} />
    : <ul>{[...sessions].sort((a, b) => Number(b.current) - Number(a.current)).map((session) => {
      const name = session.device ?? t('unknownDevice');
      return <li key={session.id} className="cq-linkrow"><Icon as={!session.device ? FiHelpCircle : /Android|iPhone|iPad/.test(session.device) ? FiSmartphone : FiMonitor} /><div className="cq-grow"><p className="cq-strong">{name}</p><p className="cq-small cq-muted">{session.current ? t('thisDevice') : t('lastUsed', { date: shortDate(session.lastUsedAt ?? session.createdAt, locale) })}</p></div>{!session.current && <Button type="button" size="sm" variant="secondary" isLoading={leaving === session.id} aria-label={t('signOutFrom', { device: name })} onClick={() => void signOut(session.id)}>{t('signOut')}</Button>}</li>;
    })}</ul>}</Card>;
}

function RecoveryCodes({ account, onSaved }: Part) {
  const t = useTranslations('profile');
  const [code, setCode] = useState(''), [wrong, setWrong] = useState(false), [busy, setBusy] = useState(false), [codes, setCodes] = useState<string[]>([]);
  const renew = async () => {
    setWrong(false);
    if (!/^\d{6}$/.test(code)) { setWrong(true); return; }
    setBusy(true);
    try {
      const { recoveryCodes } = await apiFetch<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', body: JSON.stringify({ code }) });
      setCodes(recoveryCodes); setCode('');
      onSaved({ ...account, recoveryCodesLeft: recoveryCodes.length });
    } catch (error) { if ((error as ApiError).code === 'MFA_INVALID') setWrong(true); else showToast((error as Error).message, 'danger'); } finally { setBusy(false); }
  };
  const copy = () => navigator.clipboard.writeText(codes.join('\n')).then(() => showToast(t('codesCopied')), () => showToast(t('copyFailed'), 'danger'));
  return <Card title={t('twoStep')} description={t('codesNote')}><div className="cq-stack">
    <p className="cq-strong">{t('codesLeft', { count: account.recoveryCodesLeft })}</p>
    {codes.length ? <><p className="cq-muted" role="status">{t('newCodesReady')}</p><ul className="cq-codes cq-mono">{codes.map((item) => <li key={item}>{item}</li>)}</ul><div><Button type="button" variant="secondary" icon={FiCopy} onClick={() => void copy()}>{t('copyCodes')}</Button></div></>
      : <form className="cq-stack" noValidate onSubmit={(event) => { event.preventDefault(); void renew(); }}><FormField label={t('appCode')} hint={t('newCodesHint')} error={wrong ? t('appCodeWrong') : ''}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} /></FormField><div><Button type="submit" isLoading={busy}>{t('newCodes')}</Button></div></form>}
  </div></Card>;
}

function YourData({ onDeleted }: { onDeleted: () => void }) {
  const t = useTranslations('profile');
  const [copying, setCopying] = useState(false), [asking, setAsking] = useState(false), [typed, setTyped] = useState(''), [deleting, setDeleting] = useState(false);
  const copy = async () => {
    setCopying(true);
    try { await apiDownload('/account/copy', 'civique-my-data.html'); showToast(t('copyReady')); }
    catch (error) { showToast(t((error as ApiError).status === 429 ? 'copyLimit' : 'failed'), 'danger'); } finally { setCopying(false); }
  };
  const remove = async () => {
    setDeleting(true);
    try {
      await apiFetch('/account/delete', { method: 'POST', body: JSON.stringify({ confirm: typed }) });
      await clearDraft();
      showToast(t('deleted'));
      onDeleted();
    } catch { showToast(t('failed'), 'danger'); setDeleting(false); }
  };
  return <Card title={t('data')}>
    <ul>
      <li className="cq-linkrow"><div className="cq-grow" style={{ minWidth: 200 }}><p className="cq-strong">{t('copyTitle')}</p><p className="cq-small cq-muted">{t('copyText')}</p></div><Button type="button" size="sm" variant="secondary" isLoading={copying} onClick={() => void copy()}>{t('copyButton')}</Button></li>
      <li className="cq-linkrow"><div className="cq-grow" style={{ minWidth: 200 }}><p className="cq-strong">{t('deleteTitle')}</p><p className="cq-small cq-muted">{t('deleteText')}</p></div><Button type="button" size="sm" variant="destructive" onClick={() => setAsking(true)}>{t('deleteButton')}</Button></li>
    </ul>
    <Dialog open={asking} title={t('deleteAsk')} description={t('deleteWarn')} onClose={() => { setAsking(false); setTyped(''); }} actions={<><Button type="button" variant="secondary" onClick={() => { setAsking(false); setTyped(''); }}>{t('keep')}</Button><Button type="button" variant="destructive" disabled={typed !== 'DELETE'} isLoading={deleting} onClick={() => void remove()}>{t('deleteButton')}</Button></>}>
      <FormField label={t('typeDelete')}><Input autoComplete="off" autoCapitalize="characters" value={typed} onChange={(event) => setTyped(event.target.value)} /></FormField>
    </Dialog>
  </Card>;
}
