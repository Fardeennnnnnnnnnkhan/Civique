import crypto from 'crypto';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import type { ScopedUser } from '../utils/scope';
import { dayName, midnight } from './figures';
import { ENOUGH, FORECAST_VERSION, SHOWN, WEEKS, checkForecast, expectNext, rangeOf, trendOf } from './forecastPolicy';
import type { Check } from './forecastPolicy';
import { openCities, siteOf } from './site';

const WEEK = 7 * 86_400_000, ALL = '*';
type Cell = { wardId: string | null; category: string; weeks: number[] };
type Saved = { version: string; check: Check; total: number };

/** Weekly counts of the last twelve whole weeks: the city, each ward, and each type. Rejected and duplicate problems never count. */
async function weekly(cityId: string, now: Date) {
  const to = midnight(now), from = new Date(to.getTime() - WEEKS * WEEK);
  const rows = await prisma.incident.findMany({ where: { cityId, createdAt: { gte: from, lt: to }, status: { notIn: ['REJECTED', 'DUPLICATE'] } }, select: { wardId: true, category: true, createdAt: true } });
  const cells = new Map<string, Cell>(), add = (wardId: string | null, category: string, week: number) => { const key = `${wardId}|${category}`; let cell = cells.get(key); if (!cell) cells.set(key, cell = { wardId, category, weeks: Array(WEEKS).fill(0) }); cell.weeks[week] += 1; };
  add(null, ALL, 0); cells.get(`null|${ALL}`)!.weeks[0] = 0;
  for (const row of rows) {
    const week = Math.min(WEEKS - 1, Math.floor((row.createdAt.getTime() - from.getTime()) / WEEK));
    add(null, ALL, week); add(null, row.category === 'OTHERS' ? 'OTHER' : row.category, week);
    if (row.wardId) add(row.wardId, ALL, week);
  }
  return { from, to, total: rows.length, cells: [...cells.values()] };
}

/** Calculates once a day. Two servers at the same moment make one. */
export async function makeForecast(cityId: string, now = new Date()): Promise<string> {
  const day = dayName(now), { from, to, total, cells } = await weekly(cityId, now);
  // Wards and types are tested one by one; the city as a whole is easier and would flatter the result.
  const check = checkForecast(cells.filter((cell) => cell.wardId || cell.category !== ALL).filter((cell) => cell.weeks.reduce((sum, count) => sum + count, 0) >= SHOWN).map((cell) => cell.weeks));
  const saved: Saved = { version: FORECAST_VERSION, check, total }, checksum = crypto.createHash('sha256').update(JSON.stringify({ cityId, day, cells })).digest('hex');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`forecast:${cityId}`}))`;
    const [old] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM forecast_runs WHERE city_id=${cityId}::uuid AND model_version=${FORECAST_VERSION} AND window_end=${to} AND status='COMPLETED' LIMIT 1`;
    if (old) return old.id;
    const [run] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO forecast_runs (city_id,model_version,algorithm,window_start,window_end,horizon_days,status,parameters,artifact_checksum,attempts,drift_status,completed_at) VALUES (${cityId}::uuid,${FORECAST_VERSION},'weighted-weeks',${from},${to},7,'COMPLETED',${JSON.stringify(saved)}::jsonb,${checksum},1,${total < ENOUGH ? 'INSUFFICIENT_DATA' : check.passed ? 'STABLE' : 'NOT_BETTER'},NOW()) RETURNING id`;
    const rows = cells.filter((cell) => cell.wardId === null && cell.category === ALL || cell.weeks.reduce((sum, count) => sum + count, 0) >= SHOWN).map((cell) => { const expected = expectNext(cell.weeks), { low, high } = rangeOf(expected, check.spread); return Prisma.sql`(${run.id}::uuid,${cell.wardId}::uuid,${cell.category},${day}::date,${expected.toFixed(2)}::decimal,${low},${high},0.8,${JSON.stringify({ last: cell.weeks.at(-1), weeks: cell.weeks })}::jsonb)`; });
    await tx.$executeRaw`INSERT INTO forecast_cells (run_id,ward_id,category,forecast_date,predicted_count,lower_bound,upper_bound,confidence,features) VALUES ${Prisma.join(rows)}`;
    await tx.$executeRaw`INSERT INTO model_evaluations (run_id,baseline_name,mae,held_out_days,passed,drift_status) VALUES (${run.id}::uuid,'repeat-last-week',${check.error},${check.weeks * 7},${check.passed},${check.passed ? 'STABLE' : 'NOT_BETTER'})`;
    return run.id;
  }, { maxWait: 15_000, timeout: 30_000 });
}

/** Writes what really came beside each prediction whose week is over. */
export async function fillObserved(cityId: string, now = new Date()): Promise<number> {
  return prisma.$executeRaw`
    WITH due AS (SELECT c.id,c.ward_id,c.category,r.window_end FROM forecast_cells c JOIN forecast_runs r ON r.id=c.run_id WHERE r.city_id=${cityId}::uuid AND r.model_version=${FORECAST_VERSION} AND c.observed_count IS NULL AND r.window_end<=${new Date(midnight(now).getTime() - WEEK)})
    UPDATE forecast_cells c SET observed_count=(SELECT count(*) FROM incidents i WHERE i.city_id=${cityId}::uuid AND i.status NOT IN ('REJECTED','DUPLICATE') AND i.created_at>=due.window_end AND i.created_at<due.window_end+INTERVAL '7 days' AND (due.ward_id IS NULL OR i.ward_id=due.ward_id) AND (due.category='*' OR CASE i.category WHEN 'OTHERS' THEN 'OTHER' ELSE i.category END=due.category)) FROM due WHERE due.id=c.id`;
}
export async function keepForecasts(now = new Date()) {
  for (const { id } of await openCities()) {
    if (!(await siteOf(id)).features.predictions) continue;
    await makeForecast(id, now);
    await fillObserved(id, now);
  }
}

type Line = { key: string; name: string | null; expected: number; low: number; high: number; last: number; trend: string };
/** Which wards this official looks after. Null: the whole city. */
async function wardsOf(actor: ScopedUser): Promise<string[] | null> {
  if (actor.role === UserRole.WARD_OFFICER) return actor.wardId ? [actor.wardId] : [];
  if (actor.role === UserRole.ZONAL_OFFICER) return actor.zoneId ? (await prisma.ward.findMany({ where: { zoneId: actor.zoneId, active: true }, select: { id: true } })).map((ward) => ward.id) : [];
  return null;
}
export async function forecastFor(actor: ScopedUser, cityId: string, now = new Date()) {
  const id = await makeForecast(cityId, now), to = midnight(now), period = { from: dayName(to), to: dayName(new Date(to.getTime() + WEEK - 1)) };
  const [run] = await prisma.$queryRaw<Array<{ saved: Saved }>>`SELECT parameters saved FROM forecast_runs WHERE id=${id}::uuid`, { check, total } = run.saved, ready = total >= ENOUGH && check.passed;
  const [mine] = await prisma.$queryRaw<Array<{ feedback: string }>>`SELECT feedback FROM operator_forecast_feedback WHERE run_id=${id}::uuid AND created_by=${actor.id}::uuid ORDER BY created_at DESC LIMIT 1`;
  const base = { id, period, enough: total >= ENOUGH, needed: ENOUGH, total, check, feedback: mine?.feedback ?? null };
  // Without a good test there is nothing to show, and the page says why.
  if (!ready) return { ...base, ready: false as const, city: null, wards: [], types: [], past: [] };
  const own = await wardsOf(actor);
  const cells = await prisma.$queryRaw<Array<{ wardId: string | null; ward: string | null; category: string; expected: number; low: number; high: number; last: number }>>`SELECT c.ward_id "wardId",w.name ward,c.category,c.predicted_count::float expected,c.lower_bound::int low,c.upper_bound::int high,(c.features->>'last')::int last FROM forecast_cells c LEFT JOIN wards w ON w.id=c.ward_id WHERE c.run_id=${id}::uuid`;
  const line = (cell: (typeof cells)[number]): Line => ({ key: cell.wardId ?? cell.category, name: cell.ward, expected: Math.round(cell.expected), low: cell.low, high: cell.high, last: cell.last, trend: trendOf(cell.expected, cell.last) }), order = (a: Line, b: Line) => b.expected - a.expected || String(a.name ?? a.key).localeCompare(String(b.name ?? b.key));
  const past = await prisma.$queryRaw<Array<{ from: string; expected: number; low: number; high: number; came: number }>>`SELECT to_char(r.window_end + INTERVAL '5 hours 30 minutes','YYYY-MM-DD') "from",round(c.predicted_count)::int expected,c.lower_bound::int low,c.upper_bound::int high,c.observed_count came FROM forecast_cells c JOIN forecast_runs r ON r.id=c.run_id WHERE r.city_id=${cityId}::uuid AND r.model_version=${FORECAST_VERSION} AND c.ward_id IS NULL AND c.category='*' AND c.observed_count IS NOT NULL AND mod((${to}::date-r.window_end::date),7)=0 ORDER BY r.window_end DESC LIMIT 8`;
  return {
    ...base, ready: true as const, city: line(cells.find((cell) => !cell.wardId && cell.category === ALL)!), past,
    wards: cells.filter((cell) => cell.wardId && (!own || own.includes(cell.wardId))).map(line).sort(order), types: cells.filter((cell) => !cell.wardId && cell.category !== ALL).map(line).sort(order),
  };
}
/** Things that were reported again and again. Counted, not predicted. */
export async function failingAssets(actor: ScopedUser, cityId: string) {
  const own = await wardsOf(actor);
  return prisma.$queryRaw<Array<{ id: string; name: string; code: string; ward: string | null; count: number }>>`SELECT a.id,a.name,a.external_id code,w.name ward,count(*)::int count FROM asset_incident_links l JOIN civic_assets a ON a.id=l.asset_id JOIN incidents i ON i.id=l.incident_id LEFT JOIN wards w ON w.id=a.ward_id WHERE a.city_id=${cityId}::uuid AND l.unlinked_at IS NULL AND a.lifecycle_state='ACTIVE' AND i.created_at>=NOW()-INTERVAL '90 days' AND i.status NOT IN ('REJECTED','DUPLICATE') ${own ? Prisma.sql`AND a.ward_id=ANY(${own}::uuid[])` : Prisma.empty} GROUP BY a.id,w.name HAVING count(*)>=3 ORDER BY count(*) DESC,a.name LIMIT 10`;
}
export async function sayFeedback(actor: ScopedUser, cityId: string, id: string, feedback: string, notes: string | null) {
  const [run] = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM forecast_runs WHERE id=${id}::uuid AND city_id=${cityId}::uuid`;
  if (!run) throw Object.assign(new Error('This prediction was not found.'), { code: 'NOT_FOUND' });
  // One opinion per person and day. A new one takes the place of the old.
  await prisma.$transaction([prisma.$executeRaw`DELETE FROM operator_forecast_feedback WHERE run_id=${id}::uuid AND created_by=${actor.id}::uuid`, prisma.$executeRaw`INSERT INTO operator_forecast_feedback (run_id,feedback,notes,created_by) VALUES (${id}::uuid,${feedback},${notes},${actor.id}::uuid)`]);
}
