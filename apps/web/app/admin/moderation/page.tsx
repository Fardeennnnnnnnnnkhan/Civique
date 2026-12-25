'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { FiCheckCircle, FiMessageCircle } from 'react-icons/fi';
import { Alert, Button, Card, EmptyState, ErrorState, FormField, PageHeader, RadioGroup, SkeletonList, Tabs, Textarea, Timeline, showToast } from '@/components/ui';
import { DecisionSheet, Reason } from '@/components/civique/incident-sheets';
import { isReason } from '@/components/civique/reason-dialog';
import { useProblem } from '@/components/community/parts';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import type { Action, Case, Claim } from '@/lib/community';
import { useCategoryLabel, useLoaded } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';

const TABS = ['open', 'appeals', 'affected', 'done'] as const;
type List = { cases: Case[]; claims: Claim[]; counts: { open: number; appeals: number; affected: number } };

export default function ModerationPage() {
  return <FeaturePage feature="socio"><Moderation /></FeaturePage>;
}
function Moderation() {
  const t = useTranslations('moderation');
  const words = useTranslations('community');
  const label = useCategoryLabel();
  const locale = useLocale();
  const [tab, setTab] = useState<(typeof TABS)[number]>('open'), [open, setOpen] = useState<Case | null>(null);
  const { data, state, busy, reload, refresh } = useLoaded<List>(`/socio/moderation?state=${tab === 'affected' ? 'open' : tab}`);
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} />
      <Tabs label={t('title')} value={tab} onChange={(id) => setTab(TABS.find((item) => item === id) ?? 'open')} items={TABS.map((id) => ({ id, label: t(`tab.${id}`), count: id === 'done' ? undefined : data?.counts[id] }))} />
      <Card flush>{state === 'loading' || busy ? <SkeletonList rows={4} /> : state !== 'ready' || !data ? <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} /> : tab === 'affected' ? <Claims items={data.claims} onDone={() => void refresh()} /> : !data.cases.length ? <EmptyState icon={FiCheckCircle} title={t(`empty.${tab}`)} /> : <ul className="cq-list">{data.cases.map((item) => <li key={item.id}><button type="button" className="cq-listrow" onClick={() => setOpen(item)}><span className="cq-grow"><span className="cq-cardtitle block cq-posttext">“{item.text}”</span><span className="cq-small cq-muted">{[item.alias, t(item.commentId ? 'comment' : 'post'), item.ward, shortDateTime(item.at, locale)].filter(Boolean).join(', ')}</span></span><span className="cq-small">{item.decision ? t(`action.${item.decision}`) : words(`reason.${item.reason}`)}</span></button></li>)}</ul>}</Card>
      <p className="cq-small cq-muted">{t('private')}</p>
      {open && <CaseSheet item={open} subject={[open.alias, label(open.category), open.ward].filter(Boolean).join(', ')} onClose={() => setOpen(null)} onDone={(message) => { setOpen(null); showToast(message); void refresh(); }} />}
    </div>
  );
}
function Claims({ items, onDone }: { items: Claim[]; onDone: () => void }) {
  const t = useTranslations('moderation');
  const say = useProblem();
  const [busy, setBusy] = useState('');
  const save = async (item: Claim, confirmed: boolean) => { setBusy(item.ref); try { await apiFetch(`/socio/moderation/affected/${item.postId}`, { method: 'POST', body: JSON.stringify({ ref: item.ref, confirmed }) }); showToast(t('decided')); onDone(); } catch (error) { showToast(say(error), 'danger'); } finally { setBusy(''); } };
  if (!items.length) return <EmptyState icon={FiCheckCircle} title={t('empty.affected')} />;
  return <ul className="cq-list">{items.map((item) => <li key={item.ref} className="p-5 cq-stack" data-gap="2"><p>{t('claim', { alias: item.alias ?? t('someone') })}</p><p className="cq-posttext cq-small cq-muted">“{item.text}”{item.ward && `, ${item.ward}`}</p><div className="cq-row"><Button type="button" size="sm" variant="secondary" disabled={busy === item.ref} onClick={() => void save(item, true)}>{t('believe')}</Button><Button type="button" size="sm" variant="ghost" disabled={busy === item.ref} onClick={() => void save(item, false)}>{t('refuse')}</Button></div></li>)}</ul>;
}
function CaseSheet({ item, subject, onClose, onDone }: { item: Case; subject: string; onClose: () => void; onDone: (message: string) => void }) {
  const t = useTranslations('moderation');
  const words = useTranslations('community');
  const roles = useTranslations('role');
  const locale = useLocale();
  const say = useProblem();
  const [action, setAction] = useState<string>(''), [reason, setReason] = useState(''), [text, setText] = useState(item.text);
  const appeal = item.status === 'APPEALED', closed = item.status !== 'OPEN' && !appeal;
  const save = async () => {
    try { await apiFetch(`/socio/moderation/${item.id}/${appeal ? 'appeal' : 'decision'}`, { method: 'POST', body: JSON.stringify(appeal ? { restore: action === 'RESTORE', reason: reason.trim() } : { action, reason: reason.trim(), text: action === 'REDACT' ? text : null }) }); } catch (error) { throw new Error(say(error), { cause: error }); }
    onDone(t('decided'));
  };
  const options = appeal ? (['RESTORE', 'APPEAL_REJECTED'] as const).map((value) => ({ value, label: t(`action.${value}`), hint: t(`hint.${value}`) })) : (['KEEP', 'WARN', 'REDACT', 'HIDE', ...(item.commentId ? [] : ['LOCK' as const]), 'PAUSE'] as Action[]).map((value) => ({ value, label: t(`action.${value}`), hint: t(`hint.${value}`) }));
  return <DecisionSheet title={t(closed ? 'case' : appeal ? 'secondLook' : 'decide')} subject={subject} confirm={t(closed ? 'close' : 'save')} valid={closed || (Boolean(action) && isReason(reason) && (action !== 'REDACT' || (text.trim().length > 1 && text.trim() !== item.text)))} onClose={onClose} onSave={async () => { if (closed) onClose(); else await save(); }}>
    {(tried) => <>
      <div className="cq-card p-5"><p className="cq-posttext">{item.text || t('erased')}</p><p className="cq-small mt-2"><Link className="cq-link" href={`/socio/${item.postId}`}><FiMessageCircle className="mr-1 inline" aria-hidden />{t('see')}</Link></p></div>
      <div><h3 className="cq-cardtitle">{t('complaints', { count: item.reports.length })}</h3><ul className="cq-small">{item.reports.map((report, index) => { const [kind, ...note] = report.reason.split(': '); return <li key={index}>{words(`reason.${kind as Case['reason']}`)}{note.length > 0 && `: “${note.join(': ')}”`}</li>; })}</ul></div>
      {item.earlier > 0 && <Alert tone="neutral">{t('earlier', { count: item.earlier })}</Alert>}
      {item.appeal && <Alert tone="neutral" title={t('theySay')}>“{item.appeal.reason}”</Alert>}
      {item.actions.length > 0 && <Timeline items={item.actions.map((entry) => ({ title: t(`action.${entry.action}`), detail: `${entry.who}, ${roles(entry.role)}: “${entry.reason}”`, time: shortDateTime(entry.at, locale) }))} />}
      {!closed && <><RadioGroup label={t('what')} value={action} onChange={setAction} options={options} />{tried && !action && <p className="cq-error" role="alert">{t('needAction')}</p>}{action === 'REDACT' && <FormField label={t('newText')} hint={t('newTextHint')}><Textarea rows={4} maxLength={600} value={text} onChange={(event) => setText(event.target.value)} /></FormField>}<Reason value={reason} onChange={setReason} tried={tried} hint={t('told')} placeholder={t('example')} /></>}
    </>}
  </DecisionSheet>;
}
