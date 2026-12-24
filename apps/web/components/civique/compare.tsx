'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState, Tabs } from '@/components/ui';
import { shortDateTime } from '@/lib/locale';
import { FiImage } from 'react-icons/fi';

type Shot = { url: string | null; at?: string | null };
/** Before and after in one frame. The slider is a real range input, so arrow keys work. */
export function Compare({ before, after }: { before: Shot; after: Shot }) {
  const t = useTranslations('compare');
  const locale = useLocale();
  const [at, setAt] = useState(50);
  const [mode, setMode] = useState('slide');
  const [broken, setBroken] = useState<string[]>([]);
  const good = (url: string | null): url is string => Boolean(url && !broken.includes(url));
  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires cannot be optimised
  const picture = (url: string, alt: string) => <img src={url} alt={alt} onError={() => setBroken((old) => [...old, url])} />;
  const side = (shot: Shot, name: 'before' | 'after'): ReactNode => <figure className="cq-stack" data-gap="1">{good(shot.url) ? <a href={shot.url} target="_blank" rel="noreferrer" className="cq-photo">{picture(shot.url, t(`${name}Alt`))}</a> : <div className="cq-photo"><EmptyState icon={FiImage} title={t('missing')} /></div>}<figcaption className="cq-small cq-muted">{t(name)}{shot.at && `, ${shortDateTime(shot.at, locale)}`}</figcaption></figure>;
  const both = good(before.url) && good(after.url);
  if (!both) return <div className="cq-pair">{side(before, 'before')}{side(after, 'after')}</div>;
  return (
    <div className="cq-stack" data-gap="3">
      <Tabs label={t('how')} value={mode} onChange={setMode} items={[{ id: 'slide', label: t('slide') }, { id: 'side', label: t('side') }]} />
      {mode === 'side' ? <div className="cq-pair">{side(before, 'before')}{side(after, 'after')}</div> : <>
        <div className="cq-photo cq-compare" style={{ '--at': `${at}%` } as React.CSSProperties}>
          {picture(after.url!, t('afterAlt'))}<div className="cq-over">{picture(before.url!, t('beforeAlt'))}</div>
          <span className="cq-tag">{t('before')}</span><span className="cq-tag" data-end="true">{t('after')}</span><i />
          <input type="range" min="0" max="100" value={at} aria-label={t('more')} onChange={(event) => setAt(Number(event.target.value))} />
        </div>
        <p className="cq-small cq-muted">{t('drag')}</p>
      </>}
    </div>
  );
}
