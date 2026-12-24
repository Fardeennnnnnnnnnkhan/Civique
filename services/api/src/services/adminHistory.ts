import crypto from 'crypto';
import { Prisma, UserRole } from '@prisma/client';

const GENESIS = '0'.repeat(64);
export type AdminEventInput = { cityId: string | null; area: 'people' | 'settings'; action: string; actorId: string | null; actorRole: UserRole | null; targetId?: string | null; reason?: string | null; details?: Prisma.InputJsonObject };
const stable = (value: unknown): unknown => (Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, stable(item)])) : value);
export const adminEventHash = (event: Omit<AdminEventInput, 'details'> & { details: unknown }, previousHash: string) =>
  crypto.createHash('sha256').update(`${previousHash}|${JSON.stringify(stable({ cityId: event.cityId, area: event.area, action: event.action, actorId: event.actorId, actorRole: event.actorRole, targetId: event.targetId ?? null, reason: event.reason ?? null, details: event.details }))}`).digest('hex');

/** Every change to people and settings, one after the other. Each entry seals the one before, so a removed line shows. */
export async function recordAdminEvent(tx: Prisma.TransactionClient, event: AdminEventInput) {
  // One writer at a time, or two entries could seal the same predecessor.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('civique-admin-events'))`;
  const last = await tx.adminEvent.findFirst({ orderBy: { sequence: 'desc' }, select: { currentHash: true } });
  const previousHash = last?.currentHash ?? GENESIS, details = JSON.parse(JSON.stringify(event.details ?? {})) as Prisma.InputJsonObject;
  return tx.adminEvent.create({ data: { ...event, targetId: event.targetId ?? null, reason: event.reason ?? null, details, previousHash, currentHash: adminEventHash({ ...event, details }, previousHash) } });
}
/** True when no entry was changed or removed. */
export async function adminHistoryIsWhole(db: Pick<Prisma.TransactionClient, 'adminEvent'>): Promise<{ valid: boolean; checked: number }> {
  let previous = GENESIS, checked = 0, after: bigint | undefined;
  for (;;) {
    const page = await db.adminEvent.findMany({ where: after === undefined ? {} : { sequence: { gt: after } }, orderBy: { sequence: 'asc' }, take: 500 });
    for (const event of page) {
      if (event.previousHash !== previous || adminEventHash({ ...event, area: event.area as 'people' }, previous) !== event.currentHash) return { valid: false, checked };
      previous = event.currentHash; checked += 1; after = event.sequence;
    }
    if (page.length < 500) return { valid: true, checked };
  }
}
