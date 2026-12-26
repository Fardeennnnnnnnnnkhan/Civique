'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { FiSlash } from 'react-icons/fi';
import { ButtonLink, Card, EmptyState } from '@/components/ui';
import { useSite } from '@/lib/site';
import type { Feature } from '@/lib/site';

/** A page of an extra part. While the part is off it says so. The server refuses as well, so this is only the friendly side. */
export function FeaturePage({ feature, children }: { feature: Feature; children: ReactNode }) {
  const t = useTranslations('broken');
  const site = useSite();
  if (site && !site.features[feature]) return <div className="cq-content" data-narrow><Card><EmptyState icon={FiSlash} title={t('off')} action={<ButtonLink href="/" variant="secondary">{t('home')}</ButtonLink>}>{t('offText')}</EmptyState></Card></div>;
  return children;
}
