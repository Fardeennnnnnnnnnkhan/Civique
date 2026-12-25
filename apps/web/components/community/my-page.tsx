'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiEdit3, FiEye, FiUsers } from 'react-icons/fi';
import { Alert, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, SkeletonList, StatusBadge, showToast } from '@/components/ui';
import { MemberFrame } from '@/components/civique/member-frame';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import type { MyPage } from '@/lib/community';
import { useCategoryLabel, useLoaded } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';
import { AliasForm, PublishDialog } from './parts';

export function MyCommunityPage() {
  return <MemberFrame>{(user) => <FeaturePage feature="socio">{user.role === 'CITIZEN' ? <Mine /> : <div className="cq-content"><Card><ErrorState kind="denied" /></Card></div>}</FeaturePage>}</MemberFrame>;
}
function Mine() {
  const t = useTranslations('community');
  const locale = useLocale();
  const label = useCategoryLabel();
  const statuses = useTranslations('status');
  const router = useRouter();
  const { data, state, reload, refresh } = useLoaded<MyPage>('/socio/me');
  const [writing, setWriting] = useState(false), [asking, setAsking] = useState('');
  const crumbs = [{ label: t('title'), href: '/socio' }, { label: t('mine') }];
  if (!data) return <div className="cq-content" data-narrow><PageHeader crumbs={crumbs} title={t('mine')} /><Card>{state === 'loading' ? <SkeletonList rows={5} /> : <ErrorState onRetry={reload} />}</Card></div>;
  const show = async (alias: string) => { try { await apiFetch('/socio/controls/remove', { method: 'POST', body: JSON.stringify({ alias }) }); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  const unfollow = async (type: string, key: string) => { try { await apiFetch(`/socio/follows/${type}/${key}`, { method: 'DELETE' }); await refresh(); } catch (error) { showToast((error as Error).message, 'danger'); } };
  return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={crumbs} title={t('mine')} actions={!data.pausedUntil && data.verified ? <Button type="button" icon={FiEdit3} onClick={() => setWriting(true)}>{t('publish')}</Button> : undefined} />
      {!data.verified && <Alert tone="warning">{t('problem.EMAIL_NOT_VERIFIED')} <ButtonLink href="/profile" size="sm" variant="secondary">{t('profile')}</ButtonLink></Alert>}
      {data.pausedUntil && <Alert tone="warning" title={t('pausedTitle', { date: shortDate(data.pausedUntil, locale) })}>{t('pausedText')}</Alert>}
      <Card title={t('nameTitle')}><AliasForm key={data.alias} alias={data.alias} onDone={() => void refresh()} /></Card>
      {data.decisions.length > 0 && <Card title={t('decisions')} flush><ul className="cq-list">{data.decisions.map((item) => <li key={item.id} className="p-5 cq-stack" data-gap="2">
        <p><strong>{t(`did.${item.decision}`)}</strong> <span className="cq-small cq-muted">{shortDate(item.at, locale)}</span></p><p className="cq-posttext">“{item.text}”</p><p>{t('because', { reason: item.reason })}</p>
        {item.appeal ? <p className="cq-small"><Badge tone={item.appeal === 'APPROVED' ? 'success' : 'neutral'}>{t(`appeal.${item.appeal}`)}</Badge> {item.answer && item.appeal !== 'OPEN' && `“${item.answer}”`}</p> : <div><Button type="button" size="sm" variant="secondary" onClick={() => setAsking(item.id)}>{t('secondLook')}</Button></div>}</li>)}</ul></Card>}
      <Card title={t('myPosts')} flush>{data.posts.length ? <ul className="cq-list">{data.posts.map((post) => <li key={post.id}>{post.hidden ? <div className="cq-listrow"><span className="cq-grow cq-posttext">{post.text}</span><Badge>{t('hiddenByMod')}</Badge></div> : <Link href={`/socio/${post.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block cq-posttext">{post.text}</span><span className="cq-small cq-muted">{t('sum', { affected: post.affectedCount, comments: post.comments })}</span></span><StatusBadge status={post.status} /></Link>}</li>)}</ul> : <EmptyState icon={FiUsers} title={t('noPosts')}>{t('noPostsText')}</EmptyState>}</Card>
      <Card title={t('follows')} flush>{data.follows.length ? <ul className="cq-list">{data.follows.map((item) => { const name = item.type === 'WARD' ? item.name ?? '' : item.type === 'CATEGORY' ? label(item.key) : statuses(item.key as 'OPEN'); return <li key={item.type + item.key} className="cq-listrow"><span className="cq-grow">{name}</span><Button type="button" size="sm" variant="ghost" aria-label={t('unfollowLabel', { name })} onClick={() => void unfollow(item.type, item.key)}>{t('unfollow')}</Button></li>; })}</ul> : <p className="p-5 cq-muted">{t('followText')}</p>}</Card>
      <Card title={t('part')}><ul className="cq-stack" data-gap="2"><li>{t('partConfirmed', { count: data.part.confirmed })}</li><li>{t('partComments', { count: data.part.comments })}</li><li>{t('partHelpful', { count: data.part.helpful })}</li></ul><p className="cq-small cq-muted mt-2">{t('partNote')}</p></Card>
      {data.hidden.length > 0 && <Card title={t('hiddenPeople')} flush><ul className="cq-list">{data.hidden.map((alias) => <li key={alias} className="cq-listrow"><span className="cq-grow">{alias}</span><Button type="button" size="sm" variant="ghost" icon={FiEye} onClick={() => void show(alias)}>{t('showAgain')}</Button></li>)}</ul></Card>}
      {writing && <PublishDialog me={data} onClose={() => setWriting(false)} onDone={(id) => { showToast(t('published')); router.push(`/socio/${id}`); }} />}
      {asking && <ReasonDialog title={t('secondLook')} description={t('secondLookText')} label={t('whyWrong')} hint={t('once')} confirm={t('send')} onClose={() => setAsking('')} onConfirm={async (reason) => { await apiFetch(`/socio/cases/${asking}/appeal`, { method: 'POST', body: JSON.stringify({ reason }) }); setAsking(''); showToast(t('asked')); void refresh(); }} />}
    </div>
  );
}
