'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiCamera, FiCheck } from 'react-icons/fi';
import { Alert, Breadcrumb, Button, ButtonLink, Card, FileUpload, FormField, RadioGroup, AllClearArt, Textarea } from '@/components/ui';
import { Compare } from '@/components/civique/compare';
import { apiFetch } from '@/lib/api/client';
import { shortDate, shortDateTime } from '@/lib/locale';
import { newKey } from '@/lib/report/draft';
import { REPORT_PHOTO_SIDE, shrinkPhoto } from '@/lib/report/photo';
import { readTrackKeys } from '@/lib/report/progress';
import type { ReportProgress } from '@/lib/report/progress';
import { ErrorLine } from './steps';

export const NOT_FIXED = ['NOTHING_DONE', 'DONE_BADLY', 'CAME_BACK', 'WRONG_PLACE'] as const;
type Kind = 'CONFIRM' | 'DISPUTE' | 'APPEAL';
export type AnswerView = 'ask' | 'no' | 'appeal' | 'yes' | 'sent';

/** The person who reported it has the last word. Guests answer with the number and code that opened the report. */
export function RepairAnswer({ report, back, start, onChanged, onClose }: { report: ReportProgress; back: { label: string; href: string }; start: AnswerView; onChanged: () => void; onClose: () => void }) {
  const t = useTranslations('answer');
  const locale = useLocale();
  const [view, setView] = useState<AnswerView>(start);
  const [why, setWhy] = useState(''), [words, setWords] = useState(''), [photo, setPhoto] = useState<File | null>(null);
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  // One key per opened page: a lost reply can be sent again without answering twice.
  const [key] = useState(newKey);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.closest('.cq-page')?.scrollTo(0, 0); }, [view]);

  const send = async (action: Kind) => {
    setBusy(true);
    setProblem('');
    try {
      const form = new FormData();
      form.set('action', action);
      form.set('idempotencyKey', key);
      if (action !== 'CONFIRM') { form.set('category', why); form.set('notes', words.trim()); if (photo) form.set('photo', await shrinkPhoto(photo, REPORT_PHOTO_SIDE), 'photo.jpg'); }
      const keys = report.incidentId ? null : readTrackKeys();
      if (keys) for (const [name, value] of Object.entries(keys)) form.set(name, value);
      await apiFetch(report.incidentId ? `/incidents/${report.incidentId}/${action === 'APPEAL' ? 'appeal' : 'confirm-resolution'}` : '/reports/track/answer', { method: 'POST', body: form });
      setView(action === 'CONFIRM' ? 'yes' : 'sent');
      onChanged();
    } catch (error) { setProblem((error as Error).message.startsWith('PHOTO_') ? t('photoBad') : (error as Error).message); } finally { setBusy(false); }
  };
  const page = (title: string, note: string, body: ReactNode) => <div className="cq-content" data-narrow>
    <Breadcrumb items={[back, { label: report.trackingId ?? '', onSelect: onClose }, { label: t('crumb') }]} />
    <div className="cq-stack" data-gap="2"><h1 className="cq-lead" tabIndex={-1} ref={heading}>{title}</h1>{note && <p className="cq-muted">{note}</p>}</div>
    {problem && <Alert tone="danger">{problem}</Alert>}{body}</div>;

  if (view === 'yes') return page(t('yesTitle'), report.appealUntil ? t('yesText', { date: shortDate(report.appealUntil, locale) }) : '', <><div className="max-w-[340px]"><AllClearArt /></div><div className="cq-row"><Button type="button" onClick={onClose}>{t('toReport')}</Button></div></>);
  if (view === 'sent') return page(t('sentTitle'), t('sentText'), <><Card title={t('yours')}><p>“{words.trim()}”</p></Card><div className="cq-row"><Button type="button" onClick={onClose}>{t('toReport')}</Button></div></>);
  if (view === 'no' || view === 'appeal') {
    const least = view === 'appeal' ? 10 : 5, short = words.trim().length < least;
    return page(t(view === 'appeal' ? 'appealTitle' : 'noTitle'), t('noText'), <>
      <div className="cq-stack" data-gap="2"><RadioGroup cards label={t('closest')} value={why} onChange={setWhy} options={NOT_FIXED.map((value) => ({ value, label: t(`wrong.${value}`) }))} /><ErrorLine>{tried && !why && t('closestError')}</ErrorLine></div>
      <FormField label={t('words')} error={tried && short ? t('wordsError') : ''}><Textarea maxLength={1000} value={words} placeholder={t('wordsExample')} onChange={(event) => setWords(event.target.value)} /></FormField>
      <div className="cq-stack" data-gap="2"><p className="cq-label">{t('photo')} <span className="cq-muted font-medium">{t('optional')}</span></p><FileUpload file={photo} onChange={setPhoto} maxMegabytes={25} /></div>
      <div className="cq-row" data-between><Button type="button" variant="ghost" onClick={() => (view === 'no' ? setView('ask') : onClose())}>{t('back')}</Button><Button type="button" size="lg" isLoading={busy} onClick={() => { setTried(true); if (why && !short) void send(view === 'appeal' ? 'APPEAL' : 'DISPUTE'); }}>{t('send')}</Button></div>
    </>);
  }
  return page(t('title'), report.answerBy ? t('by', { time: shortDateTime(report.answerBy, locale) }) : t('look'), <>
    <Card><div className="p-5"><Compare before={{ url: report.photoUrl, at: report.sentAt }} after={{ url: report.repairPhotoUrl, at: report.repairedAt }} /></div></Card>
    {report.repairNote && <Card title={t('from')}><p>“{report.repairNote}”</p></Card>}
    <div className="cq-answer"><Button type="button" size="lg" icon={FiCheck} isLoading={busy} onClick={() => void send('CONFIRM')}>{t('yes')}</Button><Button type="button" size="lg" variant="secondary" disabled={busy} onClick={() => setView('no')}>{t('no')}</Button></div>
    <p className="cq-small cq-muted">{t('ifNot')}</p>
  </>);
}

/** Shown on a closed report: how to open it again, or that the time for it is over. */
export function AfterClosing({ report, onAppeal }: { report: ReportProgress; onAppeal: () => void }) {
  const t = useTranslations('answer');
  const locale = useLocale();
  if (!report.appealUntil) return null;
  const date = shortDate(report.appealUntil, locale);
  return report.canAppeal ? <Card title={t('closedTitle')} description={t('closedText', { date })}><Button type="button" variant="secondary" onClick={onAppeal}>{t('notFixed')}</Button></Card>
    : <Card title={t('overTitle')} description={t('overText', { date })}><ButtonLink variant="secondary" icon={FiCamera} href="/report">{t('newReport')}</ButtonLink></Card>;
}
