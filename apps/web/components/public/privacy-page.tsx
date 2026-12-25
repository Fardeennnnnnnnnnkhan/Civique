'use client';

import { useTranslations } from 'next-intl';
import { FiCheck, FiX } from 'react-icons/fi';
import { ButtonLink, Icon } from '@/components/ui';
import { useSite } from '@/lib/site';
import { Bullets, DocPage } from './doc-page';

/** What the public map and officials can see. The public answers are tested in tests/integration/publicSite.test.ts. */
const WHO = [['type', true], ['spot', 'about'], ['photo', false], ['words', false], ['person', false]] as const;

export function PrivacyPage({ hadSession }: { hadSession: boolean }) {
  const t = useTranslations('privacy');
  const site = useSite();
  const yes = <span><Icon as={FiCheck} small />{t('yes')}</span>, no = <span className="cq-muted"><Icon as={FiX} small />{t('no')}</span>;
  const collected = (['collect1', 'collect2', 'collect3'] as const).map((key) => t(key)), others = (['others1', 'others2'] as const).map((key) => t(key));
  return <DocPage hadSession={hadSession} title={t('title')} note={t('note')} sections={[
    { id: 'who', title: t('who'), body: <><table className="cq-who"><thead><tr><th scope="col">{t('detail')}</th><th scope="col">{t('public')}</th><th scope="col">{t('officials')}</th></tr></thead><tbody>{WHO.map(([key, open]) => <tr key={key}><th scope="row">{t(`row.${key}`)}</th><td>{open === 'about' ? <span className="cq-muted">{t('about')}</span> : open ? yes : no}</td><td>{key === 'person' ? <span className="cq-muted">{t('managers')}</span> : yes}</td></tr>)}</tbody></table><p className="cq-muted">{t('whoText')}</p></> },
    { id: 'collect', title: t('collect'), body: <Bullets items={collected} /> },
    { id: 'photo', title: t('photo'), body: <p>{t('photoText')}</p> },
    { id: 'others', title: t('others'), body: <Bullets items={others} /> },
    { id: 'keep', title: t('keep'), body: <><p>{t('keepText')}</p>{site && (site.keepMonths ? <p>{t('keepMonths', { count: site.keepMonths })}</p> : <p className="cq-strong">{t('keepGap')}</p>)}<p>{t('keepSeal')}</p></> },
    { id: 'choices', title: t('choices'), body: <><p>{t('choicesText')}</p><div className="cq-row"><ButtonLink href="/profile#data" variant="secondary">{t('data')}</ButtonLink><ButtonLink href="/track" variant="secondary">{t('follow')}</ButtonLink></div></> },
  ]} />;
}
