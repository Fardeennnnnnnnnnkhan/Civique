import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { AuthTokenPurpose, IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { userScope } from '../utils/scope';
import type { ScopedUser } from '../utils/scope';
import { revokeAllSessions } from '../utils/sessions';
import { recordAdminEvent } from './adminHistory';
import { revokeOpenAuthActionTokens } from './authTokens';
import { CLOCK_RUNS } from './deadlines';
import { deviceLabel } from './deviceLabel';
import { giveJob } from './fieldJob';
import { PERMISSIONS, can } from './rbac';
import { assignLeastLoadedWardOfficer } from './triageAssignment';

/** People who work on problems. Citizens are never listed or managed here. */
export const STAFF_ROLES: UserRole[] = [UserRole.FIELD_WORKER, UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN];
export const RANK: Record<UserRole, number> = { CITIZEN: 0, FIELD_WORKER: 1, WARD_OFFICER: 2, DEPARTMENT_HEAD: 3, ZONAL_OFFICER: 4, COMMISSIONER: 5, CITY_ADMIN: 6, SUPER_ADMIN: 7 };
const fail = (code: string, message: string, extra: object = {}) => Object.assign(new Error(message), { code, extra });
export const peopleStatus = (code?: string) => ({ NOT_FOUND: 404, FORBIDDEN: 403, SELF_STATUS_CHANGE: 409, INVALID_STATE: 409, TAKEOVER_REQUIRED: 409, VALIDATION_ERROR: 400, SCOPE_DENIED: 403 } as Record<string, number>)[code ?? ''] ?? 500;
export type Actor = ScopedUser;

export const ACCESS = ['active', 'invited', 'expired', 'off'] as const;
export type Access = (typeof ACCESS)[number];
const openInvitation = (now: Date): Prisma.AuthActionTokenWhereInput => ({ purpose: AuthTokenPurpose.INVITATION, usedAt: null, revokedAt: null, expiresAt: { gt: now } });
/** Someone who never opened the account has no password and no Google sign-in. */
const neverOpened = { passwordHash: null, googleSubject: null, active: false } satisfies Prisma.UserWhereInput;
/** "invited" waits for the first sign-in; "expired" needs a new temporary password. */
const accessFilter = (access: Access, now: Date): Prisma.UserWhereInput => ({
  active: { active: true, mustChangePassword: false },
  invited: { OR: [{ active: true, mustChangePassword: true, temporaryPasswordExpiresAt: { gt: now } }, { ...neverOpened, authActionTokens: { some: openInvitation(now) } }] },
  expired: { OR: [{ active: true, mustChangePassword: true, temporaryPasswordExpiresAt: { lte: now } }, { ...neverOpened, authActionTokens: { none: openInvitation(now) } }] },
  off: { active: false, OR: [{ passwordHash: { not: null } }, { googleSubject: { not: null } }] },
})[access];
const inArea = (actor: Actor): Prisma.UserWhereInput => ({ AND: [userScope(actor), { role: { in: actor.role === UserRole.SUPER_ADMIN ? [...STAFF_ROLES, UserRole.SUPER_ADMIN] : STAFF_ROLES }, deletedAt: null }] });

const fields = {
  id: true, email: true, displayName: true, phoneNumber: true, role: true, active: true, passwordHash: true, googleSubject: true, mustChangePassword: true, temporaryPasswordExpiresAt: true, cityId: true, zoneId: true, wardId: true, departmentId: true, createdAt: true, mfaEnabled: true,
  city: { select: { name: true } }, zone: { select: { name: true } }, ward: { select: { name: true } }, authActionTokens: { where: { purpose: AuthTokenPurpose.INVITATION }, orderBy: { createdAt: 'desc' }, take: 1, select: { expiresAt: true, usedAt: true, revokedAt: true } },
  sessions: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, lastUsedAt: true } },
} satisfies Prisma.UserSelect;
type Row = Prisma.UserGetPayload<{ select: typeof fields }>;
function toPerson({ passwordHash, googleSubject, mustChangePassword, temporaryPasswordExpiresAt, authActionTokens: [invitation], sessions: [session], city, zone, ward, ...person }: Row, departments: Map<string, string>, now: Date) {
  const opened = Boolean(passwordHash || googleSubject);
  const open = invitation && !invitation.usedAt && !invitation.revokedAt && invitation.expiresAt > now;
  const waiting = temporaryPasswordExpiresAt && temporaryPasswordExpiresAt > now ? 'invited' : 'expired';
  const access: Access = person.active ? (mustChangePassword ? waiting : 'active') : opened ? 'off' : open ? 'invited' : 'expired';
  return { ...person, access, name: person.displayName, department: person.departmentId ? departments.get(person.departmentId) ?? null : null, city: city?.name ?? null, zone: zone?.name ?? null, ward: ward?.name ?? null, lastSeenAt: session ? session.lastUsedAt ?? session.createdAt : null, invitationEndsAt: access === 'invited' ? (mustChangePassword ? temporaryPasswordExpiresAt : invitation.expiresAt) : null };
}
const OPEN_JOB = { status: { in: ['ASSIGNED', 'IN_PROGRESS'] as string[] } };
const departmentNames = async () => new Map((await prisma.department.findMany({ select: { id: true, name: true } })).map((item) => [item.id, item.name]));

export async function listPeople(actor: Actor, { search, role, access, page, limit }: { search: string; role: UserRole | null; access: Access | null; page: number; limit: number }) {
  const now = new Date();
  const text = search && { contains: search, mode: 'insensitive' as const };
  const departments = await departmentNames();
  const where: Prisma.UserWhereInput = { AND: [inArea(actor), role ? { role } : {}, access ? accessFilter(access, now) : {}, text ? { OR: [{ email: text }, { displayName: text }, { phoneNumber: text }, { ward: { name: text } }, { zone: { name: text } }, { departmentId: { in: [...departments].filter(([, name]) => name.toLowerCase().includes(search.toLowerCase())).map(([id]) => id) } }] } : {}] };
  const [rows, total] = await Promise.all([prisma.user.findMany({ where, select: fields, orderBy: [{ active: 'desc' }, { displayName: { sort: 'asc', nulls: 'last' } }, { email: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }), prisma.user.count({ where })]);
  const ids = rows.map((row) => row.id);
  const [jobs, owned, ...counts] = await Promise.all([
    prisma.workOrder.groupBy({ by: ['workerId'], where: { workerId: { in: ids }, ...OPEN_JOB }, _count: true }), prisma.incident.groupBy({ by: ['triageOwnerId'], where: { triageOwnerId: { in: ids }, status: { in: CLOCK_RUNS } }, _count: true }),
    ...[{}, { role: UserRole.FIELD_WORKER }, { role: UserRole.WARD_OFFICER }].map((extra) => prisma.user.count({ where: { AND: [inArea(actor), { active: true }, extra] } })),
  ]);
  const open = new Map([...jobs.map((item) => [item.workerId, item._count] as const), ...owned.map((item) => [item.triageOwnerId!, item._count] as const)]);
  return { people: rows.map((row) => { const { mfaEnabled: _mfa, createdAt: _created, ...person } = toPerson(row, departments, now); return { ...person, openWork: open.get(row.id) ?? 0 }; }), counts: { active: counts[0], workers: counts[1], officers: counts[2] }, pagination: { page, limit, total }, mayInvite: await can(actor.role, PERMISSIONS.PEOPLE_INVITE) };
}

/** Whether `actor` may change this account: a higher rank, the right to do so, and never their own. */
const mayManage = async (actor: Actor, target: { id: string; role: UserRole }) => target.id !== actor.id && RANK[target.role] < RANK[actor.role] && await can(actor.role, PERMISSIONS.PEOPLE_STATUS);

export async function onePerson(actor: Actor, id: string) {
  const now = new Date();
  const row = await prisma.user.findFirst({ where: { AND: [{ id }, inArea(actor)] }, select: fields });
  if (!row) return null;
  const person = toPerson(row, await departmentNames(), now);
  const manage = await mayManage(actor, person);
  const work = { select: { id: true, publicTrackingId: true, category: true, status: true, slaDeadline: true, deadlinePausedAt: true, resolvedAt: true, ward: { select: { name: true } }, reports: { orderBy: { createdAt: 'asc' as const }, take: 1, select: { title: true } } } };
  const [events, sessions, jobs, openJobs, repairs, repairCount, owned, ownedCount, fixed, late, assignments, department, routes] = await Promise.all([
    prisma.adminEvent.findMany({ where: { targetId: id }, orderBy: { sequence: 'desc' }, take: 50, select: { id: true, action: true, actorId: true, actorRole: true, reason: true, details: true, createdAt: true } }),
    prisma.userSession.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: now } } }),
    prisma.workOrder.findMany({ where: { workerId: id }, orderBy: [{ assignedAt: 'desc' }], take: 25, select: { id: true, status: true, assignedAt: true, startedAt: true, completedAt: true, dueAt: true, incident: work } }),
    prisma.workOrder.count({ where: { workerId: id, ...OPEN_JOB } }),
    prisma.resolutionSubmission.findMany({ where: { workerId: id }, orderBy: { submittedAt: 'desc' }, take: 25, select: { id: true, submittedAt: true, notes: true, verificationStatus: true, incident: work } }),
    prisma.resolutionSubmission.count({ where: { workerId: id } }),
    prisma.incident.findMany({ where: { triageOwnerId: id, status: { in: CLOCK_RUNS } }, orderBy: { slaDeadline: 'asc' }, take: 25, ...work }),
    prisma.incident.count({ where: { triageOwnerId: id, status: { in: CLOCK_RUNS } } }),
    prisma.incident.count({ where: { workerRef: id, status: IncidentStatus.RESOLVED } }),
    // A repair that was sent waits for an official, so the field worker is not late with it.
    prisma.incident.count({ where: { OR: [{ triageOwnerId: id }, { assignedTo: id, status: { in: [IncidentStatus.ASSIGNED, IncidentStatus.IN_PROGRESS] } }], status: { in: CLOCK_RUNS }, slaDeadline: { lt: now }, deadlinePausedAt: null } }),
    prisma.assignmentHistory.findMany({ where: { workerId: id }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, action: true, reason: true, createdAt: true, incident: work } }),
    row.departmentId ? prisma.department.findUnique({ where: { id: row.departmentId }, select: { id: true, name: true, defaultSlaHours: true } }) : null,
    row.departmentId ? prisma.routingRule.findMany({ where: { departmentId: row.departmentId, wardId: null, active: true, category: { active: true } }, select: { category: { select: { key: true } } } }) : [],
  ]);
  // Sign-ins and two-step events are for those who manage accounts.
  const security = manage || actor.id === id ? await prisma.securityEvent.findMany({ where: { userId: id, OR: [{ type: { in: ['INVITATION_ACCEPTED', 'MFA_ENROLLMENT_COMPLETED', 'PASSWORD_RESET', 'RECOVERY_CODE_USED', 'RECOVERY_CODES_REPLACED', 'GOOGLE_LINKED'] } }, { type: 'LOGIN_FAILURE' }] }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, type: true, createdAt: true, ipAddress: true, userAgent: true } }) : [];
  const toWork = ({ reports: [report], ward, ...incident }: Prisma.IncidentGetPayload<typeof work>) => ({ ...incident, title: report?.title ?? null, ward: ward?.name ?? null });
  return {
    person: { ...person, twoStep: person.mfaEnabled, sessions }, mayManage: manage,
    counts: { openJobs, repairs: repairCount, fixed, owned: ownedCount, late },
    department: department && { ...department, types: [...new Set(routes.map((route) => route.category.key))] },
    assignments: assignments.map(({ incident, ...item }) => ({ ...item, incident: toWork(incident) })),
    jobs: jobs.map(({ incident, ...job }) => ({ ...job, incident: toWork(incident) })), repairs: repairs.map(({ incident, ...repair }) => ({ ...repair, incident: toWork(incident) })), owned: owned.map(toWork),
    history: [...events.map(({ details, ...event }) => ({ ...event, kind: 'admin' as const, details })), ...security.map((event) => ({ id: event.id, kind: 'security' as const, action: event.type as string, actorId: id, actorRole: person.role, reason: null, details: { device: deviceLabel(event.userAgent), ip: event.ipAddress }, createdAt: event.createdAt }))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 50),
  };
}

type Place = { role: UserRole; cityId: string; zoneId?: string | null; wardId?: string | null; departmentId?: string | null };
/** The place that belongs to a role, checked against the city. Everything the role does not use is cleared. */
export async function placeFor(actor: Actor, input: Place) {
  if (!STAFF_ROLES.includes(input.role)) throw fail('VALIDATION_ERROR', 'Choose a role.');
  if (actor.role !== UserRole.SUPER_ADMIN && actor.cityId !== input.cityId) throw fail('SCOPE_DENIED', 'This is outside your city.');
  if (RANK[input.role] >= RANK[actor.role]) throw fail('SCOPE_DENIED', 'You cannot give a role at or above your own.');
  const needs = { ward: input.role === UserRole.WARD_OFFICER, zone: input.role === UserRole.ZONAL_OFFICER, department: input.role === UserRole.FIELD_WORKER || input.role === UserRole.DEPARTMENT_HEAD };
  if (needs.ward && !input.wardId) throw fail('VALIDATION_ERROR', 'Choose a ward.');
  if (needs.zone && !input.zoneId) throw fail('VALIDATION_ERROR', 'Choose a zone.');
  if (needs.department && !input.departmentId) throw fail('VALIDATION_ERROR', 'Choose a department.');
  const takesWard = needs.ward || input.role === UserRole.FIELD_WORKER;
  const [city, ward, zone, department] = await Promise.all([
    prisma.city.findFirst({ where: { id: input.cityId }, select: { id: true } }),
    takesWard && input.wardId ? prisma.ward.findFirst({ where: { id: input.wardId, active: true, zone: { cityId: input.cityId } }, select: { id: true, zoneId: true } }) : null,
    needs.zone ? prisma.zone.findFirst({ where: { id: input.zoneId!, cityId: input.cityId }, select: { id: true } }) : null,
    needs.department ? prisma.department.findFirst({ where: { id: input.departmentId!, cityId: input.cityId }, select: { id: true } }) : null,
  ]);
  if (!city || (needs.ward && !ward) || (takesWard && input.wardId && !ward) || (needs.zone && !zone) || (needs.department && !department)) throw fail('VALIDATION_ERROR', 'This place is not in the city any more. Reload the page.');
  return { role: input.role, cityId: city.id, zoneId: zone?.id ?? ward?.zoneId ?? null, wardId: ward?.id ?? null, departmentId: department?.id ?? null };
}

async function target(tx: Prisma.TransactionClient, actor: Actor, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
  const person = await tx.user.findFirst({ where: { AND: [{ id }, inArea(actor)] } });
  if (!person) throw fail('NOT_FOUND', 'This person is not in your area.');
  if (id === actor.id) throw fail('SELF_STATUS_CHANGE', 'You cannot change your own account here.');
  if (!await mayManage(actor, person)) throw fail('FORBIDDEN', 'You cannot change someone at or above your own role.');
  return person;
}

/** Open work never stays with someone who cannot do it any more. */
async function handOver(tx: Prisma.TransactionClient, actor: Actor, person: { id: string; role: UserRole; cityId: string | null }, nextUserId: string | null, reason: string) {
  let jobs = 0, problems = 0;
  if (person.role === UserRole.FIELD_WORKER) {
    const orders = await tx.workOrder.findMany({ where: { workerId: person.id, ...OPEN_JOB }, include: { incident: true } });
    const open = orders.filter(({ incident }) => incident.assignedTo === person.id && (incident.status === IncidentStatus.ASSIGNED || incident.status === IncidentStatus.IN_PROGRESS));
    if (open.length) {
      const next = nextUserId ? await tx.user.findFirst({ where: { id: nextUserId, role: UserRole.FIELD_WORKER, active: true, NOT: { id: person.id }, ...(person.cityId ? { cityId: person.cityId } : {}) }, select: { id: true } }) : null;
      if (!next) throw fail('TAKEOVER_REQUIRED', 'Choose who takes over the open jobs.', { openJobs: open.length });
      for (const { incident, dueAt, id } of open) await giveJob(tx, { incident, worker: next, actor, dueAt: dueAt && dueAt > new Date() ? dueAt : null, reason, key: `handover:${id}:${Date.now()}` });
      jobs = open.length;
    }
  }
  if (person.role === UserRole.WARD_OFFICER) {
    const owned = await tx.incident.findMany({ where: { triageOwnerId: person.id, status: { notIn: ['RESOLVED', 'REJECTED', 'DUPLICATE'] } }, select: { id: true, wardId: true } });
    const received = new Map<string, number>();
    for (const incident of owned) {
      const { officerId } = incident.wardId ? await assignLeastLoadedWardOfficer(tx, { incidentId: incident.id, wardId: incident.wardId, assignedById: actor.id }) : { officerId: null };
      if (!incident.wardId) await tx.incident.update({ where: { id: incident.id }, data: { triageOwnerId: null } });
      if (officerId) received.set(officerId, (received.get(officerId) ?? 0) + 1);
    }
    for (const [userId, count] of received) await tx.notification.create({ data: { userId, type: 'WORK_HANDED_OVER', title: 'Problems were handed over to you', message: `${count} open`, data: { count } } });
    problems = owned.length;
  }
  return { jobs, problems };
}

export async function setAccess(actor: Actor, id: string, active: boolean, reason: string, nextUserId: string | null) {
  return prisma.$transaction(async (tx) => {
    const person = await target(tx, actor, id);
    if (person.active === active) throw fail('INVALID_STATE', active ? 'This person can already sign in.' : 'Access is already off.');
    if (active && !person.passwordHash && !person.googleSubject) throw fail('INVALID_STATE', 'This person has no password yet. Make a temporary one.');
    await tx.user.update({ where: { id }, data: { active } });
    let moved = { jobs: 0, problems: 0 };
    if (!active) {
      moved = await handOver(tx, actor, person, nextUserId, reason);
      await revokeAllSessions(id, tx);
      await revokeOpenAuthActionTokens(tx, id);
    }
    await tx.securityEvent.create({ data: { type: active ? 'ACCESS_RESTORED' : 'ACCOUNT_SUSPENDED', userId: id, success: true, metadata: { actorId: actor.id } } });
    await recordAdminEvent(tx, { cityId: person.cityId, area: 'people', action: active ? 'ACCESS_ON' : 'ACCESS_OFF', actorId: actor.id, actorRole: actor.role, targetId: id, reason, details: { ...moved, ...(nextUserId && moved.jobs ? { nextUserId } : {}) } });
    return { id, active, ...moved };
  }, { maxWait: 15_000, timeout: 60_000 });
}

export async function changeRole(actor: Actor, id: string, place: Omit<Place, 'cityId'>, reason: string, nextUserId: string | null) {
  const before = await prisma.user.findFirst({ where: { AND: [{ id }, inArea(actor)] }, select: { cityId: true } });
  if (!before) throw fail('NOT_FOUND', 'This person is not in your area.');
  if (!before.cityId) throw fail('INVALID_STATE', 'This account belongs to no city.');
  const next = await placeFor(actor, { ...place, cityId: before.cityId });
  return prisma.$transaction(async (tx) => {
    const person = await target(tx, actor, id);
    const old = { role: person.role, zoneId: person.zoneId, wardId: person.wardId, departmentId: person.departmentId };
    if (old.role === next.role && old.zoneId === next.zoneId && old.wardId === next.wardId && old.departmentId === next.departmentId) throw fail('INVALID_STATE', 'Nothing would change.');
    await tx.user.update({ where: { id }, data: next });
    // A field worker who only changes ward keeps the jobs. Everyone else leaves the old work behind.
    const moved = person.role === UserRole.FIELD_WORKER && next.role === UserRole.FIELD_WORKER && old.departmentId === next.departmentId ? { jobs: 0, problems: 0 } : await handOver(tx, actor, person, nextUserId, reason);
    await revokeAllSessions(id, tx);
    await tx.securityEvent.create({ data: { type: 'ROLE_CHANGED', userId: id, success: true, metadata: { actorId: actor.id } } });
    await recordAdminEvent(tx, { cityId: person.cityId, area: 'people', action: 'ROLE_CHANGED', actorId: actor.id, actorRole: actor.role, targetId: id, reason, details: { before: old, after: { role: next.role, zoneId: next.zoneId, wardId: next.wardId, departmentId: next.departmentId }, ...moved } });
    return { id, ...next, ...moved };
  }, { maxWait: 15_000, timeout: 60_000 });
}

export async function signOutEverywhere(actor: Actor, id: string) {
  return prisma.$transaction(async (tx) => {
    const person = await target(tx, actor, id);
    const devices = await tx.userSession.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } } });
    await revokeAllSessions(id, tx);
    await tx.securityEvent.create({ data: { type: 'SIGNED_OUT_EVERYWHERE', userId: id, success: true, metadata: { actorId: actor.id } } });
    await recordAdminEvent(tx, { cityId: person.cityId, area: 'people', action: 'SIGNED_OUT', actorId: actor.id, actorRole: actor.role, targetId: id, details: { devices } });
    return { id, devices };
  });
}
/** For someone who lost the phone. They set it up again at the next sign-in, because staff cannot work without it. */
export async function resetTwoStep(actor: Actor, id: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const person = await target(tx, actor, id);
    if (!person.mfaEnabled) throw fail('INVALID_STATE', 'Two-step sign-in is not set up for this person.');
    await tx.user.update({ where: { id }, data: { mfaEnabled: false, mfaSecretEncrypted: null, mfaEnrolledAt: null } });
    await tx.recoveryCode.deleteMany({ where: { userId: id } });
    await revokeAllSessions(id, tx);
    await tx.securityEvent.create({ data: { type: 'TWO_STEP_RESET', userId: id, success: true, metadata: { actorId: actor.id } } });
    await recordAdminEvent(tx, { cityId: person.cityId, area: 'people', action: 'TWO_STEP_RESET', actorId: actor.id, actorRole: actor.role, targetId: id, reason });
    return { id };
  });
}

/** Letters and digits that cannot be mistaken for each other when read out or copied by hand. */
const SMALL = 'abcdefghjkmnpqrstuvwxyz', CAPITAL = 'ABCDEFGHJKMNPQRSTUVWXYZ', DIGIT = '23456789';
export const TEMPORARY_PASSWORD_LIFETIME_MS = 72 * 60 * 60 * 1000;
export function temporaryPassword(): string {
  const pick = (from: string) => from[crypto.randomInt(from.length)];
  const characters = [pick(SMALL), pick(CAPITAL), pick(DIGIT), ...Array.from({ length: 7 }, () => pick(SMALL + CAPITAL + DIGIT))];
  for (let index = characters.length - 1; index > 0; index -= 1) { const other = crypto.randomInt(index + 1); [characters[index], characters[other]] = [characters[other], characters[index]]; }
  return characters.join('');
}
const newCredentials = async () => {
  const password = temporaryPassword();
  return { password, data: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true, temporaryPasswordExpiresAt: new Date(Date.now() + TEMPORARY_PASSWORD_LIFETIME_MS), active: true } };
};

/** Makes the account. The temporary password is in this answer and nowhere else. */
export async function createPerson(actor: Actor, input: Place & { email: string; name: string | null }) {
  const place = await placeFor(actor, input);
  const { password, data: credentials } = await newCredentials();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: input.email }, select: { id: true, passwordHash: true, active: true, googleSubject: true, deletedAt: true, role: true } });
    if (existing && (existing.passwordHash || existing.active || existing.googleSubject || existing.deletedAt || existing.role === UserRole.CITIZEN)) throw fail('USER_EXISTS', 'This person already has an account.');
    const data = { ...place, ...credentials, email: input.email, displayName: input.name, emailVerifiedAt: new Date() };
    const user = existing ? await tx.user.update({ where: { id: existing.id }, data }) : await tx.user.create({ data });
    await revokeOpenAuthActionTokens(tx, user.id);
    await recordAdminEvent(tx, { cityId: user.cityId, area: 'people', action: 'ACCOUNT_CREATED', actorId: actor.id, actorRole: actor.role, targetId: user.id, details: { role: user.role } });
    return { userId: user.id, email: input.email, role: user.role, temporaryPassword: password, expiresAt: credentials.temporaryPasswordExpiresAt };
  });
}

/** For someone who forgot the password or never used the first one. They are signed out everywhere. */
export async function newTemporaryPassword(actor: Actor, id: string) {
  const { password, data } = await newCredentials();
  return prisma.$transaction(async (tx) => {
    const person = await target(tx, actor, id);
    if (!person.active && (person.passwordHash || person.googleSubject)) throw fail('INVALID_STATE', 'Turn access on first.');
    await tx.user.update({ where: { id }, data: { ...data, emailVerifiedAt: person.emailVerifiedAt ?? new Date() } });
    await revokeAllSessions(id, tx);
    await revokeOpenAuthActionTokens(tx, id);
    await tx.securityEvent.create({ data: { type: 'PASSWORD_RESET', userId: id, success: true, metadata: { actorId: actor.id, reason: 'TEMPORARY_PASSWORD_ISSUED' } } });
    await recordAdminEvent(tx, { cityId: person.cityId, area: 'people', action: 'PASSWORD_ISSUED', actorId: actor.id, actorRole: actor.role, targetId: id });
    return { userId: id, email: person.email!, temporaryPassword: password, expiresAt: data.temporaryPasswordExpiresAt };
  });
}
