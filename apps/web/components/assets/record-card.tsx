'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FiLink, FiX } from 'react-icons/fi';
import { Button, Card, ErrorState, Icon, IconButton, SkeletonList, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { KIND_ICON } from '@/lib/assets';
import type { Asset } from '@/lib/assets';
import { useLoaded } from '@/lib/incidents';
import { useSite } from '@/lib/site';
import { ConditionBadge } from './parts';

type Found = { linked: Array<Asset & { linkId: string }>; near: Array<Asset & { meters: number; fits: boolean }>; mayLink: boolean };
/** Which lamp, drain or road a problem is about. Nothing shows while the city does not keep such a list. */
export function AssetCard({ incidentId, links = true }: { incidentId: string; links?: boolean }) {
  const t = useTranslations('assets');
  const on = useSite()?.features.assets;
  const { data, state, reload, refresh } = useLoaded<Found>(on ? `/incidents/${incidentId}/assets` : null);
  const [busy, setBusy] = useState('');
  if (!on || (data && !data.linked.length && !data.near.length)) return null;
  const run = async (id: string, path: string, init: RequestInit, message: string) => { setBusy(id); try { await apiFetch(`/incidents/${incidentId}/asset-links${path}`, init); await refresh(); showToast(message); } catch (error) { showToast((error as Error).message, 'danger'); } finally { setBusy(''); } };
  const text = (asset: Asset) => <span className="cq-grow">{links ? <Link href={`/admin/assets/${asset.id}`} className="cq-link">{asset.name}</Link> : <span className="cq-strong block">{asset.name}</span>}<span className="cq-small cq-muted block">{[t(`kind.${asset.kind}`), asset.code].join(', ')}</span></span>;
  return <Card title={t('about')} flush>{!data ? state === 'loading' ? <SkeletonList rows={2} /> : <ErrorState onRetry={reload} /> : <ul className="cq-list">
    {data.linked.map((asset) => <li key={asset.linkId} className="cq-listrow cq-wraprow"><Icon as={KIND_ICON[asset.kind]} />{text(asset)}<ConditionBadge condition={asset.condition} />{data.mayLink && <IconButton type="button" icon={FiX} label={t('unlink', { name: asset.name })} disabled={busy === asset.linkId} onClick={() => void run(asset.linkId, `/${asset.linkId}`, { method: 'DELETE' }, t('unlinked'))} />}</li>)}
    {!data.linked.length && <li className="cq-listrow cq-small cq-muted">{t('perhaps')}</li>}
    {!data.linked.length && data.near.slice(0, 4).map((asset) => <li key={asset.id} className="cq-listrow cq-wraprow"><Icon as={KIND_ICON[asset.kind]} />{text(asset)}<span className="cq-small cq-muted">{t('away', { meters: asset.meters })}</span><Button type="button" size="sm" variant="secondary" icon={FiLink} isLoading={busy === asset.id} onClick={() => void run(asset.id, '', { method: 'POST', body: JSON.stringify({ assetId: asset.id }) }, t('linked'))}>{t('link')}</Button></li>)}
  </ul>}</Card>;
}
