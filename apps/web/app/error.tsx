'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { FiAlertTriangle } from 'react-icons/fi';
import { Button, ButtonLink, EmptyState } from '@/components/ui';
import { reportProblem } from '@/lib/report-problem';

export default function BrokenPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useTranslations('broken');
  useEffect(() => { reportProblem(error); }, [error]);
  return <main className="cq-ui cq-content" data-narrow><EmptyState icon={FiAlertTriangle} title={t('title')} action={<><Button type="button" onClick={() => retry()}>{t('again')}</Button><ButtonLink href="/" variant="secondary">{t('home')}</ButtonLink></>}>{t('text')}</EmptyState></main>;
}
