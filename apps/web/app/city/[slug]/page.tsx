'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import LoadingState from '@/app/components/LoadingState';
import { ButtonLink } from '@/components/ui';
import type { ApiError } from '@/lib/api/client';
import { chooseCity } from '@/lib/site';

/** The link of one city, for posters and messages. It opens Civique for that city. */
export default function CityLink() {
  const t = useTranslations('cities');
  const router = useRouter();
  const { slug } = useParams<{ slug: string }>();
  const [failed, setFailed] = useState<'gone' | 'error' | ''>('');
  useEffect(() => { let live = true; chooseCity({ slug }).then(() => { if (live) router.replace('/'); }).catch((error: ApiError) => { if (live) setFailed(error.code === 'NOT_FOUND' ? 'gone' : 'error'); }); return () => { live = false; }; }, [slug, router]);
  if (!failed) return <LoadingState fullscreen />;
  return <main className="cq-ui cq-content" data-narrow><h1 className="cq-lead">{t(failed === 'gone' ? 'noCity' : 'linkFailed')}</h1><p className="cq-muted">{t(failed === 'gone' ? 'noCityText' : 'linkFailedText')}</p><div><ButtonLink href="/">{t('toStart')}</ButtonLink></div></main>;
}
