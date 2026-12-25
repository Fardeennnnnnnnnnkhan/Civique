'use client';

import { useCity } from '@/lib/site';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { FiAlertCircle, FiCrosshair, FiFileText, FiMail, FiZap } from 'react-icons/fi';
import { Alert, Button, Card, Checkbox, Combobox, DropdownMenu, FileUpload, FormField, Icon, Input, RadioGroup, StatusBadge, Textarea } from '@/components/ui';
import type { Option } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/client';
import { CATEGORIES, useCategoryLabel } from '@/lib/incidents';
import { REPORT_PHOTO_SIDE, shrinkPhoto } from '@/lib/report/photo';
import { questionsFor } from '@/lib/report/draft';
import type { Draft } from '@/lib/report/draft';
import { LEVELS, PhotoPreview } from './insights';
import { QuestionFlow } from './questions';
import { SpotMap } from './spot-map';
import type { City, WardShape } from './spot-map';

export type StepProps = { draft: Draft; set: (change: Partial<Draft>) => void; error: string };
export type AdviceState = 'idle' | 'looking' | 'ready' | 'none' | 'off';

export const ErrorLine = ({ children }: { children: ReactNode }) => (children ? <p className="cq-error" role="alert"><Icon as={FiAlertCircle} small />{children}</p> : null);

export function PhotoStep({ draft, set, error, advice, onPhoto, onRead }: StepProps & { advice: AdviceState; onPhoto: (photo: Blob | null) => void; onRead: () => void }) {
  const t = useTranslations('report');
  const category = useCategoryLabel();
  const [problem, setProblem] = useState('');
  const [opening, setOpening] = useState(false);
  const [hidden, setHidden] = useState(false);
  const file = useMemo(() => draft.photo && new File([draft.photo], draft.photoName, { type: draft.photo.type }), [draft.photo, draft.photoName]);
  const choose = async (next: File | null) => {
    setProblem('');
    setHidden(false);
    if (!next) { onPhoto(null); return; }
    setOpening(true);
    try {
      const photo = await shrinkPhoto(next, REPORT_PHOTO_SIDE);
      set({ photoName: next.name });
      onPhoto(photo);
    } catch (reason) { setProblem(t((reason as Error).message === 'PHOTO_TOO_SMALL' ? 'photoTooSmall' : 'photoUnreadable')); }
    finally { setOpening(false); }
  };
  const suggested = draft.advice?.category, insights = draft.advice?.insights;
  const read = insights && <Button type="button" size="sm" variant="secondary" icon={FiZap} className="mt-2" onClick={onRead}>{t('insights.open')}</Button>;
  return <>
    <FileUpload file={file} onChange={(next) => void choose(next)} maxMegabytes={25} />
    {opening && <p className="cq-hint" role="status">{t('photoOpening')}</p>}
    {!file && <p className="cq-hint">{t('photoHint')}</p>}
    {file && advice === 'looking' && <Alert tone="neutral" title={t('looking')}>{t('lookingText')}</Alert>}
    {file && !hidden && advice !== 'looking' && suggested && <Alert tone="neutral" title={t('looksLike', { type: category(suggested) })} onDismiss={() => setHidden(true)}><p>{t('looksLikeText')}</p>{read}</Alert>}
    {file && !hidden && (advice === 'off' || advice === 'none') && <Alert tone="neutral" title={t(advice === 'off' ? 'noAdvice' : insights?.notCivic ? 'insights.notCivic' : 'unclear')} onDismiss={() => setHidden(true)}><p>{t('noAdviceText')}</p>{read}</Alert>}
    {file && hidden && read}
    <ErrorLine>{problem || error}</ErrorLine>
  </>;
}

type Place = { label: string; ward: string; latitude: number; longitude: number };
const SEARCH_PAUSE_MS = 450;

export function PlaceStep({ draft, set, error, city, cityFailed, onRetryCity }: StepProps & { city: City | null; cityFailed: boolean; onRetryCity: () => void }) {
  const t = useTranslations('report');
  const cityName = useCity();
  const { spot } = draft;
  const [gps, setGps] = useState<'' | 'looking' | 'blocked' | 'missing'>('');
  const [accuracy, setAccuracy] = useState(0);
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<Option | null>(null);
  const [focus, setFocus] = useState<WardShape | null>(null);

  const put = (lat: number, lng: number, extra: { ward?: string; gpsAt?: string } = {}) => { setAccuracy(0); setChosen(null); set({ spot: { lat, lng, ...extra }, checked: false, joined: null }); };
  const locate = () => {
    if (!navigator.geolocation) { setGps('missing'); return; }
    setGps('looking');
    navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => {
      setGps('');
      put(coords.latitude, coords.longitude, { gpsAt: new Date(timestamp).toISOString() });
      setAccuracy(Math.round(coords.accuracy));
    }, (reason) => setGps(reason.code === reason.PERMISSION_DENIED ? 'blocked' : 'missing'), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  };

  const ready = Boolean(city?.placeSearch);
  useEffect(() => {
    if (!ready || query.trim().length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      setSearching(true);
      apiFetch<{ places: Place[] }>('/geography/search', { method: 'POST', body: JSON.stringify({ query: query.trim() }) })
        .then((data) => { if (live) setPlaces(data.places); })
        // Ward names below still work, and so does the map.
        .catch(() => { if (live) setPlaces([]); })
        .finally(() => { if (live) setSearching(false); });
    }, SEARCH_PAUSE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [ready, query]);

  const text = query.trim().toLowerCase();
  const wards = text ? (city?.wards ?? []).filter((ward) => ward.name.toLowerCase().includes(text) || ward.number === text).slice(0, 6) : [];
  const options: Option[] = [
    ...(text.length >= 3 ? places.map((place, index) => ({ value: `place:${index}`, label: place.label, hint: place.ward })) : []),
    ...wards.map((ward) => ({ value: `ward:${ward.id}`, label: ward.name, hint: ward.number ? t('wardNumber', { number: ward.number }) : undefined })),
  ];
  const choose = (value: string) => {
    const option = options.find((item) => item.value === value) ?? null;
    const [kind, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
    if (kind === 'place') { const place = places[Number(id)]; setFocus(null); put(place.latitude, place.longitude, { ward: place.ward }); setChosen(option); return; }
    setChosen(option);
    set({ spot: null, checked: false, joined: null });
    setFocus(city?.wards.find((ward) => ward.id === id) ?? null);
  };
  const emptyText = !text ? t(ready ? 'searchStart' : 'searchWardStart') : searching ? t('searching') : undefined;

  return <>
    {(gps === 'blocked' || gps === 'missing') && <Alert tone="warning" title={t(gps === 'blocked' ? 'gpsBlocked' : 'gpsMissing')}>{t('gpsText')}</Alert>}
    <Button type="button" variant="secondary" icon={FiCrosshair} isLoading={gps === 'looking'} onClick={locate}>{t('useLocation')}</Button>
    <FormField label={t('search')}><Combobox options={chosen && !text ? [chosen] : options} value={chosen?.value ?? ''} onChange={choose} onSearch={(next) => { setQuery(next); setChosen(null); }} emptyText={emptyText} placeholder={t(ready ? 'searchPlaceholder' : 'searchWardPlaceholder')} /></FormField>
    <div className="cq-stack" data-gap="2">
      <SpotMap city={city} spot={spot} focus={focus} onPlace={(lat, lng) => put(lat, lng)} />
      {cityFailed && <Alert tone="warning" title={t('mapFailed')}><p>{t('mapFailedText')}</p><Button type="button" size="sm" variant="secondary" className="mt-2" onClick={onRetryCity}>{t('retryMap')}</Button></Alert>}
      <p className="cq-hint" role="status">{!spot ? (focus ? t('tapInWard', { ward: focus.name }) : t('noSpot')) : spot.ward ? <><strong>{spot.ward}.</strong> {accuracy > 100 ? t('roughSpot', { meters: accuracy }) : t('dragPin')}</> : spot.ward === undefined ? t('wardUnknown') : ''}</p>
      {spot?.ward === null && <Alert tone="danger" title={t('outside', { city: cityName })}>{t('outsideText', { count: city?.wards.length ?? 0, city: cityName })}</Alert>}
    </div>
    <FormField label={t('landmark')} optional hint={t('landmarkHint')}><Input value={draft.landmark} maxLength={200} onChange={(event) => set({ landmark: event.target.value })} placeholder={t('landmarkPlaceholder')} /></FormField>
    <ErrorLine>{spot?.ward === null ? '' : error}</ErrorLine>
  </>;
}

/** Ready sentences for each type. The urgency beside each is a starting point the person can change. */
const EXAMPLES: Array<[Example, string]> = [['POTHOLE', 'HIGH'], ['GARBAGE', 'MEDIUM'], ['STREETLIGHT', 'HIGH'], ['WATER_LEAK', 'CRITICAL'], ['SEWAGE', 'CRITICAL'], ['TRAFFIC_SIGN', 'HIGH']];
type Example = Exclude<(typeof CATEGORIES)[number], 'OTHERS'>;

export function DetailsStep({ draft, set, error, types, onRead, onAskAgain, asking }: StepProps & { /** What the city takes reports about now. */ types: string[]; onRead: () => void; /** Missing while offline. */ onAskAgain?: () => void; asking: boolean }) {
  const t = useTranslations('report');
  const category = useCategoryLabel();
  const { questions, builtIn } = questionsFor(draft);
  const setType = (value: string): Partial<Draft> => (value === draft.category ? {} : { category: value, answers: {}, checked: false, joined: null });
  const fillExample = (type: Example, urgency: string) => {
    const text = t(`example.${type}.text`), own = draft.text.trim();
    const replace = !own || EXAMPLES.some(([other]) => own === t(`example.${other}.text`));
    set({ ...setType(type), urgency, text: (replace ? text : `${own}\n${text}`).slice(0, 2000) });
  };
  return <>
    {draft.advice?.insights && <Alert tone="neutral" title={t('insights.ready')}><p>{t('insights.readyText')}</p><Button type="button" size="sm" variant="secondary" icon={FiZap} className="mt-2" onClick={onRead}>{t('insights.open')}</Button></Alert>}
    <div><DropdownMenu align="start" label={t('examples')} trigger={<Button type="button" variant="secondary" icon={FiFileText}>{t('examples')}</Button>} items={EXAMPLES.filter(([type]) => types.includes(type)).map(([type, urgency]) => ({ label: t(`example.${type}.title`), onSelect: () => fillExample(type, urgency) }))} /><p className="cq-hint mt-2">{t('examplesHint')}</p></div>
    <RadioGroup cards label={draft.advice?.category && draft.advice.category === draft.category ? t('typeSuggested', { type: category(draft.category) }) : t('type')} value={draft.category} onChange={(value) => set(setType(value))} options={CATEGORIES.filter((value) => types.includes(value)).map((value) => ({ value, label: category(value), hint: t(`typeHint.${value}`) }))} />
    <FormField label={t('text')} hint={t('textHint')} error={draft.category ? error : ''}><Textarea value={draft.text} maxLength={2000} rows={5} onChange={(event) => set({ text: event.target.value })} placeholder={t('textPlaceholder')} /></FormField>
    {!draft.category && <ErrorLine>{error}</ErrorLine>}
    <div className="cq-stack" data-gap="2"><RadioGroup cards label={t('urgency')} value={draft.urgency} onChange={(urgency) => set({ urgency })} options={[...LEVELS.map((level) => ({ value: level as string, label: t(`level.${level}`), hint: t(`levelHint.${level}`) })), { value: '', label: t('level.none'), hint: t('levelHint.none') }]} /><p className="cq-hint">{t('urgencyHint')}</p></div>
    {questions.length > 0 && <QuestionFlow key={`${draft.category}-${questions.map((question) => question.id).join()}`} questions={questions} builtIn={builtIn} answers={draft.answers} onAnswer={(id, value) => set({ answers: { ...draft.answers, [id]: value } })} onAskAgain={draft.advice?.insights ? onAskAgain : undefined} asking={asking} />}
  </>;
}

export type Nearby = { id: string; trackingId: string; category: string; status: string; withinMeters: number; reportCount: number };
export function NearbyList({ items, onJoin }: { items: Nearby[]; onJoin: (item: Nearby) => void }) {
  const t = useTranslations('report');
  const category = useCategoryLabel();
  return items.map((item) => <Card key={item.id}><div className="cq-card-body cq-stack"><div className="cq-row" data-between data-top><div><h2 className="cq-strong">{category(item.category.replace(/^OTHER$/, 'OTHERS'))}</h2><p className="cq-small cq-muted">{t('nearbyDetail', { meters: item.withinMeters, count: item.reportCount })}</p></div><StatusBadge status={item.status} /></div><Button type="button" variant="secondary" onClick={() => onJoin(item)}>{t('nearbyYes')}</Button></div></Card>);
}

export function ReviewStep({ draft, set, error, guest, emailError, onEdit }: StepProps & { guest: boolean; emailError: string; onEdit: (step: number) => void }) {
  const t = useTranslations('report');
  const category = useCategoryLabel();
  const { questions } = questionsFor(draft), answered = questions.filter((question) => draft.answers[question.id]).length;
  const rows: Array<[string, string, string, number]> = [
    [t('rowPhoto'), t('changePhoto'), draft.photoName, 0],
    [t('rowPlace'), t('changePlace'), [draft.spot?.ward ?? t('placeOnMap'), draft.landmark.trim()].filter(Boolean).join(', '), 1],
    [t('rowType'), t('changeType'), category(draft.category), 2],
    [t('rowText'), t('changeText'), draft.text.trim(), 2],
    [t('rowUrgency'), t('changeUrgency'), t(`level.${(draft.urgency || 'none') as 'none'}`), 2],
    ...(questions.length ? [[t('rowAnswers'), t('changeAnswers'), t('answeredCount', { count: answered, total: questions.length }), 2] as [string, string, string, number]] : []),
  ];
  return <>
    {draft.joined && <Alert tone="neutral" title={t('joining', { id: draft.joined.trackingId })}>{t('joiningText')}</Alert>}
    <Card><div className="cq-card-body cq-stack">
      <PhotoPreview photo={draft.photo} alt={t('yourPhoto')} />
      <dl className="cq-dl">{rows.map(([term, change, value, step]) => <div key={term}><dt>{term} <button type="button" className="cq-link cq-small" aria-label={change} onClick={() => onEdit(step)}>{t('change')}</button></dt><dd>{value}</dd></div>)}</dl>
    </div></Card>
    {guest && <FormField label={t('email')} optional hint={t('emailHint')} error={emailError}><Input icon={FiMail} type="email" inputMode="email" autoComplete="email" value={draft.email} onChange={(event) => set({ email: event.target.value })} placeholder="name@example.com" /></FormField>}
    <Checkbox checked={draft.consent} onChange={(event) => set({ consent: event.target.checked })} label={t('consent')} hint={t('consentHint')} />
    {!emailError && <ErrorLine>{error}</ErrorLine>}
  </>;
}

/** Which plain message a failed send deserves. */
export type SendFailure = 'connection' | 'busy' | 'session' | 'outside' | 'closed' | 'photo' | 'other';
export function sendFailure(reason: unknown): SendFailure {
  const { status, code } = reason as ApiError;
  if (!status) return 'connection';
  if (status === 429) return 'busy';
  if (status === 401 || code === 'IDEMPOTENCY_KEY_CONFLICT' || code === 'CSRF_REQUIRED') return 'session';
  if (code === 'GEOGRAPHY_OUT_OF_BOUNDS') return 'outside';
  if (code === 'INVALID_DUPLICATE_SELECTION') return 'closed';
  return ['INVALID_IMAGE_CONTENT', 'FILE_TOO_LARGE', 'INVALID_FILE_TYPE'].includes(code ?? '') ? 'photo' : 'other';
}
