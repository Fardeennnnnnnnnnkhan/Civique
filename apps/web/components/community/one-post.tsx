'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiCornerDownRight, FiEdit2, FiEyeOff, FiFlag, FiMessageCircle, FiMoreHorizontal, FiTrash2 } from 'react-icons/fi';
import { Alert, Button, ButtonLink, Card, DropdownMenu, EmptyState, ErrorState, FormField, IconButton, PageHeader, SkeletonList, Textarea, Timeline, showToast } from '@/components/ui';
import { FeaturePage } from '@/components/public/feature-page';
import { PublicFooter, PublicFrame } from '@/components/public/frame';
import { apiFetch } from '@/lib/api/client';
import type { Comment, MyPage, OnePost, Post } from '@/lib/community';
import { useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';
import { AliasForm, ComplainDialog, PostCard, useProblem } from './parts';

export function OnePostPage({ id, hadSession }: { id: string; hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}>{(user) => <><FeaturePage feature="socio"><One id={id} role={user?.role ?? null} /></FeaturePage><PublicFooter /></>}</PublicFrame>;
}
function One({ id, role }: { id: string; role: string | null }) {
  const t = useTranslations('community');
  const roles = useTranslations('role');
  const locale = useLocale();
  const router = useRouter();
  const citizen = role === 'CITIZEN', official = Boolean(role && role !== 'CITIZEN' && role !== 'FIELD_WORKER');
  const { data, state, missing, reload, refresh } = useLoaded<OnePost>(`/socio/posts/${id}`), me = useLoaded<MyPage>(citizen ? '/socio/me' : null);
  const [own, setOwn] = useState<Post | null>(null), [answering, setAnswering] = useState<string | null>(null);
  const crumbs = [{ label: t('title'), href: '/socio' }, { label: t('post') }];
  if (!data) return <div className="cq-content" data-narrow><PageHeader crumbs={crumbs} title={t('post')} /><Card>{state === 'loading' ? <SkeletonList rows={5} /> : missing ? <EmptyState icon={FiMessageCircle} title={t('gone')} action={<ButtonLink href="/socio" variant="secondary">{t('title')}</ButtonLink>}>{t('goneText')}</EmptyState> : <ErrorState onRetry={reload} />}</Card></div>;
  const post = own ?? data.post, known = new Set(data.comments.map((item) => item.id)), roots = data.comments.filter((item) => !item.parentId || !known.has(item.parentId));
  const change = async () => { await refresh(); setAnswering(null); };
  const line = (item: Comment, deep: boolean) => <CommentLine key={item.id} item={item} deep={deep} mayWrite={citizen && !post.locked} citizen={citizen} onAnswer={() => setAnswering(item.id)} onChange={() => void change()} />;
  return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={crumbs} title={t('postBy', { alias: post.alias })} />
      <PostCard full post={post} signedIn={citizen} onChange={setOwn} onGone={() => router.push('/socio')} />
      {(data.updates.length > 0 || official) && <Card title={t('fromCity')}><div className="cq-stack">{data.updates.length > 0 && <Timeline items={data.updates.map((item) => ({ title: item.message, detail: roles(item.role), time: shortDateTime(item.at, locale) }))} />}{official && <CityForm id={id} onDone={() => void refresh()} />}</div></Card>}
      <Card title={t('commentsLabel', { count: data.comments.length })}><div className="cq-stack" data-gap="6">
        {post.locked && <Alert tone="neutral">{t('lockedText')}</Alert>}
        {roots.length ? <ul className="cq-stack">{roots.map((root) => <li key={root.id} className="cq-stack">{line(root, false)}{data.comments.filter((item) => item.parentId === root.id).map((item) => line(item, true))}{answering && (answering === root.id || data.comments.some((item) => item.id === answering && item.parentId === root.id)) && <Writer id={id} me={me.data ?? null} parentId={answering} onDone={() => void change()} onMe={() => void me.refresh()} onCancel={() => setAnswering(null)} />}</li>)}</ul> : !post.locked && <p className="cq-muted">{t('noComments')}</p>}
        {citizen && !post.locked && !answering && <Writer id={id} me={me.data ?? null} onDone={() => void change()} onMe={() => void me.refresh()} />}
        {!role && <p className="cq-small">{t('signInToJoin')} <ButtonLink href="/signin" size="sm" variant="secondary">{t('signIn')}</ButtonLink></p>}
      </div></Card>
    </div>
  );
}
function CommentLine({ item, deep, mayWrite, citizen, onAnswer, onChange }: { item: Comment; deep: boolean; mayWrite: boolean; citizen: boolean; onAnswer: () => void; onChange: () => void }) {
  const t = useTranslations('community');
  const locale = useLocale();
  const say = useProblem();
  const [editing, setEditing] = useState<string | null>(null), [complaining, setComplaining] = useState(false), [busy, setBusy] = useState(false);
  const run = async (path: string, init: RequestInit, message: string) => { setBusy(true); try { await apiFetch(path, init); showToast(message); setEditing(null); onChange(); } catch (error) { showToast(say(error), 'danger'); } finally { setBusy(false); } };
  return <div className="cq-comment" data-deep={deep || undefined}>
    <div className="cq-row" data-between data-nowrap><span className="cq-small"><strong>{item.alias}</strong>{item.byAuthor && ` (${t('author')})`}<span className="cq-muted">, {shortDateTime(item.at, locale)}{item.edited && `, ${t('edited')}`}</span></span>
      {citizen && <DropdownMenu label={t('more', { alias: item.alias })} trigger={<IconButton type="button" size="sm" icon={FiMoreHorizontal} label={t('more', { alias: item.alias })} />} items={item.mine ? [{ icon: FiEdit2, label: t('edit'), onSelect: () => setEditing(item.body) }, { icon: FiTrash2, label: t('delete'), destructive: true, onSelect: () => void run(`/socio/comments/${item.id}`, { method: 'DELETE' }, t('deleted')) }] : [{ icon: FiFlag, label: t('complain'), onSelect: () => setComplaining(true) }, { icon: FiEyeOff, label: t('hidePerson'), onSelect: () => void run('/socio/controls', { method: 'POST', body: JSON.stringify({ commentId: item.id }) }, t('hidden', { alias: item.alias })) }]} />}</div>
    {editing === null ? <p className="cq-posttext">{item.body}</p> : <div className="cq-stack" data-gap="2"><Textarea rows={2} maxLength={500} aria-label={t('edit')} value={editing} onChange={(event) => setEditing(event.target.value)} /><div className="cq-row"><Button type="button" size="sm" isLoading={busy} onClick={() => void run(`/socio/comments/${item.id}`, { method: 'PATCH', body: JSON.stringify({ body: editing }) }, t('changed'))}>{t('saveName')}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button></div></div>}
    {mayWrite && editing === null && <Button type="button" size="sm" variant="ghost" icon={FiCornerDownRight} onClick={onAnswer}>{t('answer')}</Button>}
    {complaining && <ComplainDialog target={{ commentId: item.id }} onClose={() => setComplaining(false)} />}
  </div>;
}
function Writer({ id, me, parentId, onDone, onMe, onCancel }: { id: string; me: MyPage | null; parentId?: string; onDone: () => void; onMe: () => void; onCancel?: () => void }) {
  const t = useTranslations('community');
  const say = useProblem();
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  if (!me) return null;
  if (me.pausedUntil) return <Alert tone="neutral">{t('problem.PAUSED')}</Alert>;
  if (!me.alias) return <AliasForm alias={null} onDone={onMe} />;
  const send = async () => { setBusy(true); setProblem(''); try { await apiFetch(`/socio/posts/${id}/comments`, { method: 'POST', body: JSON.stringify({ body: text, parentId: parentId ?? null }) }); setText(''); onDone(); } catch (error) { setProblem(say(error)); } finally { setBusy(false); } };
  return <div className="cq-stack" data-gap="2"><FormField label={t(parentId ? 'yourAnswer' : 'yourComment')} hint={t('asName', { alias: me.alias })} error={problem}><Textarea rows={2} maxLength={500} value={text} onChange={(event) => setText(event.target.value)} /></FormField><div className="cq-row"><Button type="button" size="sm" isLoading={busy} disabled={text.trim().length < 2} onClick={() => void send()}>{t('send')}</Button>{onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('cancel')}</Button>}</div></div>;
}
function CityForm({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useTranslations('community');
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const send = async () => { setBusy(true); setProblem(''); try { await apiFetch(`/socio/posts/${id}/updates`, { method: 'POST', body: JSON.stringify({ message: text }) }); setText(''); showToast(t('citySent')); onDone(); } catch (error) { setProblem((error as Error).message); } finally { setBusy(false); } };
  return <div className="cq-stack" data-gap="2"><FormField label={t('cityWrite')} hint={t('cityHint')} error={problem}><Textarea rows={2} maxLength={500} value={text} onChange={(event) => setText(event.target.value)} /></FormField><div><Button type="button" size="sm" isLoading={busy} disabled={text.trim().length < 5} onClick={() => void send()}>{t('send')}</Button></div></div>;
}
