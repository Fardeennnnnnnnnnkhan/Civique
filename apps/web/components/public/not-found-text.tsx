'use client';

import { useTranslations } from 'next-intl';
import { FiMapPin } from 'react-icons/fi';
import { ButtonLink, EmptyState } from '@/components/ui';

export function NotFoundText() {
  const t = useTranslations('broken');
  return <main className="cq-ui cq-content" data-narrow><EmptyState icon={FiMapPin} art="lost" title={t('missing')} action={<ButtonLink href="/">{t('home')}</ButtonLink>}>{t('missingText')}</EmptyState></main>;
}
