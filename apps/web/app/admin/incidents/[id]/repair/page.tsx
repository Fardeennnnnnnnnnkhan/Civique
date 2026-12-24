'use client';

import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertCircle, FiCheckCircle, FiHelpCircle } from 'react-icons/fi';
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, FormField, Icon, PageHeader, SkeletonList, Textarea, showToast } from '@/components/ui';
import { Compare } from '@/components/civique/compare';
import { CitizenPhoto } from '@/components/civique/incident-parts';
import { isReason } from '@/components/civique/reason-dialog';
import { apiFetch } from '@/lib/api/client';
import { incidentTitle, personName, useCategoryLabel, useLoaded, workChanged } from '@/lib/incidents';
import type { StaffAnswer } from '@/lib/incident-record';
import { shortDateTime } from '@/lib/locale';

type State = 'ok' | 'ask' | 'bad';
type Check = {
  id: string; trackingId: string; title: string | null; category: string; ward: string | null; open: boolean; mayDecide: boolean; attempt: number; workerEmail: string | null; notes: string; siteSafe: boolean | null;
  before: { photoUrl: string | null; at: string | null }; after: { photoUrl: string | null; at: string };
  checks: { place: { state: State; meters: number | null; limit: number }; person: { state: State }; time: { state: State }; fresh: { state: State } };
  opinion: { state: 'waiting' | 'off' | 'repaired' | 'notRepaired' | 'unsure'; confidence?: number | null; words?: string | null }; answer: StaffAnswer | null;
};
const ICON = { ok: FiCheckCircle, ask: FiHelpCircle, bad: FiAlertCircle };

/** One repair to judge: both photos, what can be checked by rule, what the AI thinks, and the official's decision. */
export default function CheckRepairPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('repair');
  const reviews = useTranslations('reviews');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const router = useRouter();
  const { data, state, missing, reload } = useLoaded<{ check: Check }>(`/incidents/${id}/repair-check`);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState<'APPROVE' | 'REJECT' | ''>('');
  const [problem, setProblem] = useState('');
  const check = data?.check;
  const crumbs = [{ label: reviews('title'), href: '/admin/reviews?type=repair' }, { label: check?.trackingId ?? incidents('title'), href: `/admin/incidents/${id}` }, { label: t('crumb') }];
  if (!check) return <div className="cq-content"><PageHeader crumbs={crumbs} title={t('title')} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : missing ? <EmptyState title={t('none')} action={<ButtonLink variant="secondary" href={`/admin/incidents/${id}`}>{incidents('openRecord')}</ButtonLink>}>{t('noneText')}</EmptyState> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;

  const name = personName(check.workerEmail) || incidents('worker');
  const decide = async (outcome: 'APPROVE' | 'REJECT') => {
    setTried(true);
    if (!isReason(reason)) return;
    setSaving(outcome);
    setProblem('');
    try {
      await apiFetch(`/incidents/${id}/verification-review`, { method: 'POST', body: JSON.stringify({ outcome, reason: reason.trim() }) });
      showToast(t(outcome === 'APPROVE' ? 'accepted' : 'sentBack'));
      workChanged();
      router.push('/admin/reviews?type=repair');
    } catch (error) { setProblem((error as Error).message); setSaving(''); }
  };
  const { place, person, time, fresh } = check.checks;
  const rows: Array<[State, string, string]> = [
    [place.state, t(`place.${place.state}`), place.meters !== null ? t('meters', { meters: place.meters, limit: place.limit }) + (place.state === 'ask' ? ` ${t('unsurePhone')}` : '') : t('placeUnknown')],
    [person.state, t(`person.${person.state === 'ok' ? 'ok' : 'bad'}`), name],
    [time.state, t(`time.${time.state}`), shortDateTime(check.after.at, locale)],
    [fresh.state, t(`fresh.${fresh.state === 'ok' ? 'ok' : 'bad'}`), t(`freshText.${fresh.state === 'ok' ? 'ok' : 'bad'}`)],
  ];
  const { opinion } = check;
  const sure = opinion.confidence === null || opinion.confidence === undefined ? null : Math.round(opinion.confidence * 100);
  const far = place.state === 'bad';
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs} title={t('title')} note={[incidentTitle(check, label), check.ward ?? incidents('noWard')].join(', ')} />
      <div className="cq-two">
        <div className="cq-stack" data-gap="6">
          <Card><div className="p-5"><Compare before={{ url: check.before.photoUrl, at: check.before.at }} after={{ url: check.after.photoUrl, at: check.after.at }} /></div></Card>
          <Card title={t('from', { name })}><p>“{check.notes}”</p>{check.siteSafe && <p className="cq-small cq-muted mt-2">{t('siteSafe')}</p>}</Card>
          {check.answer && <Card title={t('earlier')} description={shortDateTime(check.answer.at, locale)}><div className="cq-stack">{check.answer.category && <p className="cq-strong">{t(`wrong.${check.answer.category}`)}</p>}<p>“{check.answer.words}”</p>{check.answer.photoUrl && <CitizenPhoto url={check.answer.photoUrl} />}</div></Card>}
        </div>
        <div className="cq-stack" data-gap="6">
          <Card title={t('checks')}><div className="cq-stack">
            {check.attempt > 1 && <Alert tone="neutral">{t('attempt', { count: check.attempt })}</Alert>}
            <ul className="cq-stack" data-gap="3">{rows.map(([kind, title, detail]) => <li key={title} className="cq-checkrow" data-state={kind}><Icon as={ICON[kind]} /><span><strong>{title}</strong><span className="cq-small cq-muted">{detail}</span></span></li>)}</ul>
            <Alert tone={['unsure', 'notRepaired'].includes(opinion.state) ? 'warning' : 'neutral'} title={sure === null ? t(`ai.${opinion.state}`) : t('aiSure', { opinion: t(`ai.${opinion.state}`), sure })}>{[opinion.words ?? t(`aiText.${opinion.state}`), t('advice')].join(' ')}</Alert>
          </div></Card>
          <Card title={t('decision')}>{!check.open ? <p>{t('decided')}</p> : !check.mayDecide ? <p>{t('notYours')}</p> : <div className="cq-stack">
            {problem && <Alert tone="danger">{problem}</Alert>}
            {far && <p className="cq-small">{t('farHelp')}</p>}
            <FormField label={t('why')} hint={t('whyHint')} error={tried && !isReason(reason) ? reviews('reasonShort') : ''}><Textarea rows={3} maxLength={500} value={reason} placeholder={t(far ? 'farExample' : 'example')} onChange={(event) => setReason(event.target.value)} /></FormField>
            <Button type="button" block isLoading={saving === 'APPROVE'} disabled={saving === 'REJECT'} onClick={() => void decide('APPROVE')}>{t('accept')}</Button>
            <Button type="button" block variant="secondary" isLoading={saving === 'REJECT'} disabled={saving === 'APPROVE'} onClick={() => void decide('REJECT')}>{t('sendBack')}</Button>
          </div>}</Card>
        </div>
      </div>
    </div>
  );
}
