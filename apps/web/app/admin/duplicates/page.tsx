'use client';

import { Suspense, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiCheck, FiCheckCircle, FiSearch } from 'react-icons/fi';
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, FormField, Icon, Input, PageHeader, SkeletonList, StatusBadge, Tabs, Textarea, showToast } from '@/components/ui';
import { CitizenPhoto } from '@/components/civique/incident-parts';
import { PairMap } from '@/components/civique/pair-map';
import { ReasonDialog, isReason } from '@/components/civique/reason-dialog';
import { apiFetch } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel, useLoaded, workChanged } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

type Problem = { id: string; trackingId: string; title: string | null; category: string; status: string; ward: string | null; description: string | null; landmark: string | null; reportCount: number; createdAt: string; latitude: number; longitude: number; photoUrl: string | null };
type Match = Problem & { distanceMeters: number; samePhoto: boolean; days: number; veryLikely: boolean; ruledOut: boolean };
type Review = { source: Problem; canDecide: boolean; open: boolean; joined: { id: string; trackingId: string; reportCount: number; reason: string; at: string } | null; matches: Match[] };

export default function DuplicatesPage() {
  return <Suspense fallback={<SkeletonList />}><Duplicates /></Suspense>;
}

function Duplicates() {
  const id = useSearchParams().get('id')?.trim();
  return id ? <Comparison key={id} id={id} /> : <Lookup />;
}

/** For two reports that only a person would connect: start from a tracking number or a report ID. */
function Lookup({ missing }: { missing?: string }) {
  const t = useTranslations('duplicates');
  const reviews = useTranslations('reviews');
  const router = useRouter();
  const [value, setValue] = useState(missing ?? '');
  const [error, setError] = useState(missing ? t('missing', { id: missing }) : '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim()) return setError(t('numberError'));
    if (value.trim() !== missing) router.push(`/admin/duplicates?id=${encodeURIComponent(value.trim())}`);
  };
  return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={[{ label: reviews('title'), href: '/admin/reviews' }, { label: t('lookup') }]} title={t('lookup')} note={t('lookupNote')} />
      <Card className="cq-card-body"><form className="cq-stack" noValidate onSubmit={submit}>
        <FormField label={t('number')} hint={t('numberHint')} error={error}><Input value={value} maxLength={60} autoComplete="off" onChange={(event) => { setValue(event.target.value); setError(''); }} /></FormField>
        <div><Button type="submit" icon={FiSearch}>{t('find')}</Button></div>
      </form></Card>
    </div>
  );
}

function Comparison({ id }: { id: string }) {
  const t = useTranslations('duplicates');
  const reviews = useTranslations('reviews');
  const incidents = useTranslations('incidents');
  const router = useRouter();
  const { data, state, missing, reload, refresh } = useLoaded<Review>(`/reviews/duplicates/${encodeURIComponent(id)}`);
  const [picked, setPicked] = useState('');
  const [undoing, setUndoing] = useState(false);
  if (missing) return <Lookup missing={id} />;
  if (state !== 'ready' || !data) return <div className="cq-content"><Card>{state === 'loading' ? <SkeletonList /> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;

  const { source, joined, matches } = data;
  const crumbs = [{ label: reviews('title'), href: '/admin/reviews' }, { label: source.trackingId }];
  const inbox = <ButtonLink href="/admin/reviews">{t('nextTask')}</ButtonLink>;
  const record = <ButtonLink href={`/admin/incidents/${source.id}`} variant="secondary">{incidents('openRecord')}</ButtonLink>;
  if (!data.open || !matches.length) return (
    <div className="cq-content" data-narrow>
      <PageHeader crumbs={crumbs} title={t('title')} />
      <Card>{joined
        ? <EmptyState icon={FiCheckCircle} title={t('joinedTitle', { id: joined.trackingId })} action={<>{inbox}{data.canDecide && <Button type="button" variant="secondary" onClick={() => setUndoing(true)}>{t('undo')}</Button>}</>}>{t('joinedText', { count: joined.reportCount })} {t('joinedReason', { reason: joined.reason })}</EmptyState>
        : <EmptyState title={t(data.open ? 'noneTitle' : 'closedTitle')} action={<>{inbox}{record}</>}>{t(data.open ? 'noneText' : 'closedText')}</EmptyState>}</Card>
      {undoing && <ReasonDialog title={t('undoTitle')} description={t('undoText')} label={t('undoLabel')} hint={incidents('keptHint')} confirm={t('undoConfirm')} onClose={() => setUndoing(false)}
        onConfirm={async (reason) => { await apiFetch(`/reviews/duplicates/${source.id}/undo`, { method: 'POST', body: JSON.stringify({ reason }) }); setUndoing(false); showToast(t('separated')); workChanged(); await reload(); }} />}
    </div>
  );

  const match = matches.find((item) => item.id === picked) ?? matches[0];
  const decided = async (same: boolean) => {
    workChanged();
    if (same) return reload();
    const next = matches.find((item) => item.id !== match.id && !item.ruledOut);
    showToast(t(next ? 'markedDifferent' : 'keptApart'));
    if (!next) return router.push('/admin/reviews');
    setPicked(next.id);
    return refresh();
  };
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs} title={t('title')} note={t('note')} actions={record} />
      {!data.canDecide && <Alert tone="warning">{t('notYours')}</Alert>}
      <Tabs label={t('matches')} value={match.id} onChange={setPicked} items={matches.map((item) => ({ id: item.id, label: t(item.ruledOut ? 'tabDifferent' : item.veryLikely ? 'tabLikely' : 'tabPossible', { meters: item.distanceMeters }) }))} />
      <div className="cq-pair"><Side heading={t('newReport')} problem={source} /><Side heading={t('openProblem')} problem={match} /></div>
      <div className="cq-two">
        <Card title={t('close')}><div className="cq-stack">
          <PairMap first={source} second={match} label={t('mapLabel', { meters: match.distanceMeters })} />
          <div className="cq-row cq-small" style={{ gap: 18 }}><span className="cq-key"><i data-new />{t('newReport')}</span><span className="cq-key"><i />{t('openProblem')}</span></div>
          <ul className="cq-stack" data-gap="2">{[t('apart', { meters: match.distanceMeters }), t('days', { count: match.days }), t('sameType'), ...(match.samePhoto ? [t('samePhoto')] : [])].map((line) => <li key={line} className="cq-checkrow"><Icon as={FiCheck} small />{line}</li>)}</ul>
        </div></Card>
        <Decision key={match.id} sourceId={source.id} targetId={match.id} disabled={!data.canDecide} onDone={decided} />
      </div>
    </div>
  );
}

function Side({ heading, problem }: { heading: string; problem: Problem }) {
  const t = useTranslations('duplicates');
  const incidents = useTranslations('incidents');
  const locale = useLocale();
  const category = useCategoryLabel();
  return (
    <Card title={heading}><div className="cq-stack">
      <CitizenPhoto key={problem.id} url={problem.photoUrl} />
      <p className="cq-cardtitle">{incidentTitle(problem, category)}</p>
      <dl className="cq-dl">
        <div><dt>{t('number')}</dt><dd>{problem.trackingId}</dd></div>
        <div><dt>{incidents('status')}</dt><dd><StatusBadge status={problem.status} /></dd></div>
        <div><dt>{t('firstSent')}</dt><dd>{shortDateTime(problem.createdAt, locale)}</dd></div>
        <div><dt>{incidents('category')}</dt><dd>{category(problem.category)}</dd></div>
        <div><dt>{t('place')}</dt><dd>{[problem.ward ?? incidents('noWard'), problem.landmark].filter(Boolean).join(', ')}</dd></div>
        <div><dt>{incidents('reports')}</dt><dd>{problem.reportCount}</dd></div>
        {problem.description && <div data-wide><dt>{t('words')}</dt><dd>{problem.description}</dd></div>}
      </dl>
    </div></Card>
  );
}

function Decision({ sourceId, targetId, disabled, onDone }: { sourceId: string; targetId: string; disabled: boolean; onDone: (same: boolean) => unknown }) {
  const t = useTranslations('duplicates');
  const reviews = useTranslations('reviews');
  const incidents = useTranslations('incidents');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState<'JOIN' | 'DIFFERENT' | ''>('');
  const [problem, setProblem] = useState('');
  const decide = async (decision: 'JOIN' | 'DIFFERENT') => {
    setTried(true);
    if (!isReason(reason)) return;
    setSaving(decision);
    setProblem('');
    try {
      await apiFetch(`/reviews/duplicates/${sourceId}/decision`, { method: 'POST', body: JSON.stringify({ targetId, decision, reason: reason.trim() }) });
      await onDone(decision === 'JOIN');
    } catch (error) { setProblem((error as Error).message); }
    setSaving('');
  };
  return (
    <Card title={t('decision')}><div className="cq-stack">
      {problem && <Alert tone="danger">{problem}</Alert>}
      <FormField label={t('reason')} hint={incidents('keptHint')} error={tried && !isReason(reason) ? reviews('reasonShort') : ''}><Textarea rows={3} maxLength={500} disabled={disabled} value={reason} placeholder={t('reasonExample')} onChange={(event) => setReason(event.target.value)} /></FormField>
      <Button type="button" block disabled={disabled || Boolean(saving)} isLoading={saving === 'JOIN'} onClick={() => decide('JOIN')}>{t('join')}</Button>
      <Button type="button" block variant="secondary" disabled={disabled || Boolean(saving)} isLoading={saving === 'DIFFERENT'} onClick={() => decide('DIFFERENT')}>{t('different')}</Button>
      <p className="cq-small cq-muted">{t('undoLater')}</p>
    </div></Card>
  );
}
