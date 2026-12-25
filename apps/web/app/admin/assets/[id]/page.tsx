'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiEdit2, FiFileText, FiGrid, FiMoreHorizontal, FiPackage, FiPlus, FiRefreshCw, FiRotateCcw, FiSearch, FiSlash, FiTool, FiWind } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Badge, Button, Card, DropdownMenu, EmptyState, ErrorState, IconButton, PageHeader, SkeletonList, StatusBadge, Timeline, showToast } from '@/components/ui';
import { AssetSheet, CodeDialog, ConditionBadge, WorkSheet } from '@/components/assets/parts';
import { PairMap } from '@/components/civique/pair-map';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { FeaturePage } from '@/components/public/feature-page';
import { apiFetch } from '@/lib/api/client';
import type { AssetPage } from '@/lib/assets';
import { incidentTitle, useCategoryLabel, useLoaded } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';

const ICON: Record<AssetPage['work'][number]['kind'], IconType> = { INSPECTION: FiSearch, REPAIR: FiTool, REPLACEMENT: FiRefreshCw, CLEANING: FiWind, NOTE: FiFileText };

export default function OneAssetPage() {
  return <FeaturePage feature="assets"><One /></FeaturePage>;
}
function One() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('assets');
  const roles = useTranslations('role');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const { data, state, missing, stale, reload, refresh } = useLoaded<AssetPage>(`/assets/${id}`);
  const [open, setOpen] = useState<'edit' | 'work' | 'code' | 'retire' | ''>('');
  const name = data?.asset.name ?? t('one'), crumbs = [{ label: t('title'), href: '/admin/assets' }, { label: name }];
  if (!data) return <div className="cq-content"><PageHeader crumbs={crumbs} title={name} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : missing ? <EmptyState icon={FiPackage} title={t('missing')}>{t('missingText')}</EmptyState> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;
  const { asset, problems, work } = data, retired = asset.state === 'RETIRED', done = (message: string) => { setOpen(''); showToast(message); void refresh(); };
  const facts: Array<[string, string]> = [[t('kindLabel'), t(`kind.${asset.kind}`)], [t('code'), asset.code], [t('ward'), asset.ward ?? ''], [t('department'), asset.department ?? t('nobody')], [t('installed'), asset.installedAt ? new Intl.DateTimeFormat(`${locale === 'hi' ? 'hi' : 'en'}-IN`, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(asset.installedAt)) : t('notKnown')]];
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs} title={name} actions={<>{!retired && <Button type="button" icon={FiPlus} onClick={() => setOpen('work')}>{t('addWork')}</Button>}<DropdownMenu label={t('more')} trigger={<IconButton type="button" bordered icon={FiMoreHorizontal} label={t('more')} />} items={[
        { icon: FiGrid, label: t('codeTitle'), disabled: retired, onSelect: () => setOpen('code') },
        ...(data.mayManage ? [{ icon: FiEdit2, label: t('change'), onSelect: () => setOpen('edit') }, '-' as const, { icon: retired ? FiRotateCcw : FiSlash, label: t(retired ? 'useAgain' : 'retire'), destructive: !retired, onSelect: () => setOpen('retire') }] : []),
      ]} /></>} />
      <div className="cq-row"><ConditionBadge condition={asset.condition} />{retired && <Badge icon={FiSlash}>{t('outOfUse')}</Badge>}</div>
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      <div className="cq-two">
        <div className="cq-stack" data-gap="6">
          <Card title={t('details')}><div className="cq-stack" data-gap="6"><dl className="cq-dl">{facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>{asset.latitude !== null && asset.longitude !== null && <PairMap first={{ latitude: asset.latitude, longitude: asset.longitude }} label={t('map', { name })} />}</div></Card>
          <Card title={t('problems')} flush>{problems.length ? <ul className="cq-list">{problems.map((item) => <li key={item.id}><Link href={`/admin/incidents/${item.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle(item, label)}</span><span className="cq-small cq-muted">{item.publicTrackingId}, {shortDate(item.createdAt, locale)}</span></span><StatusBadge status={item.status} /></Link></li>)}</ul> : !data.hiddenProblems && <EmptyState icon={FiFileText} title={t('noProblems')}>{t('noProblemsText')}</EmptyState>}{data.hiddenProblems > 0 && <p className="cq-small cq-muted p-5">{t('hidden', { count: data.hiddenProblems })}</p>}</Card>
        </div>
        <Card title={t('workDone')}>{work.length ? <Timeline items={work.map((item) => ({ title: t(`work.${item.kind}`), icon: ICON[item.kind] ?? FiTool, time: shortDate(item.at, locale), detail: [`“${item.notes}”`, item.condition && t('nowIs', { condition: t(`condition.${item.condition}`) }), [item.who, item.role && roles(item.role)].filter(Boolean).join(', ')].filter(Boolean).join(' ') }))} /> : <p className="cq-muted">{t('noWork')}</p>}</Card>
      </div>
      {open === 'edit' && <AssetSheet asset={asset} onClose={() => setOpen('')} onDone={() => done(t('saved'))} />}
      {open === 'work' && <WorkSheet asset={asset} onClose={() => setOpen('')} onDone={() => done(t('workSaved'))} />}
      {open === 'code' && <CodeDialog asset={asset} onClose={() => setOpen('')} />}
      {open === 'retire' && <ReasonDialog title={t(retired ? 'useAgain' : 'retire')} description={t(retired ? 'useAgainText' : 'retireText')} label={t('why')} hint={t('kept')} confirm={t(retired ? 'useAgain' : 'retire')} destructive={!retired} onClose={() => setOpen('')} onConfirm={async (reason) => { await apiFetch(`/assets/${id}/retire`, { method: 'POST', body: JSON.stringify({ retired: !retired, reason }) }); done(t(retired ? 'backDone' : 'retired')); }} />}
    </div>
  );
}
