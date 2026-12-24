import { Incident, IncidentStatus, Prisma, PrismaClient, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { incidentScope } from '../utils/scope';
import type { ScopedUser } from '../utils/scope';
import { canTriage } from './policies';
import type { PolicyActor } from './policies';
import { persistIncidentPriority } from './priorityEngine';
import { addWorkingHours, workingMillisecondsBetween } from './slaCalendar';
import { emitLifecycle } from './workflowEvents';

/**
 * One clock per problem. It counts from the first report, by the hours of the responsible department, and
 * `incidents.sla_deadline` holds the result. Someone higher up is told when it runs out; the job never moves away.
 */
type Db = Prisma.TransactionClient | PrismaClient;
const HOUR = 3_600_000;
const ZONE = 'Asia/Kolkata';
export type Rules = { policyId: string | null; warningHours: number; zoneLateHours: number; cityLateHours: number; stopOnDaysOff: boolean; holidays: string[] };
/** The clock runs while someone still has to do something. While the citizens decide, it rests. */
export const CLOCK_RUNS: IncidentStatus[] = ['REPORTED', 'AI_REVIEW', 'OPEN', 'ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLUTION_SUBMITTED', 'AI_VERIFICATION', 'REOPENED', 'DISPUTED', 'ESCALATED'];
/** A ward officer may not stop their own clock. */
export const MAY_PAUSE: UserRole[] = [UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

const days = (value: unknown) => (Array.isArray(value) ? value.filter((day): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) : []);
export async function rulesFor(db: Db, cityId: string | null): Promise<Rules> {
  const now = new Date();
  const [policy] = await db.slaPolicy.findMany({ where: { active: true, effectiveFrom: { lte: now }, AND: [{ OR: [{ cityId }, { cityId: null }] }, { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }] }, orderBy: [{ cityId: { sort: 'asc', nulls: 'last' } }, { version: 'desc' }], take: 1 });
  return { policyId: policy?.id ?? null, warningHours: policy?.warningHours ?? 4, zoneLateHours: policy?.zoneLateHours ?? 24, cityLateHours: policy?.cityLateHours ?? 48, stopOnDaysOff: policy?.stopOnDaysOff ?? true, holidays: days(policy?.holidays) };
}
/** Around the clock, but not on Sundays and holidays when the days off count. */
const calendar = (rules: Rules, skips: boolean) => ({ workingDays: skips ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6], windows: [{ start: '00:00', end: '24:00' }], holidays: skips ? rules.holidays : [] });
export const addHours = (start: Date, hours: number, skips: boolean, rules: Rules) => addWorkingHours(start, hours, ZONE, calendar(rules, skips));
/** Clock time between two moments. Negative when `to` lies before `from`. */
export const clockMs = (from: Date, to: Date, skips: boolean, rules: Rules) => (to >= from ? workingMillisecondsBetween(from, to, ZONE, calendar(rules, skips)) : -workingMillisecondsBetween(to, from, ZONE, calendar(rules, skips)));

async function policyIdFor(db: Db, rules: Rules, cityId: string | null) {
  return rules.policyId ?? (await db.slaPolicy.create({ data: { name: 'Civique deadline rules', cityId, version: 1 } })).id;
}

type Clock = Pick<Incident, 'id' | 'cityId' | 'departmentId' | 'priority'>;
/** Starts the clock, or sets it by another department's hours from the same start. A new round follows an answer of "not fixed". */
export async function setClock(db: Db, incident: Clock, { start, newRound }: { start?: Date; newRound?: boolean } = {}): Promise<Date | null> {
  const old = await db.incidentSla.findUnique({ where: { incidentId: incident.id } });
  // A paused deadline stays paused. It gets its new hours from the time that is left.
  if (old?.state === 'PAUSED' && !newRound) return null;
  const department = incident.departmentId ? await db.department.findUnique({ where: { id: incident.departmentId }, select: { defaultSlaHours: true } }) : null;
  if (!department) { await db.incident.update({ where: { id: incident.id }, data: { slaDeadline: null, slaBreached: false } }); return null; }
  const rules = await rulesFor(db, incident.cityId);
  const skips = rules.stopOnDaysOff && incident.priority !== 'CRITICAL';
  const from = start ?? old?.startedAt ?? new Date();
  const deadline = addHours(from, department.defaultSlaHours, skips, rules);
  const clock = { startedAt: from, deadlineAt: deadline, hours: department.defaultSlaHours, skipsDaysOff: skips, state: 'ACTIVE', pausedAt: null, pausedReason: null, resumeOn: null, remainingSeconds: null };
  await db.incidentSla.upsert({ where: { incidentId: incident.id }, create: { ...clock, incidentId: incident.id, policyId: await policyIdFor(db, rules, incident.cityId) }, update: { ...clock, ...(newRound ? { round: { increment: 1 } } : {}) } });
  await db.incident.update({ where: { id: incident.id }, data: { slaDeadline: deadline, slaBreached: deadline <= new Date(), deadlinePausedAt: null } });
  return deadline;
}

type Step = 'WARN' | 'DUE' | 'ZONE' | 'CITY';
const EVENT: Record<Step, string> = { WARN: 'DEADLINE_WARNED', DUE: 'DEADLINE_PASSED', ZONE: 'DEADLINE_LATE', CITY: 'DEADLINE_VERY_LATE' };
/** The steps that are due now. A warning makes no sense any more once the deadline has passed. */
export function stepsDue(deadline: Date, now: Date, skips: boolean, rules: Rules): Step[] {
  if (now < deadline) return now.getTime() >= deadline.getTime() - rules.warningHours * HOUR ? ['WARN'] : [];
  const late = clockMs(deadline, now, skips, rules) / HOUR;
  return ['DUE', ...(late >= rules.zoneLateHours ? ['ZONE' as const] : []), ...(late >= rules.cityLateHours ? ['CITY' as const] : [])];
}

/** Who hears about a step. A missing department head or zonal officer is skipped, so nothing late goes unheard. */
async function peopleFor(db: Db, step: Step, incident: Incident): Promise<{ role: UserRole | null; ids: string[] }> {
  if (step === 'WARN') return { role: UserRole.WARD_OFFICER, ids: [incident.triageOwnerId, incident.assignedTo].filter((id): id is string => Boolean(id)) };
  const active = { active: true, ...(incident.cityId ? { cityId: incident.cityId } : {}) };
  const ladder: Array<[UserRole, Prisma.UserWhereInput | null]> = [
    [UserRole.DEPARTMENT_HEAD, incident.departmentId ? { active: true, departmentId: incident.departmentId } : null],
    [UserRole.ZONAL_OFFICER, incident.zoneId ? { active: true, zoneId: incident.zoneId } : null],
    [UserRole.COMMISSIONER, incident.cityId ? active : null], [UserRole.CITY_ADMIN, incident.cityId ? active : null],
  ];
  for (const [role, where] of ladder.slice({ DUE: 0, ZONE: 1, CITY: 2 }[step])) {
    const people = where ? await db.user.findMany({ where: { ...where, role }, select: { id: true } }) : [];
    if (people.length) return { role, ids: people.map((person) => person.id) };
  }
  return { role: null, ids: [] };
}

async function check(id: string, now: Date): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const [free] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM incidents WHERE id=${id}::uuid FOR UPDATE SKIP LOCKED`;
    const incident = free && await tx.incident.findUnique({ where: { id } });
    if (!incident?.slaDeadline || !CLOCK_RUNS.includes(incident.status)) return 0;
    const rules = await rulesFor(tx, incident.cityId);
    let clock = await tx.incidentSla.findUnique({ where: { incidentId: id } });
    // Problems from before this module keep the deadline they have.
    if (!clock) clock = await tx.incidentSla.create({ data: { incidentId: id, policyId: await policyIdFor(tx, rules, incident.cityId), startedAt: incident.createdAt, deadlineAt: incident.slaDeadline } });
    let deadline = incident.slaDeadline;
    if (incident.priority === 'CRITICAL' && clock.skipsDaysOff && clock.hours) {
      // Critical problems never rest. The clock is set as if the days off had counted.
      deadline = new Date(clock.startedAt.getTime() + (clock.hours * 3600 + clock.pausedSeconds) * 1000);
      clock = await tx.incidentSla.update({ where: { id: clock.id }, data: { skipsDaysOff: false, deadlineAt: deadline } });
      await tx.incident.update({ where: { id }, data: { slaDeadline: deadline } });
    }
    let told = 0;
    for (const step of stepsDue(deadline, now, clock.skipsDaysOff, rules)) {
      const people = await peopleFor(tx, step, incident);
      const saved = await tx.deadlineNotice.createMany({ skipDuplicates: true, data: { incidentId: id, round: clock.round, step, toldRole: people.role, toldUserIds: people.ids } });
      if (!saved.count) continue;
      told += 1;
      if (step === 'DUE') await tx.incident.update({ where: { id }, data: { slaBreached: true } });
      if (step === 'WARN' || step === 'DUE') await persistIncidentPriority(tx, id);
      await logIncidentChange(tx, id, EVENT[step], 'DEADLINE_RULES', { round: clock.round, deadline, toldRole: people.role, toldUserIds: people.ids });
      await emitLifecycle(tx, { incidentId: id, eventType: EVENT[step], state: incident.status, actorLabel: 'Deadline rules', visibility: 'OFFICIAL', metadata: { toldRole: people.role, dueAt: deadline.toISOString() }, recipients: people.ids, correlationId: `deadline:${id}:${clock.round}:${step}` });
    }
    return told;
  }, { maxWait: 15_000, timeout: 30_000 });
}

/** Tells everyone who has to know by now, once each, and starts the clocks whose pause is over. */
export async function runDeadlines(now = new Date()): Promise<{ checked: number; told: number; resumed: number; failed: number }> {
  const result = { checked: 0, told: 0, resumed: 0, failed: 0 };
  const over = await prisma.incidentSla.findMany({ where: { state: 'PAUSED', resumeOn: { lte: now } }, select: { incidentId: true }, take: 500 });
  for (const { incidentId } of over) try { await resumeClock(null, incidentId, now); result.resumed += 1; } catch (error) { result.failed += 1; console.error('[Deadlines] Could not start a clock again:', (error as Error).message); }
  // The longest warning that settings allow is 24 hours. Problems where everyone has been told are left out.
  const waiting = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT i.id FROM incidents i LEFT JOIN incident_sla s ON s.incident_id=i.id
    WHERE i.sla_deadline<=${new Date(now.getTime() + 24 * HOUR)} AND i.status=ANY(${CLOCK_RUNS}::"IncidentStatus"[])
      AND NOT EXISTS (SELECT 1 FROM deadline_notices n WHERE n.incident_id=i.id AND n.round=COALESCE(s.round,1) AND n.step='CITY')
    ORDER BY i.sla_deadline LIMIT 2000`;
  for (const { id } of waiting) try { result.checked += 1; result.told += await check(id, now); } catch (error) { result.failed += 1; console.error('[Deadlines] Could not check a problem:', (error as Error).message); }
  return result;
}

async function locked(tx: Prisma.TransactionClient, actor: PolicyActor | null, id: string) {
  await tx.$queryRaw`SELECT id FROM incidents WHERE id=${id}::uuid FOR UPDATE`;
  const incident = await tx.incident.findFirst({ where: { id, ...(actor ? incidentScope(actor) : {}) } });
  if (!incident) throw fail('NOT_FOUND', 'Incident was not found in your area.');
  if (actor && (!MAY_PAUSE.includes(actor.role) || !canTriage(actor, incident))) throw fail('FORBIDDEN', 'Only a department head or someone above can change a deadline.');
  return incident;
}

/** Stops the clock until a day. The time that is left is kept. */
export async function pauseClock(actor: PolicyActor, id: string, reason: string, until: Date) {
  return prisma.$transaction(async (tx) => {
    const incident = await locked(tx, actor, id);
    if (!CLOCK_RUNS.includes(incident.status) || !incident.slaDeadline) throw fail('INVALID_STATE', incident.deadlinePausedAt ? 'This deadline is already paused.' : 'This problem has no running deadline.');
    const rules = await rulesFor(tx, incident.cityId), now = new Date();
    const clock = await tx.incidentSla.upsert({ where: { incidentId: id }, update: {}, create: { incidentId: id, policyId: await policyIdFor(tx, rules, incident.cityId), startedAt: incident.createdAt, deadlineAt: incident.slaDeadline } });
    const remainingSeconds = Math.round(clockMs(now, incident.slaDeadline, clock.skipsDaysOff, rules) / 1000);
    await tx.incidentSla.update({ where: { id: clock.id }, data: { state: 'PAUSED', pausedAt: now, pausedReason: reason, resumeOn: until, remainingSeconds, deadlineAt: incident.slaDeadline } });
    const saved = await tx.incident.update({ where: { id }, data: { slaDeadline: null, slaBreached: false, deadlinePausedAt: now } });
    await logIncidentChange(tx, id, 'DEADLINE_PAUSED', actor.id, { reason, until, previousDeadline: incident.slaDeadline, remainingSeconds });
    await emitLifecycle(tx, { incidentId: id, eventType: 'DEADLINE_PAUSED', state: incident.status, actorId: actor.id, actorRole: actor.role, actorLabel: 'Official', visibility: 'OFFICIAL', metadata: { reason, until: until.toISOString() }, correlationId: `deadline-paused:${clock.id}:${now.getTime()}` });
    return saved;
  }, { maxWait: 15_000, timeout: 30_000 });
}

/** Starts the clock again, by an official or by itself (`actor` null). */
export async function resumeClock(actor: PolicyActor | null, id: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const incident = await locked(tx, actor, id);
    const clock = await tx.incidentSla.findUnique({ where: { incidentId: id } });
    if (!clock || clock.state !== 'PAUSED' || !clock.pausedAt) throw fail('INVALID_STATE', 'This deadline is not paused.');
    const rules = await rulesFor(tx, incident.cityId), left = clock.remainingSeconds ?? 0;
    const deadline = left >= 0 ? addHours(now, left / 3600, clock.skipsDaysOff, rules) : new Date(now.getTime() + left * 1000);
    await tx.incidentSla.update({ where: { id: clock.id }, data: { state: 'ACTIVE', pausedAt: null, pausedReason: null, resumeOn: null, remainingSeconds: null, deadlineAt: deadline, pausedSeconds: { increment: Math.max(0, Math.round((now.getTime() - clock.pausedAt.getTime()) / 1000)) } } });
    const saved = await tx.incident.update({ where: { id }, data: { slaDeadline: deadline, slaBreached: deadline <= now, deadlinePausedAt: null } });
    await logIncidentChange(tx, id, 'DEADLINE_RESUMED', actor?.id ?? 'DEADLINE_RULES', { deadline, byItself: !actor });
    await emitLifecycle(tx, { incidentId: id, eventType: 'DEADLINE_RESUMED', state: incident.status, ...(actor ? { actorId: actor.id, actorRole: actor.role } : {}), actorLabel: actor ? 'Official' : 'Deadline rules', visibility: 'OFFICIAL', metadata: { dueAt: deadline.toISOString() }, correlationId: `deadline-resumed:${clock.id}:${now.getTime()}` });
    return saved;
  }, { maxWait: 15_000, timeout: 30_000 });
}

export const DEADLINE_TABS = ['late', 'soon', 'paused'] as const;
export type DeadlineTab = (typeof DEADLINE_TABS)[number];
const SHOWN_STEPS: Step[] = ['WARN', 'DUE', 'ZONE', 'CITY'];
const running = { status: { in: CLOCK_RUNS } } satisfies Prisma.IncidentWhereInput;

/** The problems of this official's area by clock, closest first, with who has been told so far. */
export async function listDeadlines(actor: ScopedUser, tab: DeadlineTab, page: number, limit: number) {
  const now = new Date(), rules = await rulesFor(prisma, actor.cityId);
  const where: Record<DeadlineTab, Prisma.IncidentWhereInput> = {
    late: { ...running, slaDeadline: { lt: now } }, soon: { ...running, slaDeadline: { gte: now, lte: new Date(now.getTime() + rules.warningHours * HOUR) } }, paused: { ...running, deadlinePausedAt: { not: null } },
  };
  const within = (key: DeadlineTab): Prisma.IncidentWhereInput => ({ AND: [incidentScope(actor), where[key]] });
  const [rows, late, soon, paused] = await Promise.all([
    prisma.incident.findMany({
      where: within(tab), orderBy: tab === 'paused' ? [{ slaState: { resumeOn: 'asc' } }, { id: 'asc' }] : [{ slaDeadline: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit,
      select: { id: true, publicTrackingId: true, category: true, status: true, priority: true, slaDeadline: true, deadlinePausedAt: true, departmentId: true, cityId: true, zoneId: true, wardId: true, triageOwnerId: true, ward: { select: { name: true } }, assignee: { select: { email: true } }, reports: { orderBy: { createdAt: 'asc' }, take: 1, select: { title: true } }, slaState: { select: { round: true, pausedReason: true, resumeOn: true } }, deadlineNotices: { select: { round: true, step: true, toldRole: true } } },
    }),
    ...DEADLINE_TABS.map((key) => prisma.incident.count({ where: within(key) })),
  ]);
  const departments = new Map((await prisma.department.findMany({ where: { id: { in: rows.flatMap((row) => row.departmentId ?? []) } }, select: { id: true, name: true } })).map((item) => [item.id, item.name]));
  return {
    warningHours: rules.warningHours, counts: { late, soon, paused }, pagination: { page, limit, total: { late, soon, paused }[tab] },
    rows: rows.map(({ reports, slaState, deadlineNotices, departmentId, assignee, ward, ...row }) => ({
      id: row.id, trackingId: row.publicTrackingId, title: reports[0]?.title ?? null, category: row.category, status: row.status, priority: row.priority, slaDeadline: row.slaDeadline, ward: ward?.name ?? null, department: departmentId ? departments.get(departmentId) ?? null : null, workerEmail: assignee?.email ?? null,
      paused: slaState && row.deadlinePausedAt ? { reason: slaState.pausedReason, until: slaState.resumeOn } : null,
      told: SHOWN_STEPS.flatMap((step) => deadlineNotices.find((notice) => notice.step === step && notice.round === (slaState?.round ?? 1))?.toldRole ?? []),
      mayPause: MAY_PAUSE.includes(actor.role) && canTriage(actor as PolicyActor, { ...row, departmentId }),
    })),
  };
}

/** Who was told about which deadline, newest first. */
export async function deadlineHistory(actor: ScopedUser, page: number, limit: number) {
  const where: Prisma.IncidentTimelineEventWhereInput = { eventType: { startsWith: 'DEADLINE_' }, incident: { is: incidentScope(actor) } };
  const [events, total] = await Promise.all([
    prisma.incidentTimelineEvent.findMany({ where, orderBy: { sequence: 'desc' }, skip: (page - 1) * limit, take: limit, select: { id: true, eventType: true, actorRole: true, metadata: true, createdAt: true, incident: { select: { id: true, publicTrackingId: true, category: true, ward: { select: { name: true } }, reports: { orderBy: { createdAt: 'asc' }, take: 1, select: { title: true } } } } } }),
    prisma.incidentTimelineEvent.count({ where }),
  ]);
  return { pagination: { page, limit, total }, events: events.map(({ incident, metadata, ...event }) => { const { toldRole, reason } = (metadata ?? {}) as { toldRole?: UserRole | null; reason?: string }; return { ...event, toldRole: toldRole ?? null, reason: reason ?? null, incident: { id: incident.id, trackingId: incident.publicTrackingId, category: incident.category, ward: incident.ward?.name ?? null, title: incident.reports[0]?.title ?? null } }; }) };
}
