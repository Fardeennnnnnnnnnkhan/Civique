import crypto from 'crypto';
import { Prisma, UserRole } from '@prisma/client';
import { cityAlertsOf } from '@civique/notices';
import { prisma } from '../db';
import { mailIsReady } from './accountEmails';
import { recordAdminEvent } from './adminHistory';
import { rulesFor } from './deadlines';
import type { Actor } from './people';
import { markErrorsSeen, recentErrors } from './errors';
import { countDue } from './retention';
import { normalizeCategory, previewRouting } from './routing';
import { FEATURES, featuresOf, workingCity } from './site';
import type { Features } from './site';
import { CIVIQUE_TAXONOMY } from './taxonomy';
import { UNDO_DAYS } from './wardMap';

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
type Db = Prisma.TransactionClient | typeof prisma;
export const KEYS = Object.keys(CIVIQUE_TAXONOMY);
/** Always offered, so nobody is left without a choice. */
export const LOCKED_TYPE = 'OTHER';
/** Short mark of what someone saw. Saving with an old mark means that someone else saved in between. */
const markOf = (value: unknown) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const seal = <T extends object>(value: T) => ({ ...value, mark: markOf(value) });

async function areas(db: Db, cityId: string) {
  const ofCity = { OR: [{ cityId }, { cityId: null, wards: { some: { zone: { cityId } } } }] }, columns = { id: true, source: true, importedAt: true, createdAt: true, undoneAt: true } as const;
  const [wards, officers, zonal, maps, inUse] = await Promise.all([
    db.ward.findMany({ where: { active: true, zone: { cityId } }, select: { id: true, name: true, sourceCode: true, zoneId: true, zone: { select: { name: true } } } }),
    db.user.findMany({ where: { role: UserRole.WARD_OFFICER, cityId, wardId: { not: null }, deletedAt: null }, select: { wardId: true, email: true, displayName: true, active: true, passwordHash: true } }),
    db.user.findMany({ where: { role: UserRole.ZONAL_OFFICER, cityId, active: true }, select: { zoneId: true, email: true, displayName: true } }),
    db.geographyDataset.findMany({ where: ofCity, orderBy: { createdAt: 'desc' }, take: 10, select: columns }),
    // Asked for by itself: many newer maps may have been taken back.
    db.geographyDataset.findFirst({ where: { ...ofCity, undoneAt: null }, orderBy: { createdAt: 'desc' }, select: columns }),
  ]);
  const nameOf = (user: { displayName: string | null; email: string | null }) => user.displayName ?? user.email?.split('@')[0] ?? '';
  // The first map replaced nothing, so there is nothing to go back to.
  const replacedOne = inUse && await db.geographyDataset.count({ where: { id: inUse.id, before: { not: Prisma.AnyNull } } });
  return {
    wards: wards.map((ward) => ({
      id: ward.id, number: ward.sourceCode, name: ward.name, zoneId: ward.zoneId, zone: ward.zone.name, officers: officers.filter((user) => user.wardId === ward.id && user.active).map(nameOf),
      // Someone who was invited but has not come yet. Until then the ward has nobody of its own.
      invited: officers.filter((user) => user.wardId === ward.id && !user.active && !user.passwordHash).map(nameOf), zonal: zonal.filter((user) => user.zoneId === ward.zoneId).map(nameOf),
    })).sort((a, b) => Number(a.number) - Number(b.number) || a.name.localeCompare(b.name)),
    maps: maps.map((map) => ({ id: map.id, file: map.source.split('/').at(-1)!, at: map.importedAt ?? map.createdAt, undoneAt: map.undoneAt })),
    map: inUse ? { file: inUse.source.split('/').at(-1)!, at: inUse.importedAt ?? inUse.createdAt, mayUndo: Boolean(replacedOne) && inUse.createdAt > new Date(Date.now() - UNDO_DAYS * 86_400_000), undoDays: UNDO_DAYS } : null,
  };
}
async function departments(db: Db, cityId: string) {
  const [rows, people] = await Promise.all([db.department.findMany({ where: { cityId }, orderBy: { name: 'asc' }, select: { id: true, name: true, defaultSlaHours: true } }), db.user.findMany({ where: { cityId, active: true, departmentId: { not: null }, role: { in: [UserRole.DEPARTMENT_HEAD, UserRole.FIELD_WORKER] } }, select: { departmentId: true, role: true, email: true, displayName: true } })]);
  return rows.map((row) => { const mine = people.filter((person) => person.departmentId === row.id); return { id: row.id, name: row.name, hours: row.defaultSlaHours, heads: mine.filter((person) => person.role === UserRole.DEPARTMENT_HEAD).map((person) => person.displayName ?? person.email?.split('@')[0] ?? ''), crew: mine.filter((person) => person.role === UserRole.FIELD_WORKER).length }; });
}
async function types(db: Db) {
  const rows = new Map((await db.category.findMany({ where: { key: { in: KEYS } } })).map((row) => [row.key, row]));
  return { types: KEYS.map((key) => ({ key, active: key === LOCKED_TYPE || (rows.get(key)?.active ?? true), aiSuggests: key !== LOCKED_TYPE && (rows.get(key)?.aiSuggests ?? true) })) };
}
async function routing(db: Db, cityId: string) {
  const usual: Record<string, string | null> = {};
  for (const key of KEYS) usual[key] = (await previewRouting(db as typeof prisma, { category: key, cityId, wardId: null })).department?.id ?? null;
  const exceptions = await db.routingRule.findMany({ where: { active: true, wardId: { not: null }, cityId, ward: { active: true } }, orderBy: [{ createdAt: 'asc' }], select: { id: true, category: { select: { key: true } }, ward: { select: { id: true, name: true } }, departmentId: true } });
  return { usual, exceptions: exceptions.map((rule) => ({ id: rule.id, type: rule.category.key, wardId: rule.ward!.id, ward: rule.ward!.name, departmentId: rule.departmentId })) };
}
async function deadlineRules(db: Db, cityId: string) {
  const { warningHours, zoneLateHours, cityLateHours, stopOnDaysOff, holidays } = await rulesFor(db as typeof prisma, cityId);
  return { hours: Object.fromEntries((await db.department.findMany({ where: { cityId }, orderBy: { id: 'asc' }, select: { id: true, defaultSlaHours: true } })).map((row) => [row.id, row.defaultSlaHours])), warningHours, zoneLateHours, cityLateHours, stopOnDaysOff, holidays };
}
async function contact(db: Db, cityId: string) { const saved = await db.citySettings.findUnique({ where: { cityId } }); return { supportEmail: saved?.supportEmail ?? null, keepMonths: saved?.keepMonths ?? null }; }
const features = async (db: Db, cityId: string) => featuresOf((await db.citySettings.findUnique({ where: { cityId } }))?.features);
const alerts = async (db: Db, cityId: string) => cityAlertsOf((await db.citySettings.findUnique({ where: { cityId } }))?.alerts);

/** The city whose settings this person changes, also before it opens. A super admin works on the city they chose, or else on the first one. */
export async function settingsCity(actor: Actor, asked?: string) {
  const chosen = actor.role === UserRole.SUPER_ADMIN ? asked ?? await workingCity(actor.id) : actor.cityId ?? '00000000-0000-0000-0000-000000000000';
  const city = await prisma.city.findFirst({ where: chosen ? { id: chosen } : { active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
  if (!city) throw fail('NOT_FOUND', 'This city was not found.');
  return city;
}
export async function allSettings(city: { id: string; name: string }) {
  const [area, department, type, route, rules, alert, reach, parts] = await Promise.all([areas(prisma, city.id), departments(prisma, city.id), types(prisma), routing(prisma, city.id), deadlineRules(prisma, city.id), alerts(prisma, city.id), contact(prisma, city.id), features(prisma, city.id)]);
  return { city, emailReady: mailIsReady(), areas: area, departments: department, types: seal(type), routing: { ...route, mark: markOf(route.usual) }, rules: seal(rules), alerts: seal(alert), contact: seal(reach), features: seal(parts) };
}

/** Runs one change with its entry in the history. Two people who save the same part at once do not overwrite each other. */
async function change<T>(actor: Actor, cityId: string, action: string, mark: string | null, now: (tx: Prisma.TransactionClient) => Promise<object>, work: (tx: Prisma.TransactionClient, before: object) => Promise<{ details: Prisma.InputJsonObject; result: T }>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`settings:${cityId}`}))`;
    const before = await now(tx);
    if (mark !== null && mark !== markOf(before)) throw fail('CHANGED', 'Someone else saved these settings in the meantime. Reload the page and try again.');
    const { details, result } = await work(tx, before);
    await recordAdminEvent(tx, { cityId, area: 'settings', action, actorId: actor.id, actorRole: actor.role, details });
    return result;
  }, { maxWait: 15_000, timeout: 30_000 });
}
/** Only what is different, so the history stays readable. */
const differences = (before: Record<string, unknown>, after: Record<string, unknown>) => Object.fromEntries(Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((key) => [key, { from: before[key] ?? null, to: after[key] ?? null }])) as Prisma.InputJsonObject;

export const saveTypes = (actor: Actor, cityId: string, mark: string, wanted: Record<string, { active: boolean; aiSuggests: boolean }>) => change(actor, cityId, 'TYPES_SAVED', mark, types, async (tx, before) => {
  // The types are the same in all cities, so one city does not change them for the others.
  if (actor.role !== UserRole.SUPER_ADMIN && await tx.city.count({ where: { OR: [{ active: true }, { id: cityId }] } }) > 1) throw fail('FORBIDDEN', 'All cities share these types. Only the super admin may change them.');
  const old = Object.fromEntries((before as { types: Array<{ key: string; active: boolean; aiSuggests: boolean }> }).types.map(({ key, ...rest }) => [key, rest]));
  const next = Object.fromEntries(Object.entries(wanted).filter(([key]) => KEYS.includes(key) && key !== LOCKED_TYPE));
  for (const [key, value] of Object.entries(next)) await tx.category.upsert({ where: { key }, update: value, create: { key, name: CIVIQUE_TAXONOMY[key], ...value } });
  return { details: differences(old, next), result: null };
});

async function ownDepartment(tx: Prisma.TransactionClient, cityId: string, id: string) {
  if (!await tx.department.count({ where: { id, cityId } })) throw fail('VALIDATION_ERROR', 'This department is not in the city.');
}
async function setRule(tx: Prisma.TransactionClient, cityId: string, key: string, wardId: string | null, departmentId: string | null) {
  const category = await tx.category.upsert({ where: { key }, update: {}, create: { key, name: CIVIQUE_TAXONOMY[key] ?? key } });
  await tx.routingRule.updateMany({ where: { categoryId: category.id, cityId, wardId, active: true }, data: { active: false, effectiveUntil: new Date() } });
  if (departmentId) await tx.routingRule.create({ data: { categoryId: category.id, cityId, wardId, departmentId } });
}
export const saveRouting = (actor: Actor, cityId: string, mark: string, usual: Record<string, string>) => change(actor, cityId, 'ROUTING_SAVED', mark, async (tx) => (await routing(tx, cityId)).usual, async (tx, before) => {
  const next = Object.fromEntries(Object.entries(usual).filter(([key, id]) => KEYS.includes(key) && (before as Record<string, string | null>)[key] !== id));
  for (const [key, id] of Object.entries(next)) { await ownDepartment(tx, cityId, id); await setRule(tx, cityId, key, null, id); }
  return { details: differences(before as Record<string, unknown>, next), result: null };
});
export const addException = (actor: Actor, cityId: string, type: string, wardId: string, departmentId: string) => change(actor, cityId, 'ROUTING_EXCEPTION_ADDED', null, async () => ({}), async (tx) => {
  const key = normalizeCategory(type), ward = await tx.ward.findFirst({ where: { id: wardId, active: true, zone: { cityId } }, select: { name: true } });
  if (!KEYS.includes(key) || !ward) throw fail('VALIDATION_ERROR', 'Choose a type and a ward.');
  await ownDepartment(tx, cityId, departmentId);
  await setRule(tx, cityId, key, wardId, departmentId);
  return { details: { type: key, ward: ward.name, departmentId }, result: null };
});
export const removeException = (actor: Actor, cityId: string, id: string) => change(actor, cityId, 'ROUTING_EXCEPTION_REMOVED', null, async () => ({}), async (tx) => {
  const rule = await tx.routingRule.findFirst({ where: { id, cityId, active: true, wardId: { not: null } }, include: { category: true, ward: true } });
  if (!rule) throw fail('NOT_FOUND', 'This exception is already gone.');
  await tx.routingRule.update({ where: { id }, data: { active: false, effectiveUntil: new Date() } });
  return { details: { type: rule.category.key, ward: rule.ward!.name, departmentId: rule.departmentId }, result: null };
});

export type RulesInput = { hours: Record<string, number>; warningHours: number; zoneLateHours: number; cityLateHours: number; stopOnDaysOff: boolean; holidays: string[] };
/** Open problems keep the deadline they have. The new rules count from the next report. */
export const saveRules = (actor: Actor, cityId: string, mark: string, input: RulesInput) => change(actor, cityId, 'DEADLINE_RULES_SAVED', mark, (tx) => deadlineRules(tx, cityId), async (tx, before) => {
  if (input.cityLateHours <= input.zoneLateHours) throw fail('VALIDATION_ERROR', 'The commissioner must be told later than the zonal officer.');
  const holidays = [...new Set(input.holidays)].sort();
  for (const [id, hours] of Object.entries(input.hours)) { await ownDepartment(tx, cityId, id); await tx.department.update({ where: { id }, data: { defaultSlaHours: hours } }); }
  const last = await tx.slaPolicy.findFirst({ where: { cityId }, orderBy: { version: 'desc' }, select: { version: true } }), now = new Date();
  await tx.slaPolicy.updateMany({ where: { cityId, active: true }, data: { active: false, effectiveUntil: now } });
  await tx.slaPolicy.create({ data: { name: 'Civique deadline rules', cityId, version: (last?.version ?? 0) + 1, warningHours: input.warningHours, zoneLateHours: input.zoneLateHours, cityLateHours: input.cityLateHours, stopOnDaysOff: input.stopOnDaysOff, holidays, effectiveFrom: now } });
  return { details: differences(before as Record<string, unknown>, { ...input, hours: { ...(before as RulesInput).hours, ...input.hours }, holidays }), result: null };
});
export const saveAlerts = (actor: Actor, cityId: string, mark: string, input: unknown) => change(actor, cityId, 'ALERTS_SAVED', mark, (tx) => alerts(tx, cityId), async (tx, before) => {
  const next = cityAlertsOf(input) as unknown as Prisma.InputJsonObject;
  await tx.citySettings.upsert({ where: { cityId }, update: { alerts: next }, create: { cityId, alerts: next } });
  return { details: differences(before as Record<string, unknown>, next), result: null };
});
export const saveContact = (actor: Actor, cityId: string, mark: string, input: { supportEmail: string | null; keepMonths: number | null }) => change(actor, cityId, 'CONTACT_SAVED', mark, (tx) => contact(tx, cityId), async (tx, before) => {
  await tx.citySettings.upsert({ where: { cityId }, update: input, create: { cityId, ...input } });
  return { details: differences(before as Record<string, unknown>, input), result: null };
});
/** How many closed problems would lose their photos and words. Asked before the choice is saved. */
export const previewErasing = async (cityId: string, months: number) => ({ problems: await countDue(cityId, months) });
export const saveFeatures = (actor: Actor, cityId: string, mark: string, input: Partial<Features>) => change(actor, cityId, 'FEATURES_SAVED', mark, (tx) => features(tx, cityId), async (tx, before) => {
  const next = { ...before as Features, ...Object.fromEntries(FEATURES.flatMap((key) => (typeof input[key] === 'boolean' ? [[key, input[key]]] : []))) };
  await tx.citySettings.upsert({ where: { cityId }, update: { features: next }, create: { cityId, features: next } });
  return { details: differences(before as Record<string, unknown>, next), result: null };
});
export const saveDepartment = (actor: Actor, cityId: string, id: string | null, name: string) => change(actor, cityId, id ? 'DEPARTMENT_RENAMED' : 'DEPARTMENT_ADDED', null, async () => ({}), async (tx) => {
  if (await tx.department.count({ where: { cityId, name: { equals: name, mode: 'insensitive' }, ...(id ? { NOT: { id } } : {}) } })) throw fail('NAME_TAKEN', 'A department with this name exists already.');
  if (!id) { const made = await tx.department.create({ data: { name, cityId, handledCategories: [] } }); return { details: { name }, result: { id: made.id } }; }
  const old = await tx.department.findFirst({ where: { id, cityId }, select: { name: true } });
  if (!old) throw fail('NOT_FOUND', 'This department was not found.');
  await tx.department.update({ where: { id }, data: { name } });
  return { details: { from: old.name, to: name }, result: { id } };
});

type Part = { state: 'good' | 'trouble' | 'stopped' | 'off'; detail: string | null; ms?: number; at?: Date | null; count?: number };
const reach = async (url: string, headers: Record<string, string> = {}): Promise<Part> => { const start = Date.now(); try { const answer = await fetch(url, { headers, signal: AbortSignal.timeout(4000) }); return { state: answer.ok ? 'good' : 'trouble', detail: answer.ok ? null : `HTTP ${answer.status}`, ms: Date.now() - start }; } catch (error) { return { state: 'trouble', detail: (error as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable', ms: Date.now() - start }; } };
/** Looks at every part now. It reports what was seen and claims nothing it did not check, such as backups. */
export async function systemState() {
  const started = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  const database: Part = { state: 'good', detail: null, ms: Date.now() - started };
  const beats = await prisma.$queryRaw<Array<{ service: string; updated_at: Date }>>`SELECT service,updated_at FROM service_heartbeats WHERE service IN ('worker','clockwork')`;
  const alive = (service: string, seconds: number): Part => { const beat = beats.find((item) => item.service === service)?.updated_at ?? null; return { state: beat && Date.now() - beat.getTime() < seconds * 1000 ? 'good' : 'stopped', detail: null, at: beat }; };
  const storage = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY;
  const [ai, photos, waiting, failed, errors] = await Promise.all([
    process.env.ML_SERVICE_URL ? reach(`${process.env.ML_SERVICE_URL.replace(/\/$/, '')}/health`) : ({ state: 'off', detail: null } as Part),
    storage ? reach(`${process.env.SUPABASE_URL!.replace(/\/$/, '')}/storage/v1/bucket`, { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` }) : ({ state: 'off', detail: null } as Part),
    prisma.job.count({ where: { status: { in: ['QUEUED', 'RETRY_WAIT'] }, availableAt: { lte: new Date(Date.now() - 5 * 60_000) } } }), failedMessages(prisma), recentErrors(),
  ]);
  const worker = alive('worker', 60);
  return { at: new Date(), parts: { database, worker: { ...worker, state: worker.state === 'good' && waiting > 50 ? 'trouble' as const : worker.state, count: waiting }, clockwork: alive('clockwork', 300), ai, photos, email: { state: mailIsReady() ? 'good' : 'off', detail: null } as Part }, failedMessages: failed, errors };
}
const failedMessages = (db: Db) => db.job.count({ where: { type: 'ACCOUNT_EMAIL', status: 'DEAD_LETTER' } });
/** Emails that gave up get a new start. The message itself has a key, so nobody gets it twice. */
export const retryMessages = (actor: Actor, cityId: string) => change(actor, cityId, 'MESSAGES_RETRIED', null, async () => ({}), async (tx) => {
  const { count } = await tx.job.updateMany({ where: { type: 'ACCOUNT_EMAIL', status: 'DEAD_LETTER' }, data: { status: 'QUEUED', attempts: 0, availableAt: new Date(), lastError: null, completedAt: null } });
  return { details: { count }, result: { count } };
});
export const seeErrors = (actor: Actor, cityId: string, fingerprints: string[]) => change(actor, cityId, 'ERRORS_SEEN', null, async () => ({}), async (tx) => {
  void tx;
  const count = await markErrorsSeen(fingerprints);
  return { details: { count }, result: { count } };
});

const QUIET_MS = 5 * 60_000;
/** Tells the city admins once a day when messages or emails are stuck. The page of the system tells the rest. */
export async function tellTrouble(now = new Date()): Promise<number> {
  const [beat] = await prisma.$queryRaw<Array<{ updated_at: Date }>>`SELECT updated_at FROM service_heartbeats WHERE service='worker'`;
  const stopped = !beat || now.getTime() - beat.updated_at.getTime() > QUIET_MS, stuck = await failedMessages(prisma);
  // A database that never had a worker is a fresh one, not one in trouble.
  const trouble = [...(stopped && beat ? ['WORKER'] : []), ...(stuck ? ['EMAILS'] : [])];
  if (!trouble.length) return 0;
  const admins = await prisma.user.findMany({ where: { active: true, role: { in: [UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN] } }, select: { id: true } }), day = now.toISOString().slice(0, 10);
  const { count } = await prisma.notification.createMany({ skipDuplicates: true, data: trouble.flatMap((kind) => admins.map(({ id }) => ({ userId: id, type: `SYSTEM_${kind}`, title: kind === 'WORKER' ? 'Background work has stopped' : 'Emails could not be sent', message: 'Open Settings, System.', idempotencyKey: `system:${kind}:${day}:${id}`, ...(kind === 'EMAILS' ? { data: { count: stuck } } : {}) }))) });
  return count;
}
