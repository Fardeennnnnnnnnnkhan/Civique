'use client';

import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiBookmark, FiEyeOff, FiFlag, FiHeart, FiMapPin, FiMessageCircle, FiMoreHorizontal, FiShare2, FiUsers } from 'react-icons/fi';
import { Alert, Button, Checkbox, Dialog, DropdownMenu, FormField, Icon, IconButton, Input, RadioGroup, Select, StatusBadge, Textarea, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { COMPLAINTS, problemOf } from '@/lib/community';
import type { MyPage, Post } from '@/lib/community';
import { incidentTitle, useCategoryLabel } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

/** What the server refused, in the reader's language. */
export function useProblem() {
  const t = useTranslations('community.problem');
  return useCallback((error: unknown) => { const code = problemOf(error); return code ? t(code) : (error as Error).message; }, [t]);
}
type Target = { postId?: string; commentId?: string };

/** Marks change at once and go back when the server refuses. */
export function PostCard({ post, full, signedIn, onChange, onGone }: { post: Post; full?: boolean; signedIn: boolean; onChange: (post: Post) => void; onGone: () => void }) {
  const t = useTranslations('community');
  const label = useCategoryLabel();
  const locale = useLocale();
  const router = useRouter();
  const say = useProblem();
  const [open, setOpen] = useState<'complain' | 'hide' | 'withdraw' | ''>(''), [busy, setBusy] = useState(false);
  const ask = () => router.push('/signin');
  const mark = async (path: 'reactions' | 'corroborations' | 'save', on: boolean, next: Partial<Post>) => {
    if (!signedIn) return ask();
    onChange({ ...post, ...next });
    try { await apiFetch(`/socio/posts/${post.id}/${path}`, { method: on ? 'POST' : 'DELETE', body: on ? '{}' : undefined }); } catch (error) { onChange(post); showToast(say(error), 'danger'); }
  };
  const share = async () => { const url = `${window.location.origin}/socio/${post.id}`; try { if (navigator.share) await navigator.share({ url, title: incidentTitle({ category: post.category }, label) }); else { await navigator.clipboard.writeText(url); showToast(t('copied')); } } catch { /* The person closed the share sheet. */ } };
  const run = async (path: string, body: object, message: string) => { setBusy(true); try { await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }); showToast(message); setOpen(''); onGone(); } catch (error) { showToast(say(error), 'danger'); } finally { setBusy(false); } };
  const place = [label(post.category), post.ward].filter(Boolean).join(', ');
  return (
    <article className="cq-card cq-post" aria-label={t('postBy', { alias: post.alias })}>
      <header className="cq-row" data-between data-nowrap><span className="cq-grow"><span className="cq-strong">{post.alias}</span><span className="cq-small cq-muted block">{shortDateTime(post.at, locale)}</span></span><StatusBadge status={post.status} />
        <DropdownMenu label={t('more', { alias: post.alias })} trigger={<IconButton type="button" icon={FiMoreHorizontal} label={t('more', { alias: post.alias })} />} items={[{ icon: FiMapPin, label: t('onMap'), onSelect: () => router.push(`/map?problem=${post.incidentId}`) }, ...(post.mine ? [{ icon: FiEyeOff, label: t('withdraw'), destructive: true, onSelect: () => setOpen('withdraw') }] : [{ icon: FiFlag, label: t('complain'), onSelect: () => (signedIn ? setOpen('complain') : ask()) }, { icon: FiEyeOff, label: t('hidePerson'), onSelect: () => (signedIn ? setOpen('hide') : ask()) }])]} /></header>
      <p className="cq-posttext">{post.text}</p>
      {full ? <p className="cq-small cq-muted">{place}, {post.trackingId}</p> : <Link href={`/socio/${post.id}`} className="cq-link cq-small">{place}</Link>}
      <footer className="cq-row">
        <Button type="button" size="sm" variant={post.affected ? 'primary' : 'secondary'} icon={FiUsers} aria-pressed={post.affected} disabled={post.mine} onClick={() => void mark('corroborations', !post.affected, { affected: !post.affected, affectedCount: post.affectedCount + (post.affected ? -1 : 1) })}>{t('affected', { count: post.affectedCount })}</Button>
        <Button type="button" size="sm" variant={post.supported ? 'primary' : 'ghost'} icon={FiHeart} aria-pressed={post.supported} disabled={post.mine} aria-label={t('supportLabel', { count: post.supports })} onClick={() => void mark('reactions', !post.supported, { supported: !post.supported, supports: post.supports + (post.supported ? -1 : 1) })}>{post.supports}</Button>
        {!full && <Link href={`/socio/${post.id}`} className="cq-row cq-small cq-postlink" aria-label={t('commentsLabel', { count: post.comments })}><Icon as={FiMessageCircle} small />{post.comments}</Link>}
        <span className="cq-grow" /><IconButton type="button" icon={FiBookmark} label={t(post.saved ? 'unsave' : 'save')} aria-pressed={post.saved} onClick={() => void mark('save', !post.saved, { saved: !post.saved })} /><IconButton type="button" icon={FiShare2} label={t('share')} onClick={() => void share()} />
      </footer>
      {open === 'complain' && <ComplainDialog target={{ postId: post.id }} onClose={() => setOpen('')} />}
      {open === 'hide' && <Dialog open title={t('hideTitle', { alias: post.alias })} description={t('hideText')} onClose={() => setOpen('')} actions={<Button type="button" isLoading={busy} onClick={() => void run('/socio/controls', { postId: post.id }, t('hidden', { alias: post.alias }))}>{t('hidePerson')}</Button>} />}
      {open === 'withdraw' && <Dialog open title={t('withdrawTitle')} description={t('withdrawText')} onClose={() => setOpen('')} actions={<Button type="button" variant="destructive" isLoading={busy} onClick={() => void run(`/socio/posts/${post.id}/revoke`, {}, t('withdrawn'))}>{t('withdraw')}</Button>} />}
    </article>
  );
}

export function ComplainDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const t = useTranslations('community');
  const say = useProblem();
  const [reason, setReason] = useState<string>(''), [note, setNote] = useState(''), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const send = async () => { setTried(true); if (!reason) return; setBusy(true); setProblem(''); try { await apiFetch('/socio/content-reports', { method: 'POST', body: JSON.stringify({ ...target, reason, note: note.trim() || null }) }); showToast(t('complained')); onClose(); } catch (error) { setProblem(say(error)); setBusy(false); } };
  return <Dialog open title={t('complain')} description={t('complainText')} onClose={onClose} actions={<Button type="button" isLoading={busy} onClick={() => void send()}>{t('send')}</Button>}><div className="cq-stack">
    {problem && <Alert tone="danger">{problem}</Alert>}
    <RadioGroup label={t('whatWrong')} value={reason} onChange={setReason} options={COMPLAINTS.map((value) => ({ value, label: t(`reason.${value}`) }))} />{tried && !reason && <p className="cq-error" role="alert">{t('needReason')}</p>}
    <FormField label={t('note')} optional><Textarea rows={2} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></FormField>
  </div></Dialog>;
}

export function AliasForm({ alias, onDone, children }: { alias: string | null; onDone: (alias: string) => void; children?: ReactNode }) {
  const t = useTranslations('community');
  const say = useProblem();
  const [value, setValue] = useState(alias ?? ''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const save = async () => { setBusy(true); setProblem(''); try { await apiFetch('/socio/me/alias', { method: 'PUT', body: JSON.stringify({ alias: value.trim() }) }); onDone(value.trim()); showToast(t('nameSaved')); } catch (error) { setProblem(say(error)); } finally { setBusy(false); } };
  return <div className="cq-stack" data-gap="3"><FormField label={t('publicName')} hint={t('publicNameHint')} error={problem}><Input value={value} maxLength={30} autoComplete="off" onChange={(event) => setValue(event.target.value)} /></FormField><div className="cq-row"><Button type="button" variant="secondary" isLoading={busy} disabled={!value.trim() || value.trim() === alias} onClick={() => void save()}>{t('saveName')}</Button>{children}</div></div>;
}

/** Public words are written here, and nothing is taken from the report. The person sees exactly what others will see. */
export function PublishDialog({ me, reportId, onClose, onDone }: { me: MyPage; reportId?: string; onClose: () => void; onDone: (id: string) => void }) {
  const t = useTranslations('community');
  const label = useCategoryLabel();
  const locale = useLocale();
  const say = useProblem();
  const [alias, setAlias] = useState(me.alias), [chosen, setChosen] = useState(reportId ?? me.reports[0]?.id ?? ''), [text, setText] = useState(''), [agreed, setAgreed] = useState(false), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const report = me.reports.find((item) => item.id === chosen);
  const reports = me.reports.map((item) => ({ value: item.id, label: [label(item.category), item.ward].filter(Boolean).join(', '), hint: `${item.trackingId}, ${shortDateTime(item.at, locale)}` }));
  const send = async () => {
    setTried(true);
    if (!chosen || text.trim().length < 10 || !agreed) return;
    setBusy(true); setProblem('');
    try { onDone((await apiFetch<{ id: string }>('/socio/publish', { method: 'POST', body: JSON.stringify({ reportId: chosen, text: text.trim(), consent: me.consent }) })).id); } catch (error) { setProblem(say(error)); setBusy(false); }
  };
  if (!me.reports.length) return <Dialog open title={t('publish')} onClose={onClose}><p>{t('noReports')}</p></Dialog>;
  return <Dialog open title={t('publish')} description={t('publishText')} onClose={onClose} actions={alias ? <Button type="button" isLoading={busy} onClick={() => void send()}>{t('publishNow')}</Button> : undefined}>
    {!alias ? <AliasForm alias={null} onDone={setAlias} /> : <div className="cq-stack" data-gap="6">
      {problem && <Alert tone="danger">{problem}</Alert>}
      {me.reports.length <= 5 ? <RadioGroup label={t('whichReport')} value={chosen} onChange={setChosen} options={reports} /> : <FormField label={t('whichReport')}><Select value={chosen} onChange={(event) => setChosen(event.target.value)} options={reports.map((item) => ({ value: item.value, label: `${item.label}, ${item.hint}` }))} /></FormField>}
      <FormField label={t('yourWords')} hint={t('yourWordsHint', { count: 600 - text.length })} error={tried && text.trim().length < 10 ? t('problem.SHORT') : ''}><Textarea rows={4} maxLength={600} value={text} onChange={(event) => setText(event.target.value)} /></FormField>
      <Alert tone="neutral" title={t('othersSee')}><p>{[alias, report && label(report.category), report?.ward].filter(Boolean).join(', ')}</p><p>{text.trim() || '…'}</p><p className="cq-small cq-muted mt-2">{t('notSeen')}</p></Alert>
      <div><Checkbox label={t('agree')} checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />{tried && !agreed && <p className="cq-error" role="alert">{t('needAgree')}</p>}</div>
    </div>}
  </Dialog>;
}
export function Rules() {
  const t = useTranslations('community.rules');
  return <ul className="cq-stack" data-gap="2">{(['a', 'b', 'c', 'd', 'e'] as const).map((key) => <li key={key}>{t(key)}</li>)}</ul>;
}
