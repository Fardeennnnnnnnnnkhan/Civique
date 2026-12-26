'use client';

import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ButtonLink, Card, EmptyState, ErrorState, PageHeader, SkeletonList } from '@/components/ui';
import { IncidentRecordView } from '@/components/civique/incident-record';
import { useMinute } from '@/components/civique/incident-sheets';
import { useLoaded } from '@/lib/incidents';
import type { IncidentRecord } from '@/lib/incident-record';
import { useAdminUser } from '../../admin-user';

export default function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const user = useAdminUser();
  const t = useTranslations('record');
  const router = useRouter();
  // A field worker works from the job page. Older notices still lead here.
  const worker = user.role === 'FIELD_WORKER';
  useEffect(() => { if (worker) router.replace(`/admin/worker?job=${id}`); }, [worker, id, router]);
  const { data, state, missing, stale, reload, refresh } = useLoaded<{ incident: IncidentRecord }>(worker ? null : `/incidents/${id}`);
  useMinute(refresh);
  if (data) return <IncidentRecordView row={data.incident} user={user} stale={stale} onChanged={refresh} />;
  return <div className="cq-content"><PageHeader title={t('page')} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : missing ? <EmptyState title={t('missingTitle')} action={<ButtonLink variant="secondary" href="/admin/incidents">{t('backToList')}</ButtonLink>}>{t('missingText')}</EmptyState> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;
}
