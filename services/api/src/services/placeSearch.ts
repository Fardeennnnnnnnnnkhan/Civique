import { resolveLocationToWard, wardShapes } from '../utils/geofence';

export type Place = { label: string; ward: string; latitude: number; longitude: number };

/**
 * PLACE_SEARCH_URL is the address of a Photon server (https://github.com/komoot/photon), the free search over
 * OpenStreetMap. Without it people can still search by ward name, tap the map or share their location.
 */
export const placeSearchReady = () => Boolean(process.env.PLACE_SEARCH_URL);

export async function searchPlaces(query: string, cityId: string | null): Promise<Place[]> {
  if (!placeSearchReady()) return [];
  const { bounds: [[south, west], [north, east]] } = await wardShapes(cityId);
  const url = new URL('/api', process.env.PLACE_SEARCH_URL);
  for (const [key, value] of Object.entries({ q: query, limit: 10, lang: 'en', bbox: [west, south, east, north].join(',') })) url.searchParams.set(key, String(value));
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'civic-report-place-search' } });
  if (!response.ok) throw new Error(`PLACE_SEARCH_${response.status}`);
  const { features = [] } = await response.json() as { features?: Array<{ geometry?: { coordinates?: [number, number] }; properties?: Record<string, string | undefined> }> };
  const places = new Map<string, Place>();
  for (const { geometry, properties = {} } of features) {
    const [longitude, latitude] = geometry?.coordinates ?? [];
    if (typeof latitude !== 'number' || typeof longitude !== 'number') continue;
    const label = [properties.name ?? [properties.housenumber, properties.street].filter(Boolean).join(' '), properties.name ? properties.street : undefined].filter(Boolean).join(', ').slice(0, 120);
    const ward = label && await resolveLocationToWard(latitude, longitude);
    if (ward && !places.has(`${label}|${ward.wardId}`)) places.set(`${label}|${ward.wardId}`, { label, ward: ward.wardName, latitude, longitude });
  }
  return [...places.values()].slice(0, 6);
}
