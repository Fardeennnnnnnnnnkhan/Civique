'use client';

import { useEffect, useRef } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import { TILES } from '@/lib/tiles';

type Point = { latitude: number; longitude: number };

/** Two places and the line between them, or one place. The distance is written next to it, so the picture is only an extra. */
export function PairMap({ first, second, label }: { first: Point; second?: Point; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [a, b, c, d] = [first.latitude, first.longitude, second?.latitude, second?.longitude];
  useEffect(() => {
    let live = true, made: LeafletMap | null = null;
    void import('leaflet').then(({ default: L }) => {
      if (!live || !box.current) return;
      made = L.map(box.current, { zoomControl: false, dragging: false, scrollWheelZoom: false, touchZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false });
      made.attributionControl.setPrefix(false);
      const pair = c !== undefined && d !== undefined;
      if (pair) made.fitBounds([[a, b], [c, d]], { padding: [36, 36], maxZoom: 18, animate: false }); else made.setView([a, b], 16);
      L.tileLayer(TILES.url, { maxZoom: 19, attribution: TILES.credit }).addTo(made);
      if (pair) L.polyline([[a, b], [c, d]], { interactive: false, className: 'cq-pairline' }).addTo(made);
      const pin = (at: [number, number], isNew: boolean) => L.marker(at, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'cq-pairpin', html: `<span${isNew ? ' data-new' : ''}></span>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(made!);
      if (pair) pin([c, d], false);
      pin([a, b], true);
    });
    return () => { live = false; made?.remove(); };
  }, [a, b, c, d]);
  return <div className="cq-mapcanvas cq-minimap" role="img" aria-label={label}><div ref={box} /></div>;
}
