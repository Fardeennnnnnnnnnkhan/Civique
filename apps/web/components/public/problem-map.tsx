'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { LayerGroup, Map as LeafletMap, Polygon, TileLayer } from 'leaflet';
import { useTranslations } from 'next-intl';
import { FiLayers, FiMaximize, FiMinus, FiPlus } from 'react-icons/fi';
import type { City } from '@/components/report/spot-map';
import { IconButton } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { kindOf } from '@/lib/public-problems';
import type { Kind, Problem } from '@/lib/public-problems';
import { OTHER_TILES, TILES } from '@/lib/tiles';

/** The city, while its ward shapes are missing. */
const INDORE: [number, number] = [22.7196, 75.8577];
const KINDS: Kind[] = ['late', 'open', 'repair', 'fixed'];
const MARK: Record<Kind, string> = {
  open: '<circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  repair: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  late: '<path d="M12 6v7M12 17.5v.01"/>',
  fixed: '<path d="M19 7 10 16.5 5 11.5"/>',
};
const mark = (kind: Kind) => `<svg viewBox="0 0 24 24" aria-hidden="true">${MARK[kind]}</svg>`;
/** Problems rounded to the same spot share one pin. */
export const spotOf = (problem: Problem) => `${problem.latitude},${problem.longitude}`;
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The city with one pin per spot. The list beside it holds the same problems, so pins are not keyboard stops. */
export function ProblemMap({ problems, selected, onPick, still, onTiles }: { problems: Problem[]; selected?: Problem | null; onPick: (problems: Problem[]) => void; /** A picture that opens the map page: it does not take over scrolling. */ still?: boolean; /** Tells whether map pictures arrive. */ onTiles?: (arrive: boolean) => void }) {
  const t = useTranslations('map');
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: LeafletMap; L: typeof import('leaflet'); pins: LayerGroup } | null>(null);
  const [city, setCity] = useState<City | null>(null);
  const [other, setOther] = useState(false);
  const tiles = useRef<TileLayer | null>(null);
  const pick = useEffectEvent(onPick);
  const report = useEffectEvent((arrive: boolean) => onTiles?.(arrive));

  useEffect(() => { let live = true; apiFetch<City>('/geography/wards').then((data) => { if (live) setCity(data); }).catch(() => undefined); return () => { live = false; }; }, []);
  useEffect(() => {
    let live = true, made: LeafletMap | null = null;
    const fit = new ResizeObserver(() => made?.invalidateSize({ animate: false }));
    void import('leaflet').then(({ default: L }) => {
      if (!live || !box.current) return;
      made = L.map(box.current, { zoomControl: false, zoomSnap: 0.5, keyboard: !still, ...(still ? { dragging: false, scrollWheelZoom: false, touchZoom: false, doubleClickZoom: false, boxZoom: false } : {}) }).setView(INDORE, 12);
      made.attributionControl.setPrefix(false);
      fit.observe(box.current);
      setReady({ map: made, L, pins: L.layerGroup().addTo(made) });
    });
    return () => { live = false; fit.disconnect(); made?.remove(); setReady(null); };
  }, [still]);

  useEffect(() => {
    if (!ready) return;
    const source = other ? OTHER_TILES : TILES;
    let arrived = false;
    const layer = ready.L.tileLayer(source.url, { maxZoom: 19, attribution: source.credit });
    layer.on('tileload', () => { if (!arrived) { arrived = true; report(true); } });
    layer.on('tileerror', () => { if (!arrived) report(false); });
    layer.addTo(ready.map);
    tiles.current = layer;
    return () => { layer.remove(); };
  }, [ready, other]);

  const shapes = useRef(new Map<string, Polygon>());
  useEffect(() => {
    if (!ready || !city) return;
    const drawn = shapes.current;
    ready.map.fitBounds(city.bounds, { animate: false });
    for (const ward of city.wards) drawn.set(ward.id, ready.L.polygon(ward.outline, { interactive: false, className: 'cq-ward' }).addTo(ready.map));
    return () => { for (const shape of drawn.values()) shape.remove(); drawn.clear(); };
  }, [ready, city]);

  const wardId = selected?.ward?.id, lat = selected?.latitude, lng = selected?.longitude, chosen = selected ? spotOf(selected) : '';
  useEffect(() => { for (const [id, shape] of shapes.current) shape.getElement()?.toggleAttribute('data-on', id === wardId); }, [ready, city, wardId]);
  useEffect(() => { if (ready && lat !== undefined && lng !== undefined) ready.map.setView([lat, lng], Math.max(ready.map.getZoom(), 15), { animate: !calm() }); }, [ready, city, lat, lng]);

  useEffect(() => {
    if (!ready) return;
    const spots = new Map<string, Problem[]>();
    for (const problem of problems) spots.set(spotOf(problem), [...(spots.get(spotOf(problem)) ?? []), problem]);
    ready.pins.clearLayers();
    for (const [spot, here] of spots) {
      const kind = KINDS.find((item) => here.some((problem) => kindOf(problem.stage) === item))!;
      const icon = ready.L.divIcon({ className: 'cq-mark', html: `<span data-kind="${kind}"${spot === chosen ? ' data-on' : ''}>${here.length > 1 ? here.length : mark(kind)}</span>`, iconSize: [32, 32], iconAnchor: [16, 16] });
      ready.L.marker([here[0].latitude, here[0].longitude], { icon, keyboard: false, zIndexOffset: spot === chosen ? 1000 : 0 }).on('click', () => pick(here)).addTo(ready.pins);
    }
  }, [ready, problems, chosen]);

  const zoom = (step: number) => ready?.map.setZoom(ready.map.getZoom() + step, { animate: !calm() });
  return <div className="cq-livemap" data-still={still || undefined}>
    <div ref={box} role={still ? undefined : 'application'} aria-label={still ? undefined : t('mapLabel')} aria-hidden={still || undefined} />
    {!still && <>
      <div className="cq-mapctl">
        <IconButton bordered icon={FiPlus} label={t('zoomIn')} onClick={() => zoom(1)} />
        <IconButton bordered icon={FiMinus} label={t('zoomOut')} onClick={() => zoom(-1)} />
        <IconButton bordered icon={FiMaximize} label={t('wholeCity')} onClick={() => { if (city) ready?.map.fitBounds(city.bounds, { animate: !calm() }); else ready?.map.setView(INDORE, 12); }} />
        <IconButton bordered icon={FiLayers} label={t(other ? 'usualMap' : 'otherMap')} onClick={() => setOther(!other)} />
      </div>
      <ul className="cq-legend" aria-label={t('legend')}>{(['open', 'repair', 'late', 'fixed'] as const).map((kind) => <li key={kind}><span className="cq-mark"><span data-kind={kind} dangerouslySetInnerHTML={{ __html: mark(kind) }} /></span>{t(`kind.${kind}`)}</li>)}</ul>
    </>}
  </div>;
}
