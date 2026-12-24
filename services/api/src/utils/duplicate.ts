import { IncidentStatus, Prisma, PrismaClient } from '@prisma/client';
import { approximateCoordinate } from './publicIncident';

/** How close an open problem must be before a citizen is asked "Is it one of these?" */
export const NEARBY_METERS = 100;
/** Nearby problems are found by their public place, which can be up to 76 m from the exact one. */
const PUBLIC_PLACE_ERROR = 80;
/** A reporter may join any problem that was offered to them. */
export const JOIN_METERS = NEARBY_METERS + PUBLIC_PLACE_ERROR;
/** How far apart an official may still link two reports of the same problem. */
export const OFFICIAL_LINK_METERS = 250;
export const CLOSED_STATUSES: IncidentStatus[] = [IncidentStatus.RESOLVED, IncidentStatus.REJECTED, IncidentStatus.DUPLICATE];

/**
 * Calculates distance in meters between two coordinate pairs using the Haversine formula.
 */
export function getDistanceInMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth's radius in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

type Place = { category: string; cityId: string | null; latitude: number; longitude: number };
const sameCategory = (a: string, b: string) => a.replace(/^OTHERS$/, 'OTHER') === b.replace(/^OTHERS$/, 'OTHER');

/** Two reports describe the same problem only when type, city and place all agree and the problem is still open. */
export function canLinkTo(target: Place & { status: IncidentStatus }, report: Place, withinMeters: number): boolean {
  return !CLOSED_STATUSES.includes(target.status) && sameCategory(target.category, report.category) && Boolean(target.cityId) && target.cityId === report.cityId
    && getDistanceInMeters(target.latitude, target.longitude, report.latitude, report.longitude) <= withinMeters;
}

/**
 * Open problems of the same type and city around a point, nearest first. Nothing is linked here: a person decides.
 * Anyone may ask this, so distances use the public place: measuring from the exact one would give it away.
 */
export async function findNearbyIncidents(db: PrismaClient | Prisma.TransactionClient, report: Place, withinMeters = NEARBY_METERS) {
  // A bounding box keeps the query small. The distance decides.
  const reach = withinMeters + PUBLIC_PLACE_ERROR;
  const latDelta = reach / 111_320;
  const lngDelta = reach / (111_320 * Math.max(Math.cos((report.latitude * Math.PI) / 180), 0.1));
  const found = await db.incident.findMany({
    where: {
      category: { in: sameCategory(report.category, 'OTHER') ? ['OTHER', 'OTHERS'] : [report.category] },
      cityId: report.cityId,
      isPublic: true,
      status: { notIn: CLOSED_STATUSES },
      latitude: { gte: report.latitude - latDelta, lte: report.latitude + latDelta },
      longitude: { gte: report.longitude - lngDelta, lte: report.longitude + lngDelta },
    },
    orderBy: { createdAt: 'desc' },
    take: 250,
    select: { id: true, publicTrackingId: true, category: true, cityId: true, status: true, latitude: true, longitude: true, reportCount: true },
  });
  return found.map((incident) => ({ ...incident, latitude: approximateCoordinate(incident.latitude), longitude: approximateCoordinate(incident.longitude) }))
    .filter((incident) => canLinkTo(incident, report, withinMeters))
    .map((incident) => ({ ...incident, distanceMeters: getDistanceInMeters(report.latitude, report.longitude, incident.latitude, incident.longitude) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}
