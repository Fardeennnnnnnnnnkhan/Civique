import { Prisma, UserRole, WorkOrder } from '@prisma/client';
import { getDistanceInMeters } from '../utils/duplicate';

type Db = Prisma.TransactionClient;
const DAY = 86_400_000;

/** A finish-by day ends at midnight in Indore. Null when no day was given, undefined when it is not a day from today to a year ahead. */
export function finishBy(value: unknown, now = new Date()): Date | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const end = new Date(`${value}T23:59:59+05:30`);
  // JavaScript turns 31 February into 3 March. That is not the day that was asked for.
  if (Number.isNaN(end.getTime()) || new Date(end.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) !== value) return undefined;
  return end >= now && end.getTime() <= now.getTime() + 366 * DAY ? end : undefined;
}

export const heldSecondsUntil = (order: Pick<WorkOrder, 'heldAt' | 'heldSeconds'>, now = new Date()) => order.heldSeconds + (order.heldAt ? Math.max(0, Math.round((now.getTime() - order.heldAt.getTime()) / 1000)) : 0);

/** The fields that end a hold and keep its length. Harmless when the job is not on hold. */
export const holdEnded = (order: Pick<WorkOrder, 'heldAt' | 'heldSeconds'>) => ({ heldAt: null, holdReason: null, heldByRole: null, heldSeconds: heldSecondsUntil(order) });

/** Tells the person who lost the job. The new field worker hears about it from the lifecycle event. */
export async function tellPreviousWorker(tx: Db, incident: { id: string; publicTrackingId: string }, workerId: string, key: string) {
  const user = await tx.user.findUnique({ where: { id: workerId }, select: { role: true } });
  if (user?.role !== UserRole.FIELD_WORKER) return;
  await tx.notification.createMany({ skipDuplicates: true, data: { userId: workerId, incidentId: incident.id, type: 'JOB_MOVED', title: `Job moved · ${incident.publicTrackingId}`, message: 'Someone else has this job now. You do not need to go there.', idempotencyKey: `job-moved:${incident.id}:${key}` } });
}

/** A repair photo counts as taken at the problem up to this distance. The web app shows the same limit. */
export const NEAR_METERS = 150;
export type PlaceCheck = 'NEAR' | 'FAR' | 'UNKNOWN';
/** A phone that is unsure by more than the limit does not prove anything, so its place counts as not known. */
export function checkPlace(incident: Spot, photo: { latitude: number | null; longitude: number | null; accuracy: number | null }): { meters: number | null; check: PlaceCheck } {
  if (photo.latitude === null || photo.longitude === null) return { meters: null, check: 'UNKNOWN' };
  const meters = Math.round(getDistanceInMeters(incident.latitude, incident.longitude, photo.latitude, photo.longitude));
  if (photo.accuracy !== null && photo.accuracy > NEAR_METERS) return { meters, check: 'UNKNOWN' };
  return { meters, check: meters <= NEAR_METERS ? 'NEAR' : 'FAR' };
}
type Spot = { latitude: number; longitude: number };

/** When something happened on a phone that had no signal. Never in the future, and never before `earliest`. */
export function happenedAt(value: unknown, earliest: Date, now = new Date()): Date {
  const said = typeof value === 'string' ? new Date(value) : now;
  if (Number.isNaN(said.getTime()) || said > now) return now;
  return said < earliest ? earliest : said;
}
