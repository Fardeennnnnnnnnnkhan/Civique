'use client';

import { useTranslations } from 'next-intl';
import { Bullets, Contact, DocPage } from './doc-page';

export function AccessibilityPage({ hadSession }: { hadSession: boolean }) {
  const t = useTranslations('accessibility');
  return <DocPage hadSession={hadSession} title={t('title')} note={t('note')} sections={[
    { id: 'works', title: t('works'), body: <Bullets items={([1, 2, 3, 4, 5] as const).map((number) => t(`works${number}`))} /> },
    { id: 'limits', title: t('limits'), body: <Bullets items={([1, 2, 3, 4] as const).map((number) => t(`limits${number}`))} /> },
    { id: 'tell', title: t('tell'), body: <><p>{t('tellText')}</p><Contact gap={t('tellGap')} /></> },
  ]} />;
}
