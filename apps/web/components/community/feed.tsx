'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCheck, FiEdit3, FiPlus, FiSearch, FiUser, FiUsers } from 'react-icons/fi';
import { Button, ButtonLink, Card, EmptyState, ErrorState, Input, PageHeader, Select, SkeletonList, Tabs, showToast } from '@/components/ui';
import { FeaturePage } from '@/components/public/feature-page';
import { PublicFooter, PublicFrame } from '@/components/public/frame';
import { apiFetch } from '@/lib/api/client';
import type { MyPage, Post } from '@/lib/community';
import { CATEGORIES, useCategoryLabel, useLoaded } from '@/lib/incidents';
import { PostCard, PublishDialog, Rules } from './parts';

const TABS = ['new', 'support', 'fixed', 'following', 'saved'] as const;
type Page = { posts: Post[]; next: string | null };

export function CommunityPage({ hadSession }: { hadSession: boolean }) {
  return <PublicFrame hadSession={hadSession}>{(user) => <><FeaturePage feature="socio"><Feed citizen={user?.role === 'CITIZEN'} /></FeaturePage><PublicFooter /></>}</PublicFrame>;
}
function Feed({ citizen }: { citizen: boolean }) {
  const t = useTranslations('community');
  const label = useCategoryLabel();
  const router = useRouter();
  const asked = useSearchParams().get('report');
  const wards = useLoaded<{ wards: Array<{ id: string; name: string }> }>('/geography/wards'), me = useLoaded<MyPage>(citizen ? '/socio/me' : null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('new'), [category, setCategory] = useState(''), [ward, setWard] = useState(''), [words, setWords] = useState(''), [search, setSearch] = useState('');
  const [page, setPage] = useState<Page | null>(null), [failed, setFailed] = useState(false), [more, setMore] = useState(false), [writing, setWriting] = useState(Boolean(asked));
  const turn = useRef(0);
  const read = useCallback((cursor?: string) => apiFetch<Page>(`/socio?${new URLSearchParams({ sort: tab === 'support' ? 'support' : 'new', state: tab === 'fixed' ? 'fixed' : '', saved: String(tab === 'saved'), following: String(tab === 'following'), category: category.replace(/^OTHERS$/, 'OTHER'), wardId: ward, search, ...(cursor ? { cursor } : {}) })}`), [tab, category, ward, search]);
  const load = useCallback(async () => { const mine = ++turn.current; setFailed(false); try { const next = await read(); if (mine === turn.current) setPage(next); } catch { if (mine === turn.current) setFailed(true); } }, [read]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer of the server is what this effect waits for
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const timer = setTimeout(() => setSearch(words.trim()), 300); return () => clearTimeout(timer); }, [words]);
  const add = async () => { if (!page?.next) return; setMore(true); try { const next = await read(page.next); setPage((old) => old && { posts: [...old.posts, ...next.posts.filter((post) => !old.posts.some((item) => item.id === post.id))], next: next.next }); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setMore(false); } };
  const change = (post: Post) => setPage((old) => old && { ...old, posts: old.posts.map((item) => (item.id === post.id ? post : item)) });
  const toggle = async (type: 'WARD' | 'CATEGORY', key: string, on: boolean) => { try { await apiFetch(on ? '/socio/follows' : `/socio/follows/${type}/${key}`, on ? { method: 'POST', body: JSON.stringify({ scopeType: type, scopeKey: key }) } : { method: 'DELETE' }); await me.refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  const picked = [...(category ? [{ type: 'CATEGORY' as const, key: category.replace(/^OTHERS$/, 'OTHER'), name: label(category) }] : []), ...(ward ? [{ type: 'WARD' as const, key: ward, name: wards.data?.wards.find((item) => item.id === ward)?.name ?? '' }] : [])];
  const filtered = Boolean(category || ward || search);
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('intro')} actions={citizen ? <><ButtonLink href="/socio/mine" variant="secondary" icon={FiUser}>{t('mine')}</ButtonLink><Button type="button" icon={FiEdit3} onClick={() => setWriting(true)}>{t('publish')}</Button></> : undefined} />
      <div className="cq-two">
        <div className="cq-stack">
          <Tabs label={t('title')} value={tab} onChange={(id) => setTab(TABS.find((item) => item === id) ?? 'new')} items={TABS.filter((id) => (id !== 'saved' && id !== 'following') || citizen).map((id) => ({ id, label: t(`tab.${id}`) }))} />
          <div className="cq-toolbar cq-plainbar"><Input className="cq-search" size="sm" icon={FiSearch} type="search" aria-label={t('search')} placeholder={t('search')} value={words} onChange={(event) => setWords(event.target.value)} />
            <Select size="sm" aria-label={t('allTypes')} value={category} onChange={(event) => setCategory(event.target.value)} options={[{ value: '', label: t('allTypes') }, ...CATEGORIES.map((value) => ({ value, label: label(value) }))]} />
            <Select size="sm" aria-label={t('allWards')} value={ward} onChange={(event) => setWard(event.target.value)} options={[{ value: '', label: t('allWards') }, ...[...(wards.data?.wards ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((item) => ({ value: item.id, label: item.name }))]} /></div>
          {citizen && me.data && picked.length > 0 && <div className="cq-row">{picked.map((item) => { const on = me.data!.follows.some((one) => one.type === item.type && one.key === item.key); return <Button key={item.type} type="button" size="sm" variant="secondary" icon={on ? FiCheck : FiPlus} aria-pressed={on} onClick={() => void toggle(item.type, item.key, !on)}>{t(on ? 'followed' : 'follow', { name: item.name })}</Button>; })}</div>}
          {failed ? <Card><ErrorState onRetry={() => void load()} /></Card> : !page ? <Card><SkeletonList rows={4} /></Card> : !page.posts.length ? <Card><EmptyState icon={FiUsers} title={t(filtered ? 'noMatch' : `empty.${tab}`)}>{t(filtered ? 'noMatchText' : tab === 'following' ? 'followText' : 'emptyText')}</EmptyState></Card>
            : page.posts.map((post) => <PostCard key={post.id} post={post} signedIn={citizen} onChange={change} onGone={() => void load()} />)}
          {page?.next && !failed && <div><Button type="button" variant="secondary" isLoading={more} onClick={() => void add()}>{t('older')}</Button></div>}
        </div>
        <Card title={t('rulesTitle')}><div className="cq-stack"><Rules /><p className="cq-small cq-muted">{t('noInfluence')}</p>{!citizen && <p className="cq-small">{t('signInToJoin')}</p>}</div></Card>
      </div>
      {writing && me.data && <PublishDialog me={me.data} reportId={asked ?? undefined} onClose={() => setWriting(false)} onDone={(id) => { showToast(t('published')); router.push(`/socio/${id}`); }} />}
    </div>
  );
}
