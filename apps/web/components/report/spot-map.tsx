'use client';

import { useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap, Marker, Polygon } from 'leaflet';
import { useTranslations } from 'next-intl';
import type { Spot } from '@/lib/report/draft';

export type WardShape = { id: string; name: string; number: string | null; center: [number, number]; outline: Array<Array<[number, number]>> };
export type City = { wards: WardShape[]; bounds: [[number, number], [number, number]]; placeSearch: boolean };

const cartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY;
const TILES = process.env.NEXT_PUBLIC_MAP_TILE_PROVIDER === 'carto' && cartoKey
  ? { url: `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?api_key=${cartoKey}`, credit: '© OpenStreetMap © CARTO' }
  : { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', credit: '© OpenStreetMap' };
const PIN = '<svg width="36" height="46" viewBox="0 0 36 46" aria-hidden="true"><path d="M18 45C12 34 1 28 1 17a17 17 0 0 1 34 0c0 11-11 17-17 28z" fill="currentColor" stroke="white" stroke-width="2"/><circle cx="18" cy="17" r="6" fill="white"/></svg>';
const STEPS: Record<string, [number, number]> = { ArrowUp: [0, -8], ArrowDown: [0, 8], ArrowLeft: [-8, 0], ArrowRight: [8, 0] };
const CLOSE_UP = 17;

/** Pick the exact spot. It opens on the whole city, and nothing is chosen until the person chooses it. */
export function SpotMap({ city, spot, focus, onPlace }: { city: City | null; spot: Spot | null; /** A ward to look at, without choosing a spot in it. */ focus: WardShape | null; onPlace: (lat: number, lng: number) => void }) {
  const t = useTranslations('report');
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<{ map: LeafletMap; L: typeof import('leaflet') } | null>(null);
  const marker = useRef<Marker | null>(null);
  const shapes = useRef(new Map<string, Polygon>());
  const place = useRef(onPlace);
  useEffect(() => { place.current = onPlace; });

  useEffect(() => {
    let live = true;
    let made: LeafletMap | null = null;
    void import('leaflet').then(({ default: L }) => {
      if (!live || !box.current) return;
      made = L.map(box.current, { scrollWheelZoom: false, zoomSnap: 0.5 });
      made.attributionControl.setPrefix(false);
      L.tileLayer(TILES.url, { maxZoom: 19, attribution: TILES.credit }).addTo(made);
      made.on('click', (event) => place.current(event.latlng.lat, event.latlng.lng));
      setMap({ map: made, L });
    });
    return () => { live = false; made?.remove(); marker.current = null; setMap(null); };
  }, []);

  useEffect(() => {
    if (!map || !city) return;
    if (!marker.current) map.map.fitBounds(city.bounds);
    const drawn = shapes.current;
    for (const ward of city.wards) drawn.set(ward.name, map.L.polygon(ward.outline, { interactive: false, className: 'cq-ward' }).addTo(map.map));
    return () => { for (const shape of drawn.values()) shape.remove(); drawn.clear(); };
  }, [map, city]);

  const ward = spot?.ward ?? focus?.name;
  useEffect(() => { for (const [name, shape] of shapes.current) shape.getElement()?.toggleAttribute('data-on', name === ward); }, [map, city, ward]);
  useEffect(() => { if (map && focus) map.map.fitBounds(focus.outline.flat(), { animate: false }); }, [map, focus]);

  const lat = spot?.lat, lng = spot?.lng;
  useEffect(() => {
    if (!map) return;
    if (lat === undefined || lng === undefined) { marker.current?.remove(); marker.current = null; return; }
    if (!marker.current) {
      const pin = map.L.marker([lat, lng], { draggable: true, icon: map.L.divIcon({ className: 'cq-droppin', html: PIN, iconSize: [36, 46], iconAnchor: [18, 45] }) }).addTo(map.map);
      pin.on('dragend', () => { const at = pin.getLatLng(); place.current(at.lat, at.lng); });
      pin.getElement()?.addEventListener('keydown', (event) => {
        const step = STEPS[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const at = map.map.containerPointToLatLng(map.map.latLngToContainerPoint(pin.getLatLng()).add(step));
        place.current(at.lat, at.lng);
      });
      marker.current = pin;
    }
    marker.current.setLatLng([lat, lng]);
    // Come close enough to see the street, but leave the map alone once the person is adjusting the pin.
    if (map.map.getZoom() === undefined || map.map.getZoom() < CLOSE_UP - 1) map.map.setView([lat, lng], CLOSE_UP, { animate: false });
    else if (!map.map.getBounds().pad(-0.1).contains([lat, lng])) map.map.panTo([lat, lng], { animate: false });
  }, [map, lat, lng]);
  useEffect(() => { marker.current?.getElement()?.setAttribute('aria-label', t('pin', { place: ward ?? t('pinUnknown') })); }, [t, ward, map, lat, lng]);

  return <div className="cq-mapcanvas cq-picker"><div ref={box} role="application" aria-label={t('map')} onKeyDown={(event) => {
    if (event.key !== 'Enter' || event.target !== event.currentTarget || !map) return;
    event.preventDefault();
    const middle = map.map.getCenter();
    onPlace(middle.lat, middle.lng);
  }} /></div>;
}
