'use client';

import { useCity } from '@/lib/site';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiCamera, FiCheckCircle, FiEye, FiMap, FiTool } from 'react-icons/fi';
import { ButtonLink, CityMapArt, EmptyState, Icon, ReportArt, RoadCrewArt } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { kindOf, useProblems } from '@/lib/public-problems';
import type { PublicSummary } from '@/lib/public-problems';
import { PublicFooter } from './frame';
import { ProblemMap } from './problem-map';

const STEPS = [['check', FiEye], ['repair', FiTool], ['word', FiCheckCircle]] as const;

/** For people without an account: one main action, a real map, and figures only when there are enough to be fair. */
export function Landing() {
  const t = useTranslations('home');
  const cityName = useCity();
  const router = useRouter();
  const { problems, state } = useProblems();
  const [tiles, setTiles] = useState(true);
  const [summary, setSummary] = useState<PublicSummary | null>(null);
  // The figures are left out when they cannot be read.
  useEffect(() => { let live = true; apiFetch<PublicSummary>('/incidents/public/summary').then((data) => { if (live) setSummary(data); }).catch(() => undefined); return () => { live = false; }; }, []);
  const open = problems.filter((row) => kindOf(row.stage) !== 'fixed');
  const down = state === 'error' || !tiles;
  const recent = summary?.recent;
  return <>
    <section className="cq-hero">
      <div className="cq-herotext">
        <h1>{t('title')}</h1>
        <p className="cq-muted">{t('text')}</p>
        <div className="cq-row"><ButtonLink href="/report" size="lg" icon={FiCamera}>{t('report')}</ButtonLink><ButtonLink href="/track" size="lg" variant="secondary">{t('follow')}</ButtonLink></div>
      </div>
      <div className="cq-heromap">
        <ProblemMap still problems={open} onTiles={setTiles} onPick={([first, ...more]) => router.push(more.length ? '/map' : `/map?problem=${first.id}`)} />
        {down ? <div className="cq-mapdown"><EmptyState icon={FiMap} title={t('mapDown')}>{t('mapDownText')}</EmptyState></div>
          : <div className="cq-maptag"><span>{summary && <strong>{t('openCount', { count: summary.open })} </strong>}<span className="cq-small cq-muted">{t('about')}</span></span><ButtonLink href="/map" size="sm" variant="secondary">{t('openMap')}</ButtonLink></div>}
      </div>
    </section>
    <div className="cq-content cq-landing">
      <section className="cq-stack" data-gap="6"><h2 className="cq-title">{t('how')}</h2>
        <ul className="cq-how">{STEPS.map(([key, icon]) => <li key={key}><span className="cq-badgeicon"><Icon as={icon} /></span><h3 className="cq-section">{t(`steps.${key}`)}</h3><p className="cq-muted">{t(`steps.${key}Text`)}</p></li>)}</ul></section>
      {recent && <section className="cq-stack"><h2 className="cq-title">{t('recent', { days: recent.days, city: cityName })}</h2>
        <dl className="cq-figures">
          <div><dt>{t('reported')}</dt><dd>{recent.reported}</dd></div>
          <div><dt>{t('fixed')}</dt><dd>{recent.fixed}</dd></div>
          <div><dt>{t('time')}</dt><dd>{recent.medianHours < 48 ? t('hours', { count: recent.medianHours }) : t('days', { count: Math.round(recent.medianHours / 24) })}</dd></div>
        </dl><p className="cq-small cq-muted">{t('counted')} <Link href="/accountability" className="cq-link">{t('allFigures')}</Link></p></section>}
      <div className="cq-landingart" aria-hidden="true"><ReportArt /><CityMapArt /><RoadCrewArt /></div>
    </div>
    <PublicFooter />
  </>;
}
