'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertCircle, FiCamera, FiMapPin, FiSend } from 'react-icons/fi';
import { Alert, Button, Checkbox, FormField, Icon, PageHeader, RadioGroup, Sheet, Textarea } from '@/components/ui';
import { shortDateTime } from '@/lib/locale';
import { forget, keep, kept } from '@/lib/report/draft';
import { REPORT_PHOTO_SIDE, shrinkPhoto } from '@/lib/report/photo';
import type { FieldJob } from '@/lib/worker/jobs';
import type { NewStep } from '@/lib/worker/outbox';
import { NEAR_METERS, metersBetween, whereAmI } from '@/lib/worker/place';
import type { PhotoPlace } from '@/lib/worker/place';
import { CitizenPhoto } from './incident-parts';
import { isReason } from './reason-dialog';

const Problem = ({ children }: { children?: ReactNode }) => (children ? <p className="cq-error" role="alert"><Icon as={FiAlertCircle} small />{children}</p> : null);

const STOPS = ['materials', 'reach', 'unsafe', 'department'] as const;
export function HoldSheet({ onClose, onHold }: { onClose: () => void; onHold: (reason: string) => void }) {
  const t = useTranslations('worker');
  const common = useTranslations('common');
  const [stop, setStop] = useState('');
  const [need, setNeed] = useState('');
  const [tried, setTried] = useState(false);
  const chosen = STOPS.find((item) => item === stop);
  const hold = () => { setTried(true); if (chosen && isReason(need)) onHold(`${t(`stop.${chosen}`)}: ${need.trim()}`); };
  return (
    <Sheet open title={t('holdTitle')} description={t('holdText')} onClose={onClose} footer={<><Button type="button" variant="secondary" onClick={onClose}>{common('cancel')}</Button><Button type="button" onClick={hold}>{t('hold')}</Button></>}>
      <div className="cq-stack" data-gap="6">
        <div className="cq-stack" data-gap="2"><RadioGroup label={t('stopping')} value={stop} onChange={setStop} options={STOPS.map((value) => ({ value, label: t(`stop.${value}`) }))} /><Problem>{tried && !chosen && t('stoppingError')}</Problem></div>
        <FormField label={t('need')} hint={t('needHint')} error={tried && !isReason(need) ? t('needError') : ''}><Textarea rows={3} maxLength={400} value={need} placeholder={t('needExample')} onChange={(event) => setNeed(event.target.value)} /></FormField>
      </div>
    </Sheet>
  );
}

const SLOT = 'worker-repair';
type Unsent = { owner: string; jobId: string; photo: Blob | null; at: string; place: PhotoPlace | null; notes: string; siteSafe: boolean };
const blank = { photo: null, at: '', place: null, notes: '', siteSafe: false };

/** The photo after the repair. What is filled in stays on the phone until it is sent. */
export function SendRepair({ job, owner, online, title, onBack, onToday, onSend, bar }: { job: FieldJob; owner: string; online: boolean; title: string; onBack: () => void; onToday: () => void; onSend: (step: NewStep) => Promise<void>; bar: (button: ReactNode) => ReactNode }) {
  const t = useTranslations('worker');
  const incidents = useTranslations('incidents');
  const report = useTranslations('report');
  const locale = useLocale();
  const [form, setForm] = useState<Omit<Unsent, 'owner' | 'jobId'>>(blank);
  const [ready, setReady] = useState(false);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState('');
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null), taken = useRef(0), gone = useRef(false);
  const set = (change: Partial<typeof form>) => setForm((old) => ({ ...old, ...change }));

  useEffect(() => { let live = true; void kept<Unsent>(SLOT).then((saved) => { if (!live) return; if (saved?.owner === owner && saved.jobId === job.id) setForm({ photo: saved.photo, at: saved.at, place: saved.place, notes: saved.notes, siteSafe: saved.siteSafe }); setReady(true); }); return () => { live = false; }; }, [owner, job.id]);
  useEffect(() => {
    if (!ready || !(form.photo || form.notes)) return;
    const timer = setTimeout(() => { if (!gone.current) void keep(SLOT, { ...form, owner, jobId: job.id } satisfies Unsent); }, 250);
    return () => clearTimeout(timer);
  }, [form, ready, owner, job.id]);
  const preview = useMemo(() => (form.photo ? URL.createObjectURL(form.photo) : null), [form.photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const turn = ++taken.current;
    setProblem('');
    setLooking(true);
    // The place is asked while the person still stands there.
    const here = whereAmI();
    try { const photo = await shrinkPhoto(file, REPORT_PHOTO_SIDE); if (turn === taken.current) set({ photo, at: new Date().toISOString(), place: null }); }
    catch (reason) { if (turn === taken.current) { setLooking(false); setProblem(report((reason as Error).message === 'PHOTO_TOO_SMALL' ? 'photoTooSmall' : 'photoUnreadable')); } return; }
    const place = await here;
    if (turn === taken.current) { set({ place }); setLooking(false); }
  };
  const picker = (which: typeof camera, capture: boolean) => <input ref={which} type="file" accept="image/*" capture={capture ? 'environment' : undefined} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ''; }} />;
  const missing = !form.photo ? 'photo' : !isReason(form.notes) ? 'notes' : !form.siteSafe ? 'safe' : '';
  const send = async () => {
    setTried(true);
    if (missing || !form.photo) return;
    setSending(true);
    gone.current = true;
    const { photo, notes, siteSafe, place } = form;
    await onSend({ kind: 'repair', jobId: job.id, title, photo, notes: notes.trim(), siteSafe, place });
    await forget(SLOT);
  };
  const meters = form.place && Math.round(metersBetween(job, form.place));
  const unsure = form.place && form.place.accuracy > NEAR_METERS;
  return <>
    <div className="cq-content w-full flex-1 content-start" data-narrow>
      <PageHeader crumbs={[{ label: t('title'), onSelect: onToday }, { label: job.publicTrackingId, onSelect: onBack }, { label: t('repair') }]} title={t('showRepair')} />
      {picker(camera, true)}{picker(gallery, false)}
      <div className="cq-stack" data-gap="2">
        <div className="cq-pair cq-shots">
          <figure className="cq-stack" data-gap="1"><CitizenPhoto url={job.photoUrl} /><figcaption className="cq-small cq-muted">{t('before')}</figcaption></figure>
          {preview ? <figure className="cq-stack" data-gap="1"><CitizenPhoto url={preview} alt={t('after')} /><figcaption className="cq-small cq-muted">{t('afterAt', { time: shortDateTime(form.at, locale) })}</figcaption><Button type="button" size="sm" variant="ghost" onClick={() => camera.current?.click()}>{t('again')}</Button></figure>
            : <div className="cq-stack" data-gap="1"><Button type="button" variant="secondary" className="cq-shoot" icon={FiCamera} onClick={() => camera.current?.click()}>{t('take')}</Button><Button type="button" size="sm" variant="ghost" onClick={() => gallery.current?.click()}>{t('choosePhoto')}</Button></div>}
        </div>
        <Problem>{problem || (tried && missing === 'photo' && t('photoError'))}</Problem>
      </div>
      {form.photo && (looking ? <p className="cq-small cq-muted" role="status">{t('looking')}</p>
        : !form.place || unsure ? <Alert tone="warning" title={t('noPlace')}>{t('noPlaceText')}</Alert>
        : meters! > NEAR_METERS ? <Alert tone="warning" title={t('far', { distance: meters! < 1000 ? t('meters', { n: meters! }) : t('kilometers', { n: Math.round(meters! / 100) / 10 }) })}>{t('farText')}</Alert>
        : <p className="cq-small flex items-center gap-2" role="status"><span className="flex" style={{ color: 'var(--cf-success)' }}><Icon as={FiMapPin} small /></span>{t('near', { distance: t('meters', { n: meters! }) })}</p>)}
      <FormField label={t('whatDid')} error={tried && form.photo && !isReason(form.notes) ? t('whatDidError') : ''}><Textarea rows={3} maxLength={1000} value={form.notes} placeholder={t('whatDidExample')} onChange={(event) => set({ notes: event.target.value })} /></FormField>
      <div className="cq-stack" data-gap="2"><Checkbox checked={form.siteSafe} onChange={(event) => set({ siteSafe: event.target.checked })} label={t('safe')} /><Problem>{tried && missing === 'safe' && t('safeError')}</Problem></div>
      <p className="cq-small cq-muted">{t(form.photo ? 'savedHere' : 'photoHint', { ward: job.ward?.name ?? incidents('noWard') })}</p>
    </div>
    {bar(<Button type="button" size="lg" block icon={FiSend} isLoading={sending} disabled={looking} onClick={() => void send()}>{t(online ? 'send' : 'sendLater')}</Button>)}
  </>;
}
