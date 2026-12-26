'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert, Card, ErrorState, PageHeader, SaveBar, SkeletonList, Switch, showToast } from '@/components/ui';
import { ChannelTable } from '@/components/civique/channel-table';
import { MemberFrame } from '@/components/civique/member-frame';
import { apiFetch } from '@/lib/api/client';
import { useLoaded } from '@/lib/incidents';

const TOPICS = ['work', 'deadline', 'hold', 'answer', 'digest'] as const;
type Choices = Record<(typeof TOPICS)[number], { app: boolean; email: boolean }>;
type Preferences = { choices: Choices; emailReady: boolean; city: Record<string, { app: boolean; email: boolean }>; oversight: boolean | null };

export default function ChoicesPage() {
  return <MemberFrame>{(user) => <ChoicesOf role={user.role} />}</MemberFrame>;
}

function ChoicesOf({ role }: { role: string }) {
  const t = useTranslations('choices');
  const notifications = useTranslations('notifications');
  const alerts = useTranslations('settings.alertsPart');
  const router = useRouter();
  const citizen = role === 'CITIZEN';
  // Citizens choose their emails in their profile.
  useEffect(() => { if (citizen) router.replace('/profile#updates'); }, [citizen, router]);
  const { data, state, reload, refresh } = useLoaded<{ preferences: Preferences }>(citizen ? null : '/notifications/preferences');
  const [draft, setDraft] = useState<Pick<Preferences, 'choices' | 'oversight'> | null>(null);
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState('');
  const saved = data?.preferences;
  const now = draft ?? saved;
  const crumbs = [{ label: notifications('title'), href: '/notifications' }, { label: t('title') }];
  if (!saved || !now) return <div className="cq-content" data-narrow><PageHeader crumbs={crumbs} title={t('title')} /><Card>{state === 'loading' ? <SkeletonList rows={5} /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;
  const save = async () => {
    setSaving(true);
    setFailed('');
    try { await apiFetch('/notifications/preferences', { method: 'PATCH', body: JSON.stringify({ choices: now.choices, ...(now.oversight !== null ? { oversight: now.oversight } : {}) }) }); await refresh(); setDraft(null); showToast(t('saved')); }
    catch (error) { setFailed((error as Error).message); } finally { setSaving(false); }
  };
  const worker = role === 'FIELD_WORKER';
  // What the city sends to nobody. Someone who ticks it here would wait for nothing.
  const quiet = (worker ? ['job'] as const : ['newReport', 'repair', 'hold', 'deadline'] as const).flatMap((id) => { const { app, email } = saved.city[id]; return app && email ? [] : [t(`city.${app ? 'noEmail' : email ? 'noApp' : 'nothing'}`, { what: alerts(`row.${id}`) })]; });
  const topics = TOPICS.filter((topic) => !(worker && topic === 'answer'));
  return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={crumbs} title={t('title')} note={t('note')} />
      {!saved.emailReady && <Alert tone="neutral" title={t('noEmail')}>{t('noEmailText')}</Alert>}
      <Card><div className="p-5"><ChannelTable label={t('title')} emailOff={!saved.emailReady} rows={topics.map((id) => ({ id, title: t(`topic.${id}`), hint: t(`hint.${worker && id === 'work' ? 'workWorker' : id}`), app: id === 'digest' ? null : now.choices[id].app, email: now.choices[id].email, appLocked: id === 'deadline' }))} onChange={(id, way, on) => setDraft({ ...now, choices: { ...now.choices, [id]: { ...now.choices[id as 'work'], [way]: on } } })} /></div></Card>
      {quiet.length > 0 && <p className="cq-small cq-muted">{t('cityDecides')} {quiet.join(' ')}</p>}
      {now.oversight !== null && <Card title={t('oversight')}><Switch label={t('oversightLabel')} checked={now.oversight} onChange={(event) => setDraft({ ...now, oversight: event.target.checked })} /></Card>}
      <SaveBar dirty={draft !== null && JSON.stringify({ choices: draft.choices, oversight: draft.oversight }) !== JSON.stringify({ choices: saved.choices, oversight: saved.oversight })} saving={saving} failed={failed} onSave={() => void save()} onDiscard={() => { setDraft(null); setFailed(''); }} />
    </div>
  );
}
