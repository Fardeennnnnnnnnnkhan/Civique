import { prisma } from '../db';

/**
 * Checks if a coordinate point (latitude, longitude) is inside a single polygon ring boundary.
 * Uses the standard Ray-Casting algorithm.
 * @param latitude The latitude of the point to check.
 * @param longitude The longitude of the point to check.
 * @param polygonCoords An array of [longitude, latitude] coordinates forming the polygon outer boundary ring.
 */
export function isPointInPolygon(
  latitude: number,
  longitude: number,
  polygonCoords: [number, number][]
): boolean {
  let inside = false;
  const x = longitude;
  const y = latitude;

  for (let i = 0, j = polygonCoords.length - 1; i < polygonCoords.length; j = i++) {
    const xi = polygonCoords[i][0]; // Longitude
    const yi = polygonCoords[i][1]; // Latitude
    const xj = polygonCoords[j][0]; // Longitude
    const yj = polygonCoords[j][1]; // Latitude

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }

  return inside;
}

/**
 * Checks if a coordinate point is inside a GeoJSON geometry.
 * Supports both standard "Polygon" and "MultiPolygon" boundary geometry shapes.
 */
export function isPointInGeometry(
  latitude: number,
  longitude: number,
  geometry: { type: string; coordinates: any }
): boolean {
  if (!geometry || !geometry.coordinates) {
    return false;
  }

  if (geometry.type === 'Polygon') {
    // GeoJSON Polygon coordinates format: [ [ [lng, lat], [lng, lat], ... ] ]
    const outerRing = geometry.coordinates[0] as [number, number][];
    return isPointInPolygon(latitude, longitude, outerRing) && !(geometry.coordinates.slice(1) as [number, number][][]).some((ring) => isPointInPolygon(latitude, longitude, ring));
  }

  if (geometry.type === 'MultiPolygon') {
    // GeoJSON MultiPolygon coordinates format: [ [ [ [lng, lat], ... ] ], [ [ [lng, lat], ... ] ] ]
    const polygons = geometry.coordinates as [number, number][][][];
    for (const polygon of polygons) {
      if (polygon[0]) {
        const outerRing = polygon[0];
        if (isPointInPolygon(latitude, longitude, outerRing) && !(polygon.slice(1) as [number, number][][]).some((ring) => isPointInPolygon(latitude, longitude, ring))) {
          return true;
        }
      }
    }
  }

  return false;
}

export function clearGeofenceCache(): void { cachedWards = null; cachedWardsPromise = null; cachedShapes.clear(); }

let cachedWards: any[] | null = null;
let cachedWardsPromise: Promise<any[]> | null = null;

async function loadWards(): Promise<any[]> {
  if (!cachedWards) {
    if (!cachedWardsPromise) {
      console.log('[Geofence Cache] Cache miss. Loading the ward boundaries.');
      cachedWardsPromise = prisma.ward.findMany({
        where: { active: true, zone: { city: { active: true } } },
        include: {
          zone: {
            include: {
              city: {
                include: {
                  state: true,
                },
              },
            },
          },
        },
      }).then((wards) => {
        cachedWards = wards;
        console.log(`[Geofence Cache] Loaded and cached ${wards.length} ward boundaries.`);
        return wards;
      }).catch((err) => {
        cachedWardsPromise = null;
        throw err;
      });
    }
    await cachedWardsPromise;
  }
  return cachedWards || [];
}

/**
 * Resolves a coordinate pair (latitude, longitude) to its corresponding Ward, Zone, City, and State.
 * Iterates through all wards in the database and performs a geofence collision test.
 * @returns An object containing the mapped geographic entities, or null if no geofence matched.
 */
export async function resolveLocationToWard(latitude: number, longitude: number) {
  const wards = await loadWards();
  for (const ward of wards) {
    try {
      const boundaryObj = ward.boundary as any;
      if (!boundaryObj) {
        continue;
      }

      if (isPointInGeometry(latitude, longitude, boundaryObj)) {
        return {
          wardId: ward.id,
          wardName: ward.name,
          zoneId: ward.zone.id,
          zoneName: ward.zone.name,
          cityId: ward.zone.city.id,
          cityName: ward.zone.city.name,
          stateId: ward.zone.city.state?.id || null,
          stateName: ward.zone.city.state?.name || null,
        };
      }
    } catch (e) {
      console.error(`Error resolving geofence for ward ${ward.name}:`, e);
    }
  }

  return null;
}

type Pair = [number, number];
/** Drops the points of a line that sit within `tolerance` degrees of it (Douglas-Peucker). */
export function simplifyLine(points: Pair[], tolerance: number): Pair[] {
  if (points.length < 3) return points;
  const [ax, ay] = points[0], [bx, by] = points[points.length - 1];
  const length = Math.hypot(bx - ax, by - ay);
  let far = 0, index = 0;
  points.forEach(([x, y], at) => {
    const distance = length ? Math.abs((by - ay) * x - (bx - ax) * y + bx * ay - by * ax) / length : Math.hypot(x - ax, y - ay);
    if (distance > far) { far = distance; index = at; }
  });
  if (far <= tolerance) return [points[0], points[points.length - 1]];
  return [...simplifyLine(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplifyLine(points.slice(index), tolerance)];
}

export type WardShape = { id: string; name: string; number: string | null; center: Pair; outline: Pair[][] };
const cachedShapes = new Map<string, { wards: WardShape[]; bounds: [Pair, Pair] }>();

/** Officials of a city that is not open yet see its map as well. */
const wardsForMap = async (cityId: string | null) => { const open = (await loadWards()).filter((ward) => ward.zone.city.id === cityId); return open.length || !cityId ? open : prisma.ward.findMany({ where: { active: true, zone: { cityId } } }); };
/** Every ward of one city as a light outline for maps, as [latitude, longitude]. Good to about 30 m, so never use it to decide a ward. */
export async function wardShapes(cityId: string | null) {
  const known = cachedShapes.get(cityId ?? '');
  if (known) return known;
  const corners = { south: 90, west: 180, north: -90, east: -180 };
  const wards = (await wardsForMap(cityId)).flatMap((ward): WardShape[] => {
    const { type, coordinates } = (ward.boundary ?? {}) as { type?: string; coordinates?: any };
    const rings: Pair[][] = type === 'Polygon' ? [coordinates[0]] : type === 'MultiPolygon' ? coordinates.map((polygon: Pair[][]) => polygon[0]) : [];
    if (!rings.length) return [];
    const main = rings.reduce((a, b) => (b.length > a.length ? b : a));
    for (const [lng, lat] of rings.flat()) {
      corners.south = Math.min(corners.south, lat); corners.north = Math.max(corners.north, lat);
      corners.west = Math.min(corners.west, lng); corners.east = Math.max(corners.east, lng);
    }
    const round = ([lng, lat]: Pair): Pair => [Number(lat.toFixed(5)), Number(lng.toFixed(5))];
    // A closed ring starts and ends at one point, so it is simplified in two halves.
    const outline = rings.map((ring) => { const half = Math.floor(ring.length / 2); return [...simplifyLine(ring.slice(0, half + 1), 0.0003).slice(0, -1), ...simplifyLine(ring.slice(half), 0.0003)].map(round); });
    return [{ id: ward.id, name: ward.name, number: ward.sourceCode ?? null, center: round(pointInside(main)), outline }];
  });
  const shapes = { wards, bounds: [[corners.south, corners.west], [corners.north, corners.east]] as [Pair, Pair] };
  if (wards.length) cachedShapes.set(cityId ?? '', shapes);
  return shapes;
}

/** A point that is really inside the ring: the middle of its widest stretch, halfway up. */
function pointInside(ring: Pair[]): Pair {
  const lats = ring.map((pair) => pair[1]);
  const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const crossings = ring.flatMap((a, index): number[] => { const b = ring[(index + 1) % ring.length]; return a[1] > lat !== b[1] > lat ? [a[0] + ((lat - a[1]) / (b[1] - a[1])) * (b[0] - a[0])] : []; }).sort((a, b) => a - b);
  let best: Pair = ring[0], width = -1;
  for (let index = 0; index + 1 < crossings.length; index += 2) if (crossings[index + 1] - crossings[index] > width) { width = crossings[index + 1] - crossings[index]; best = [(crossings[index] + crossings[index + 1]) / 2, lat]; }
  return best;
}
