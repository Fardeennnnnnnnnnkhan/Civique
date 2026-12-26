'use client';

import { useCity } from '@/lib/site';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiArrowRight, FiShield } from 'react-icons/fi';
import { InsightsSheet } from '@/components/report/insights';
import { DetailsStep, NearbyList, PhotoStep, PlaceStep, ReviewStep, sendFailure } from '@/components/report/steps';
import type { AdviceState, Nearby, SendFailure } from '@/components/report/steps';
import type { City } from '@/components/report/spot-map';
import { Alert, Button, ButtonLink, Dialog, EmptyState, Progress, Stepper, showToast , ReportArt } from '@/components/ui';
import { apiFetch, apiUploadWithProgress, logout, mayBeSignedIn } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { CATEGORIES } from '@/lib/incidents';
import { shortDateTime } from '@/lib/locale';
import { useOnline } from '@/lib/online';
import { clearDraft, isStarted, loadDraft, newDraft, questionsFor, saveDraft } from '@/lib/report/draft';
import type { Advice, Catalog, Draft, Insights } from '@/lib/report/draft';
import { ADVICE_PHOTO_SIDE, shrinkPhoto } from '@/lib/report/photo';
import { saveReceipt } from '@/lib/report/receipt';
import type { Receipt } from '@/lib/report/receipt';
import LoadingState from '../components/LoadingState';
import Shell from '../components/Shell';
import type { ShellUser } from '../components/Shell';

type DraftAnswer = { available: boolean; category: string | null; insights: Omit<Insights, 'category'> | null } & Pick<Advice, 'questions' | 'builtIn'>;
const validEmail = (text: string) => /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(text.trim());
const post = <T,>(path: string, body: object) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** null: a guest. Throws when this browser has a session that cannot be checked now, so nobody is taken for a guest by mistake. */
async function whoIsReporting(): Promise<ShellUser | null> {
  try { return (await apiFetch<{ user: ShellUser }>('/auth/me')).user; }
  catch (reason) {
    if (!(reason as ApiError).status && mayBeSignedIn()) throw reason;
    return null;
  }
}

/** "I see this too" on the map brings the type along. */
function typeFromLink(): Partial<Draft> {
  const category = CATEGORIES.find((item) => item === new URLSearchParams(window.location.search).get('type'));
  return category ? { category } : {};
}

/** The code on a lamp post or drain brings its type and place along. When it cannot be read, the report begins empty as usual. */
async function thingFromLink(): Promise<Partial<Draft>> {
  const id = new URLSearchParams(window.location.search).get('asset');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return {};
  try {
    const { asset } = await apiFetch<{ asset: { name: string; code: string; category: string; latitude: number; longitude: number } }>(`/assets/public/${id}`);
    return { category: asset.category === 'OTHER' ? 'OTHERS' : asset.category, spot: { lat: asset.latitude, lng: asset.longitude }, landmark: `${asset.name} (${asset.code})`.slice(0, 200) };
  } catch { return {}; }
}

export default function ReportPage() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [resumed, setResumed] = useState(false);
  useEffect(() => {
    let live = true;
    void loadDraft().then(async (saved) => {
      const started = Boolean(saved && isStarted(saved)), thing = started ? {} : await thingFromLink();
      if (live) { setResumed(started); setDraft(saved && started ? saved : { ...(saved ?? newDraft()), ...typeFromLink(), ...thing }); }
    });
    return () => { live = false; };
  }, []);
  return draft ? <Wizard start={draft} wasResumed={resumed} /> : <LoadingState fullscreen />;
}

function Wizard({ start, wasResumed }: { start: Draft; wasResumed: boolean }) {
  const t = useTranslations('report');
  const cityName = useCity();
  const locale = useLocale();
  const router = useRouter();
  const online = useOnline();
  const [draft, setDraft] = useState(start);
  const [resumed, setResumed] = useState(wasResumed);
  const [user, setUser] = useState<ShellUser | null | undefined>(undefined);
  const [advice, setAdvice] = useState<AdviceState>(start.advice ? (start.advice.category ? 'ready' : 'none') : 'idle');
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [city, setCity] = useState<City | null>(null);
  const [cityFailed, setCityFailed] = useState(false);
  const [types, setTypes] = useState<string[]>([...CATEGORIES]);
  const [tried, setTried] = useState(false);
  const [checking, setChecking] = useState(false);
  const [matches, setMatches] = useState<Nearby[] | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [failure, setFailure] = useState<SendFailure | null>(null);
  const [leaving, setLeaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const finished = useRef(false);
  const latestPhoto = useRef<Blob | null>(start.photo);
  const { step, spot } = draft;
  const set = useCallback((change: Partial<Draft>) => setDraft((old) => ({ ...old, ...change })), []);

  /* Keep the draft on this device as it changes. */
  useEffect(() => {
    if (!isStarted(draft)) return;
    const timer = setTimeout(() => { if (!finished.current) void saveDraft(draft); }, 250);
    return () => clearTimeout(timer);
  }, [draft]);

  /* Who is reporting. A draft that belongs to another account on this device is not shown. */
  const settleUser = useCallback((found: ShellUser | null) => {
    setUser(found);
    setDraft((old) => {
      // An ended session keeps the draft, so signing in again brings it back. Signing out removes it.
      if (!found || old.owner === found.id) return old;
      if (!old.owner) return { ...old, owner: found.id };
      void clearDraft();
      setResumed(false);
      return { ...newDraft(old.catalog), owner: found.id };
    });
  }, []);
  useEffect(() => { void whoIsReporting().then(settleUser).catch(() => undefined); }, [settleUser]);

  const loadCity = useCallback(() => apiFetch<City>('/geography/wards').then((data) => { setCity(data); setCityFailed(false); }).catch(() => setCityFailed(true)), []);
  // A type that the city switched off is not offered. Without an answer every type is, and the server decides.
  useEffect(() => {
    apiFetch<{ categories: Array<{ key: string }> }>('/routing/categories').then(({ categories }) => {
      const open = categories.map(({ key }) => (key === 'OTHER' ? 'OTHERS' : key));
      setTypes(open);
      setDraft((old) => (old.category && !open.includes(old.category) ? { ...old, category: '', answers: {}, checked: false, joined: null } : old));
    }).catch(() => undefined);
  }, []);
  useEffect(() => { void loadCity(); }, [loadCity, online]);

  /* Civique's own questions do not need the AI. Without them the report still goes through. */
  useEffect(() => {
    if (!online) return;
    let live = true;
    apiFetch<{ questions: Catalog }>('/reports/questions').then((data) => { if (live) set({ catalog: data.questions }); }).catch(() => undefined);
    return () => { live = false; };
  }, [online, set]);

  /* The ward for the pin, asked again after a reconnect. */
  const lat = spot?.lat, lng = spot?.lng, wardKnown = spot?.ward !== undefined;
  useEffect(() => {
    if (lat === undefined || lng === undefined || wardKnown || !online) return;
    let live = true;
    const answer = (ward: string | null) => { if (live) setDraft((old) => (old.spot?.lat === lat && old.spot.lng === lng ? { ...old, spot: { ...old.spot, ward } } : old)); };
    const timer = setTimeout(() => {
      apiFetch<{ wardName: string }>(`/geography/resolve?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`).then((data) => answer(data.wardName)).catch((reason: ApiError) => { if (reason.status === 404) answer(null); });
    }, 200);
    return () => { live = false; clearTimeout(timer); };
  }, [lat, lng, wardKnown, online]);

  /* A new page of the wizard starts at its heading. */
  const view = `${step}${matches ? '-nearby' : ''}`;
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    heading.current?.closest('.cq-page')?.scrollTo(0, 0);
    heading.current?.focus();
  }, [view]);

  const askAi = async (photo: Blob, extra: Record<string, string> = {}) => {
    const form = new FormData();
    form.set('image', await shrinkPhoto(photo, ADVICE_PHOTO_SIDE), 'photo.jpg');
    form.set('language', locale);
    for (const [name, value] of Object.entries(extra)) form.set(name, value);
    const data = await apiFetch<DraftAnswer>('/reports/classify-draft', { method: 'POST', body: form, signal: AbortSignal.timeout(35_000) });
    return { data, insights: data.insights && { ...data.insights, category: data.category } };
  };

  const onPhoto = async (photo: Blob | null) => {
    latestPhoto.current = photo;
    set({ photo, advice: null, answers: {} });
    setAdvice('idle');
    setTried(false);
    if (!photo || !navigator.onLine) return;
    setAdvice('looking');
    let result: AdviceState = 'off';
    let found: Advice | null = null;
    try {
      const { data, insights } = await askAi(photo);
      result = data.category ? 'ready' : data.available ? 'none' : 'off';
      if (data.available) found = { category: data.category, questions: data.questions, builtIn: data.builtIn, insights };
    } catch { /* Advice is optional. The person chooses the type. */ }
    if (latestPhoto.current !== photo) return;
    setAdvice(result);
    // Someone already answering Civique's own questions keeps them.
    if (found) setDraft((old) => ({ ...old, advice: Object.keys(old.answers).length ? { ...found, questions: [] } : found, category: old.category || found.category || '' }));
  };

  const answered = () => questionsFor(draft).questions.filter((question) => draft.answers[question.id]).map((question) => ({ id: question.id, question: question.prompt, answer: draft.answers[question.id] }));
  /* A second look, with the person's own words and answers. The first notes stay when it fails. */
  const askAgain = async () => {
    const { photo } = draft;
    if (!photo) return;
    setAsking(true);
    try {
      const { insights } = await askAi(photo, { followUpAnswers: JSON.stringify(answered()), description: draft.text.trim() });
      if (latestPhoto.current !== photo) return;
      if (!insights) throw new Error('NO_INSIGHTS');
      setDraft((old) => ({ ...old, advice: old.advice && { ...old.advice, insights } }));
      setReading(true);
    } catch { showToast(t('insights.againFailed'), 'danger'); }
    finally { setAsking(false); }
  };

  const findNearby = async () => {
    if (!spot) return [];
    // Not finding out must never stop a report.
    return post<{ incidents: Nearby[] }>('/reports/nearby', { category: draft.category, latitude: spot.lat, longitude: spot.lng }).then((data) => data.incidents, () => null);
  };

  const send = async () => {
    setTried(false);
    setFailure(null);
    if (!navigator.onLine) {
      const saved = { ...draft, queued: true };
      setDraft(saved);
      if (await saveDraft(saved)) showToast(t('queued')); else setFailure('connection');
      return;
    }
    setSending(0);
    try {
      const reporter = user === undefined ? await whoIsReporting() : user;
      if (user === undefined) settleUser(reporter);
      if (!draft.checked) {
        const found = await findNearby();
        if (found?.length) { setMatches(found); setSending(null); set({ queued: false }); return; }
      }
      const answers = answered();
      const form = new FormData();
      const fields: Record<string, string | undefined> = {
        description: draft.text.trim(), category: draft.category, severity: draft.urgency, latitude: String(spot!.lat), longitude: String(spot!.lng), gpsTimestamp: spot!.gpsAt, landmark: draft.landmark.trim(),
        contactEmail: reporter ? undefined : draft.email.trim(), duplicateIncidentId: draft.joined?.id, followUpAnswers: answers.length ? JSON.stringify(answers) : undefined, consentVersion: 'civique-report-consent-v1',
      };
      for (const [name, value] of Object.entries(fields)) if (value) form.set(name, value);
      // Emails about this report come in the same language.
      form.set('language', locale);
      form.set('image', draft.photo!, 'photo.jpg');
      const receipt = await apiUploadWithProgress<Receipt>(`/reports${reporter ? '?as=account' : ''}`, form, { 'Idempotency-Key': draft.key }, setSending);
      saveReceipt(receipt);
      finished.current = true;
      await clearDraft();
      router.replace('/report/sent');
    } catch (reason) {
      const kind = sendFailure(reason);
      setSending(null);
      setFailure(kind);
      if (kind === 'closed') set({ queued: false, joined: null, checked: false });
      else if (kind === 'outside') set({ queued: false, step: 1, spot: { ...spot!, ward: null } });
      else set({ queued: false });
    }
  };

  /* A report saved while offline goes out on its own once this page is open and connected. */
  const sendQueued = useEffectEvent(() => { if (sending === null) void send(); });
  useEffect(() => {
    if (!online || !draft.queued) return;
    const timer = setTimeout(() => sendQueued(), 0);
    return () => clearTimeout(timer);
  }, [online, draft.queued]);

  const emailWrong = Boolean(user === null && draft.email.trim() && !validEmail(draft.email));
  const problem = [
    !draft.photo && t('needPhoto'),
    !spot ? t('needSpot') : spot.ward === null && t('needInside', { city: cityName }),
    !draft.category ? t('needType') : draft.text.trim().length < 10 && t('needText'),
    emailWrong ? t('needEmail') : !draft.consent && t('needConsent'),
  ][step] || '';
  const go = (next: number) => { setResumed(false); setTried(false); setFailure(null); set({ step: next, queued: false }); };
  const next = async () => {
    if (problem) { setTried(true); return; }
    if (step === 3) { await send(); return; }
    if (step === 2 && !draft.checked && online) {
      setChecking(true);
      const found = await findNearby();
      setChecking(false);
      if (found?.length) { setTried(false); setMatches(found); return; }
      if (found) set({ checked: true });
    }
    go(step + 1);
  };
  const answerNearby = (item: Nearby | null) => { set({ joined: item && { id: item.id, trackingId: item.trackingId }, checked: true, step: 3 }); setMatches(null); setTried(false); };
  const startAgain = () => { void clearDraft(); latestPhoto.current = null; setDraft((old) => newDraft(old.catalog)); setAdvice('idle'); setResumed(false); setFailure(null); setTried(false); };
  const signOut = async () => { await logout().catch(() => undefined); setUser(null); startAgain(); };

  const steps = [t('stepPhoto'), t('stepPlace'), t('stepDetails'), t('stepReview')];
  const error = tried ? problem : '';
  if (user && user.role !== 'CITIZEN') return <Shell user={user} onLogout={signOut}><div className="cq-content" data-narrow><EmptyState icon={FiShield} title={t('officialTitle')} action={<><Button type="button" onClick={() => void signOut()}>{t('officialSignOut')}</Button><ButtonLink href="/admin" variant="secondary">{t('officialBack')}</ButtonLink></>}>{t('officialText')}</EmptyState></div></Shell>;

  return <Shell user={user ?? null} onLogout={signOut} pending={draft.queued ? 1 : 0}><div className="cq-content cq-split"><div className="cq-splitmain">
    <Stepper steps={steps} current={matches ? 2 : step} />
    {matches ? <>
      <div className="cq-stack" data-gap="6"><div className="cq-stack" data-gap="2"><h1 className="cq-title" tabIndex={-1} ref={heading}>{t('nearbyTitle')}</h1><p className="cq-muted">{t('nearbyText')}</p></div><NearbyList items={matches} onJoin={answerNearby} /></div>
      <div className="cq-row" data-between><Button type="button" variant="ghost" onClick={() => { setMatches(null); set({ step: 2 }); }}>{t('back')}</Button><Button type="button" size="lg" onClick={() => answerNearby(null)}>{t('nearbyNo')}</Button></div>
    </> : <>
      {resumed && <Alert tone="neutral" title={t('resumed')} onDismiss={() => setResumed(false)}><p>{t('resumedText', { when: shortDateTime(draft.startedAt, locale) })}</p><Button type="button" size="sm" variant="secondary" className="mt-2" onClick={startAgain}>{t('startAgain')}</Button></Alert>}
      <div className="cq-stack" data-gap="6">
        <h1 className="cq-title" tabIndex={-1} ref={heading}>{[t('titlePhoto'), t('titlePlace'), t('titleDetails'), t('titleReview')][step]}</h1>
        {failure && <Alert tone="danger" title={t(`failed.${failure}.title`, { city: cityName })}>{t(`failed.${failure}.text`)}{failure === 'session' && <> <ButtonLink href="/signin" size="sm" variant="secondary">{t('signIn')}</ButtonLink></>}</Alert>}
        {step === 0 && <PhotoStep draft={draft} set={set} error={error} advice={advice} onPhoto={(photo) => void onPhoto(photo)} onRead={() => setReading(true)} />}
        {step === 1 && <PlaceStep draft={draft} set={set} error={error} city={city} cityFailed={cityFailed} onRetryCity={() => void loadCity()} />}
        {step === 2 && <DetailsStep types={types} draft={draft} set={set} error={error} onRead={() => setReading(true)} onAskAgain={online ? () => void askAgain() : undefined} asking={asking} />}
        {step === 3 && <ReviewStep draft={draft} set={set} error={error} guest={user === null} emailError={tried && emailWrong ? t('needEmail') : ''} onEdit={go} />}
        {sending !== null && <Progress label={t(sending < 100 ? 'sending' : 'saving')} value={sending} />}
      </div>
      <div className="cq-row" data-between>
        <Button type="button" variant="ghost" disabled={sending !== null} onClick={() => (step ? go(step - 1) : isStarted(draft) ? setLeaving(true) : router.push('/'))}>{t(step ? 'back' : 'cancel')}</Button>
        <Button type="button" size="lg" iconEnd={step < 3 ? FiArrowRight : undefined} isLoading={checking || sending !== null} disabled={draft.queued && !online} onClick={() => void next()}>{t(step < 3 ? 'continue' : draft.queued && !online ? 'waiting' : !online ? 'sendLater' : failure ? 'tryAgain' : 'send')}</Button>
      </div>
    </>}
    {draft.advice?.insights && <InsightsSheet open={reading} insights={draft.advice.insights} draft={draft} onClose={() => setReading(false)} onUse={(change) => { set(change); setReading(false); showToast(t('insights.used')); }} />}
    <Dialog open={leaving} title={t('leaveTitle')} description={t('leaveText')} onClose={() => setLeaving(false)} actions={<>
      <Button type="button" variant="ghost" onClick={() => { finished.current = true; void clearDraft().then(() => router.push('/')); }}>{t('leaveDelete')}</Button>
      <Button type="button" onClick={() => { finished.current = true; void saveDraft(draft).then((saved) => { showToast(t(saved ? 'leaveKept' : 'leaveNotKept'), saved ? 'success' : 'danger'); router.push('/'); }); }}>{t('leaveKeep')}</Button>
    </>} />
  </div><aside className="cq-splitart"><ReportArt /></aside></div></Shell>;
}
