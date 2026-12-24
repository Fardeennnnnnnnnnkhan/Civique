import { Prisma, UserRole, WorkOrder } from '@prisma/client';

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
