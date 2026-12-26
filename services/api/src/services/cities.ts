import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { clearGeofenceCache } from '../utils/geofence';
import { recordAdminEvent } from './adminHistory';
import { forgetFigures } from './figures';
import type { PolicyActor } from './policies';
import { previewRouting } from './routing';
import { KEYS } from './settings';
import { featuresOf } from './site';

/** Several cities in one Civique. A new one stays closed to the public until everything it needs is there. */
const fail = (code: string, message: string, extra: object = {}) => Object.assign(new Error(message), { code, ...extra });
export type Missing = 'WARDS' | 'DEPARTMENTS' | 'ROUTING' | 'ADMIN';
type Tx = Prisma.TransactionClient;
type City = { id: string; name: string; nameHi: string | null; slug: string | null; active: boolean; createdAt: Date };
const CITY = Prisma.sql`SELECT c.id,c.name,t.display_name_hi "nameHi",t.slug,c.active,c.created_at "createdAt" FROM cities c LEFT JOIN tenant_settings t ON t.city_id=c.id`;

async function missingIn(db: Tx | typeof prisma, cityId: string): Promise<Missing[]> {
  const [wards, departments, admins, off] = await Promise.all([db.ward.count({ where: { active: true, zone: { cityId } } }), db.department.count({ where: { cityId } }), db.user.count({ where: { cityId, role: UserRole.CITY_ADMIN, active: true, deletedAt: null } }), db.category.findMany({ where: { active: false }, select: { key: true } })]);
  const used = KEYS.filter((key) => !off.some((row) => row.key === key));
  // A type without a department is allowed: an official then chooses by hand. No rule at all was forgotten.
  let routed = false;
  for (const key of used) { if (routed || !departments) break; routed = Boolean((await previewRouting(db as typeof prisma, { category: key, cityId, wardId: null })).department); }
  return [...(wards ? [] : ['WARDS' as const]), ...(departments ? [] : ['DEPARTMENTS' as const]), ...(routed ? [] : ['ROUTING' as const]), ...(admins ? [] : ['ADMIN' as const])];
}
export async function listCities(working: string | null) {
  const [cities, wards, people, problems, saved] = await Promise.all([
    prisma.$queryRaw<City[]>`${CITY} ORDER BY c.created_at,c.name`,
    prisma.$queryRaw<Array<{ id: string; n: number }>>`SELECT z.city_id id,count(*)::int n FROM wards w JOIN zones z ON z.id=w.zone_id WHERE w.active GROUP BY z.city_id`,
    prisma.user.groupBy({ by: ['cityId'], where: { active: true, deletedAt: null, role: { not: UserRole.CITIZEN } }, _count: true }),
    prisma.incident.groupBy({ by: ['cityId'], where: { status: { notIn: ['RESOLVED', 'REJECTED', 'DUPLICATE'] } }, _count: true }),
    prisma.citySettings.findMany({ select: { cityId: true, features: true } }),
  ]);
  return Promise.all(cities.map(async (city) => ({
    ...city, working: city.id === working, wards: wards.find((row) => row.id === city.id)?.n ?? 0, people: people.find((row) => row.cityId === city.id)?._count ?? 0, problems: problems.find((row) => row.cityId === city.id)?._count ?? 0,
    features: Object.entries(featuresOf(saved.find((row) => row.cityId === city.id)?.features)).filter(([, on]) => on).map(([key]) => key), missing: await missingIn(prisma, city.id),
  })));
}
const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('cities'))`;
async function one(tx: Tx, id: string) { const [city] = await tx.$queryRaw<City[]>`${CITY} WHERE c.id=${id}::uuid`; if (!city) throw fail('NOT_FOUND', 'This city was not found.'); return city; }
async function free(tx: Tx, name: string, slug: string, but: string | null) {
  const [taken] = await tx.$queryRaw<Array<{ name: boolean }>>`SELECT lower(c.name)=lower(${name}) name FROM cities c LEFT JOIN tenant_settings t ON t.city_id=c.id WHERE (lower(c.name)=lower(${name}) OR t.slug=${slug}) AND c.id IS DISTINCT FROM ${but}::uuid LIMIT 1`;
  if (taken) throw fail(taken.name ? 'NAME_TAKEN' : 'SLUG_TAKEN', taken.name ? 'There is a city with this name.' : 'Another city uses this short name.');
}
const note = (tx: Tx, actor: PolicyActor, cityId: string, action: string, details: Prisma.InputJsonObject, reason?: string) => recordAdminEvent(tx, { cityId, area: 'settings', action, actorId: actor.id, actorRole: actor.role, targetId: cityId, reason, details });

/** A copy of departments and routing saves the first hours. People, wards and problems are never copied. */
export async function addCity(actor: PolicyActor, input: { name: string; nameHi: string | null; slug: string; copyFrom: string | null }) {
  return prisma.$transaction(async (tx) => {
    await lock(tx); await free(tx, input.name, input.slug, null);
    const like = input.copyFrom ? await tx.city.findUnique({ where: { id: input.copyFrom }, select: { id: true, name: true, stateId: true } }) : null;
    if (input.copyFrom && !like) throw fail('NOT_FOUND', 'This city was not found.');
    const city = await tx.city.create({ data: { name: input.name, active: false }, select: { id: true } });
    await tx.$executeRaw`INSERT INTO tenant_settings (city_id,slug,display_name,display_name_hi) VALUES (${city.id}::uuid,${input.slug},${input.name},${input.nameHi})`;
    if (like) {
      const ids = new Map<string, string>();
      for (const { id, name, defaultSlaHours } of await tx.department.findMany({ where: { cityId: like.id } })) ids.set(id, (await tx.department.create({ data: { name, defaultSlaHours, cityId: city.id } })).id);
      for (const key of KEYS) {
        const { department } = await previewRouting(tx as typeof prisma, { category: key, cityId: like.id, wardId: null }), target = department && ids.get(department.id);
        if (!target) continue;
        const category = await tx.category.upsert({ where: { key }, update: {}, create: { key, name: key } });
        await tx.routingRule.create({ data: { categoryId: category.id, cityId: city.id, wardId: null, departmentId: target } });
      }
    }
    await tx.$executeRaw`UPDATE users SET working_city_id=${city.id}::uuid WHERE id=${actor.id}::uuid`;
    await note(tx, actor, city.id, 'CITY_ADDED', { name: input.name, ...(like ? { like: like.name } : {}) });
    return city.id;
  }, { maxWait: 15_000, timeout: 30_000 });
}
export async function renameCity(actor: PolicyActor, id: string, input: { name: string; nameHi: string | null; slug: string }) {
  await prisma.$transaction(async (tx) => {
    await lock(tx); const old = await one(tx, id); await free(tx, input.name, input.slug, id);
    await tx.city.update({ where: { id }, data: { name: input.name } });
    await tx.$executeRaw`INSERT INTO tenant_settings (city_id,slug,display_name,display_name_hi) VALUES (${id}::uuid,${input.slug},${input.name},${input.nameHi}) ON CONFLICT (city_id) DO UPDATE SET slug=EXCLUDED.slug,display_name=EXCLUDED.display_name,display_name_hi=EXCLUDED.display_name_hi,updated_at=NOW()`;
    await note(tx, actor, id, 'CITY_RENAMED', { name: { from: old.name, to: input.name }, slug: { from: old.slug, to: input.slug } });
  });
  clearGeofenceCache(); forgetFigures();
}
/** Closed: nobody can report there and it leaves the public pages. Officials finish what is open. */
export async function openCity(actor: PolicyActor, id: string, active: boolean, reason: string) {
  await prisma.$transaction(async (tx) => {
    await lock(tx); const city = await one(tx, id);
    if (city.active === active) return;
    const missing = active ? await missingIn(tx, id) : [];
    if (missing.length) throw fail('NOT_READY', 'Something is still missing before this city can open.');
    if (!active && await tx.city.count({ where: { active: true } }) === 1) throw fail('LAST_CITY', 'This is the only open city. Open another one first.');
    await tx.city.update({ where: { id }, data: { active } });
    await note(tx, actor, id, active ? 'CITY_OPENED' : 'CITY_CLOSED', { name: city.name }, reason);
  });
  clearGeofenceCache(); forgetFigures();
}
/** Which city the pages for one city show to a super admin. */
export async function workIn(actor: PolicyActor, id: string) {
  await prisma.$transaction(async (tx) => { await one(tx, id); await tx.$executeRaw`UPDATE users SET working_city_id=${id}::uuid WHERE id=${actor.id}::uuid`; });
}
