import crypto from 'crypto';
import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { recordAdminEvent } from './adminHistory';
import { CIVIC_HEALTH_VERSION, DEFAULT_HEALTH_WEIGHTS, MINIMUM, areWeights, calculateCivicHealth } from './civicHealthPolicy';
import type { HealthInput, HealthWeights } from './civicHealthPolicy';
import { dayName, median, midnight } from './figures';
import type { Actor } from './people';
import { PUBLIC_INCIDENTS } from './publicIncidents';
import { openCities, siteOf } from './site';

const DAYS = 30, DAY = 86_400_000, HOUR = 3_600_000;
type Db = Prisma.TransactionClient | typeof prisma;
export async function policyOf(db: Db, cityId: string): Promise<{ id: string; weights: HealthWeights } | null> {
  const [row] = await db.$queryRaw<Array<{ id: string; weights: unknown }>>`SELECT id,weights FROM civic_health_policies WHERE city_id=${cityId}::uuid AND active ORDER BY activated_at DESC NULLS LAST LIMIT 1`;
  return row && areWeights(row.weights) ? { id: row.id, weights: row.weights } : null;
}

/** The same problems, days and rules as the public figures, counted per ward in one go. */
async function countWards(cityId: string, now: Date) {
  const to = midnight(now), from = new Date(to.getTime() - DAYS * DAY);
  const where: Prisma.IncidentWhereInput = { AND: [PUBLIC_INCIDENTS, { cityId, createdAt: { gte: from, lt: to } }] };
  const [wards, rows, late] = await Promise.all([
    prisma.ward.findMany({ where: { active: true, zone: { cityId } }, select: { id: true, name: true, sourceCode: true } }),
    prisma.incident.findMany({ where, select: { id: true, wardId: true, status: true, priority: true, createdAt: true, completedAt: true, resolvedAt: true, slaDeadline: true, slaBreached: true, timelineEvents: { where: { createdAt: { lt: to }, eventType: { in: ['CITIZEN_CONFIRMED', 'CITIZEN_DISPUTED', 'INCIDENT_REOPENED'] } }, select: { eventType: true, actorRole: true } } } }),
    prisma.deadlineNotice.findMany({ where: { step: 'DUE', incident: where }, select: { incidentId: true }, distinct: ['incidentId'] }),
  ]);
  const wasLate = new Set(late.map((notice) => notice.incidentId)), empty = () => ({ reported: 0, fixed: 0, timed: 0, onTime: 0, dangerousOpen: 0, openedAgain: 0, confirmed: 0, hours: [] as number[] });
  const all = empty(), byWard = new Map(wards.map((ward) => [ward.id, empty()]));
  for (const row of rows) for (const group of [all, row.wardId ? byWard.get(row.wardId) : undefined]) {
    if (!group) continue;
    const fixed = row.status === IncidentStatus.RESOLVED && row.resolvedAt !== null && row.resolvedAt < to, never = !row.slaBreached && !wasLate.has(row.id);
    group.reported += 1;
    // An open problem that still has time says nothing about being on time yet.
    if (row.slaDeadline && (fixed || !never)) { group.timed += 1; if (never) group.onTime += 1; }
    if (!fixed) { if (row.priority === 'HIGH' || row.priority === 'CRITICAL') group.dangerousOpen += 1; continue; }
    const done = row.completedAt && row.completedAt <= row.resolvedAt! ? row.completedAt : row.resolvedAt!;
    group.fixed += 1;
    group.hours.push(Math.max(0, done.getTime() - row.createdAt.getTime()) / HOUR);
    if (row.timelineEvents.some((event) => event.eventType !== 'CITIZEN_CONFIRMED')) group.openedAgain += 1;
    if (row.timelineEvents.some((event) => event.eventType === 'CITIZEN_CONFIRMED' && event.actorRole === 'CITIZEN')) group.confirmed += 1;
  }
  const toInput = ({ hours, ...group }: ReturnType<typeof empty>): HealthInput => ({ ...group, medianHours: median(hours) });
  return { from, to, city: toInput(all), wards: wards.map((ward) => ({ id: ward.id, name: ward.name, number: ward.sourceCode, input: toInput(byWard.get(ward.id)!) })) };
}
type Count = Awaited<ReturnType<typeof countWards>>;
const KEEP_MS = 10 * 60_000, kept = new Map<string, { until: number; count: Promise<Count> }>();
function counted(cityId: string, now: Date) {
  const key = `${cityId}:${dayName(now)}`, old = kept.get(key);
  if (old && old.until > now.getTime()) return old.count;
  kept.clear();
  const count = countWards(cityId, now);
  kept.set(key, { until: now.getTime() + KEEP_MS, count });
  count.catch(() => kept.delete(key));
  return count;
}
export const forgetHealth = () => kept.clear();

export async function healthOf(cityId: string, now = new Date(), weights?: HealthWeights) {
  const [count, policy] = await Promise.all([counted(cityId, now), policyOf(prisma, cityId)]), used = weights ?? policy?.weights ?? DEFAULT_HEALTH_WEIGHTS;
  const wards = count.wards.map(({ input, ...ward }) => ({ ...ward, reported: input.reported >= MINIMUM ? input.reported : null, ...calculateCivicHealth(input, used) }));
  return {
    version: CIVIC_HEALTH_VERSION, period: { days: DAYS, from: dayName(count.from), to: dayName(new Date(count.to.getTime() - 1)) }, minimum: MINIMUM, weights: used, city: { reported: count.city.reported >= MINIMUM ? count.city.reported : null, ...calculateCivicHealth(count.city, used) },
    wards: wards.sort((a, b) => (a.score ?? 999) - (b.score ?? 999) || a.name.localeCompare(b.name)),
  };
}
export async function wardHealth(cityId: string, wardId: string, now = new Date()) {
  const { wards, ...rest } = await healthOf(cityId, now), ward = wards.find((item) => item.id === wardId);
  if (!ward) return null;
  const history = await prisma.$queryRaw<Array<{ day: string; score: number }>>`SELECT DISTINCT ON (snapshot_date) to_char(snapshot_date,'YYYY-MM-DD') AS day,score::float score FROM civic_health_snapshots WHERE ward_id=${wardId}::uuid AND NOT suppressed AND score IS NOT NULL AND explanation->>'version'=${CIVIC_HEALTH_VERSION} ORDER BY snapshot_date DESC,created_at DESC LIMIT 90`;
  return { ...rest, ward, history: history.reverse() };
}

/** Writes down the score of each ward once a day, so a change over time can be seen. A second run of the day adds nothing. */
export async function keepHealth(now = new Date()): Promise<number> {
  let kept = 0;
  for (const { id } of await openCities()) kept += await keepHealthOf(id, now);
  return kept;
}
async function keepHealthOf(cityId: string, now: Date): Promise<number> {
  const site = await siteOf(cityId);
  if (!site.cityId || !site.features.health) return 0;
  // A city starts with the usual weights. They are saved now, because every score belongs to the weights it was made with.
  if (!await policyOf(prisma, site.cityId)) await prisma.$executeRaw`INSERT INTO civic_health_policies (city_id,version,weights,active,activated_at) VALUES (${site.cityId}::uuid,${CIVIC_HEALTH_VERSION},${JSON.stringify(DEFAULT_HEALTH_WEIGHTS)}::jsonb,true,NOW()) ON CONFLICT (city_id,version) DO UPDATE SET active=true,activated_at=NOW()`;
  const policy = await policyOf(prisma, site.cityId);
  if (!policy) return 0;
  const day = dayName(new Date(midnight(now).getTime() - 1));
  const [{ done }] = await prisma.$queryRaw<Array<{ done: number }>>`SELECT count(*)::int done FROM civic_health_snapshots WHERE policy_id=${policy.id}::uuid AND snapshot_date=${day}::date`;
  if (done) return 0;
  const { wards } = await healthOf(site.cityId, now), measured = (parts: object) => { const values = Object.values(parts), known = values.filter((value) => value !== null).length; return Number((known / values.length).toFixed(3)); };
  const rows = wards.map((ward) => Prisma.sql`(${site.cityId}::uuid,${ward.id}::uuid,${policy.id}::uuid,${day}::date,${midnight(now)},${ward.score}::decimal,${measured(ward.parts)}::decimal,${measured(ward.parts)}::decimal,${ward.score === null},${JSON.stringify(ward.parts)}::jsonb,${JSON.stringify({ version: CIVIC_HEALTH_VERSION })}::jsonb)`);
  if (!rows.length) return 0;
  return prisma.$executeRaw`INSERT INTO civic_health_snapshots (city_id,ward_id,policy_id,snapshot_date,source_watermark,score,confidence,completeness,suppressed,components,explanation) VALUES ${Prisma.join(rows)} ON CONFLICT (ward_id,snapshot_date,policy_id) DO NOTHING`;
}

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
/** New weights are a new policy. The old one stays, so an older score can still be explained. */
export async function saveWeights(actor: Actor, cityId: string, seen: string | null, weights: HealthWeights) {
  if (!areWeights(weights)) throw fail('VALIDATION_ERROR', 'The weights must add up to 100.');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`health:${cityId}`}))`;
    const before = await policyOf(tx, cityId);
    if ((before?.id ?? null) !== seen) throw fail('CHANGED', 'Someone else saved these settings in the meantime. Reload the page and try again.');
    await tx.$executeRaw`UPDATE civic_health_policies SET active=false WHERE city_id=${cityId}::uuid AND active`;
    await tx.$executeRaw`INSERT INTO civic_health_policies (city_id,version,weights,active,created_by,activated_at) VALUES (${cityId}::uuid,${`v-${crypto.randomUUID()}`},${JSON.stringify(weights)}::jsonb,true,${actor.id}::uuid,NOW())`;
    const old = before?.weights ?? DEFAULT_HEALTH_WEIGHTS, percent = (value: number) => Math.round(value * 100);
    await recordAdminEvent(tx, { cityId, area: 'settings', action: 'HEALTH_WEIGHTS_SAVED', actorId: actor.id, actorRole: actor.role, details: Object.fromEntries((Object.keys(weights) as Array<keyof HealthWeights>).filter((part) => percent(old[part]) !== percent(weights[part])).map((part) => [part, { from: percent(old[part]), to: percent(weights[part]) }])) });
  });
}
