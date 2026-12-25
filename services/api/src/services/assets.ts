import crypto from 'crypto';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { getDistanceInMeters } from '../utils/duplicate';
import { resolveLocationToWard } from '../utils/geofence';
import { incidentScope } from '../utils/scope';
import type { ScopedUser } from '../utils/scope';
import { recordAdminEvent } from './adminHistory';
import { canTriage } from './policies';
import type { PolicyActor } from './policies';

/** What a city owns and repairs. Each kind belongs to the type of problem that people report about it. */
export const ASSET_KINDS = { STREETLIGHT: 'STREETLIGHT', ROAD: 'POTHOLE', DRAIN: 'SEWAGE', WATER_POINT: 'WATER_LEAK', BIN: 'GARBAGE', SIGN: 'TRAFFIC_SIGN', PARK: 'OTHER', BUILDING: 'OTHER', OTHER: 'OTHER' } as const;
export type AssetKind = keyof typeof ASSET_KINDS;
export const CONDITIONS = ['GOOD', 'FAIR', 'POOR', 'BROKEN', 'UNKNOWN'] as const;
export type Condition = (typeof CONDITIONS)[number];
export const WORK = ['INSPECTION', 'REPAIR', 'REPLACEMENT', 'CLEANING', 'NOTE'] as const;
export const MAX_ROWS = 5000;
const MANAGERS: UserRole[] = [UserRole.CITY_ADMIN, UserRole.COMMISSIONER, UserRole.SUPER_ADMIN];
export const mayManageAssets = (role: UserRole) => MANAGERS.includes(role);
const fail = (code: string, message: string, details?: unknown) => Object.assign(new Error(message), { code, details });

/** The same areas as for problems. A department sees what it owns. */
const inArea = (actor: ScopedUser): Prisma.Sql => {
  const at = (column: string, id: string | null) => (id ? Prisma.sql`${Prisma.raw(`a.${column}`)}=${id}::uuid` : Prisma.sql`false`);
  switch (actor.role) {
    case UserRole.SUPER_ADMIN: return Prisma.sql`true`;
    case UserRole.CITY_ADMIN: case UserRole.COMMISSIONER: return at('city_id', actor.cityId);
    case UserRole.ZONAL_OFFICER: return at('zone_id', actor.zoneId);
    case UserRole.WARD_OFFICER: return at('ward_id', actor.wardId);
    case UserRole.DEPARTMENT_HEAD: return at('owner_department_id', actor.departmentId);
    default: return Prisma.sql`false`;
  }
};
const FIELDS = Prisma.sql`a.id,a.city_id "cityId",a.external_id "code",a.name,t.key "kind",a.latitude,a.longitude,a.condition,a.lifecycle_state "state",a.version,a.owner_department_id "departmentId",d.name "department",a.ward_id "wardId",w.name "ward",a.installed_at "installedAt",a.updated_at "updatedAt"`;
const FROM = Prisma.sql`FROM civic_assets a JOIN asset_types t ON t.id=a.asset_type_id LEFT JOIN departments d ON d.id=a.owner_department_id LEFT JOIN wards w ON w.id=a.ward_id`;
export type AssetRow = { id: string; cityId: string; code: string; name: string; kind: string; latitude: number | null; longitude: number | null; condition: Condition; state: 'ACTIVE' | 'RETIRED'; version: number; departmentId: string | null; department: string | null; wardId: string | null; ward: string | null; installedAt: Date | null; updatedAt: Date };

export type AssetQuery = { search: string; kind: AssetKind | null; condition: Condition | null; retired: boolean; page: number; limit: number };
export async function listAssets(actor: ScopedUser, { search, kind, condition, retired, page, limit }: AssetQuery) {
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const where = Prisma.join([inArea(actor), Prisma.sql`a.lifecycle_state=${retired ? 'RETIRED' : 'ACTIVE'}`, ...(kind ? [Prisma.sql`t.key=${kind}`] : []), ...(condition ? [Prisma.sql`a.condition=${condition}`] : []), ...(search ? [Prisma.sql`(a.name ILIKE ${like} OR a.external_id ILIKE ${like} OR w.name ILIKE ${like} OR d.name ILIKE ${like})`] : [])], ' AND ');
  const [assets, [{ total }], [counts]] = await Promise.all([
    prisma.$queryRaw<Array<AssetRow & { openProblems: number }>>`SELECT ${FIELDS},(SELECT count(*)::int FROM asset_incident_links l JOIN incidents i ON i.id=l.incident_id WHERE l.asset_id=a.id AND l.unlinked_at IS NULL AND i.status NOT IN ('RESOLVED','REJECTED','DUPLICATE')) "openProblems" ${FROM} WHERE ${where} ORDER BY a.name,a.external_id,a.id LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    prisma.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int total ${FROM} WHERE ${where}`,
    prisma.$queryRaw<Array<{ active: number; bad: number }>>`SELECT count(*)::int active,count(*) FILTER (WHERE a.condition IN ('POOR','BROKEN'))::int bad ${FROM} WHERE ${inArea(actor)} AND a.lifecycle_state='ACTIVE'`,
  ]);
  return { assets, counts, pagination: { page, limit, total }, mayManage: mayManageAssets(actor.role) };
}
async function find(db: Prisma.TransactionClient | typeof prisma, actor: ScopedUser, id: string) {
  const [asset] = await db.$queryRaw<AssetRow[]>`SELECT ${FIELDS} ${FROM} WHERE a.id=${id}::uuid AND ${inArea(actor)}`;
  if (!asset) throw fail('NOT_FOUND', 'This is not in your area.');
  return asset;
}

export async function oneAsset(actor: ScopedUser, id: string) {
  const asset = await find(prisma, actor, id);
  const [links, work] = await Promise.all([
    prisma.$queryRaw<Array<{ linkId: string; incidentId: string; linkedAt: Date }>>`SELECT id "linkId",incident_id "incidentId",created_at "linkedAt" FROM asset_incident_links WHERE asset_id=${id}::uuid AND unlinked_at IS NULL ORDER BY created_at DESC LIMIT 100`,
    prisma.$queryRaw<Array<{ id: string; kind: string; notes: string; condition: string | null; at: Date; who: string | null; role: UserRole | null }>>`SELECT e.id,e.event_type kind,e.notes,e.condition_after condition,e.occurred_at at,COALESCE(u.display_name,split_part(u.email,'@',1)) who,u.role FROM asset_maintenance_events e LEFT JOIN users u ON u.id=e.performed_by WHERE e.asset_id=${id}::uuid ORDER BY e.occurred_at DESC,e.created_at DESC LIMIT 100`,
  ]);
  // Only problems that this official may open anyway.
  const incidents = await prisma.incident.findMany({ where: { AND: [{ id: { in: links.map((link) => link.incidentId) } }, incidentScope(actor)] }, orderBy: { createdAt: 'desc' }, select: { id: true, publicTrackingId: true, category: true, status: true, createdAt: true, completedAt: true, resolvedAt: true, reports: { take: 1, orderBy: { createdAt: 'asc' }, select: { title: true } } } });
  return { asset, mayManage: mayManageAssets(actor.role), problems: incidents.map(({ reports: [report], ...incident }) => ({ ...incident, title: report?.title ?? null })), hiddenProblems: links.length - incidents.length, work };
}

/** Seven decimals are about a centimetre. More would only make the same place look different. */
const exact = (value: number) => Number(value.toFixed(7));
export type AssetInput = { kind: AssetKind; code: string; name: string; latitude: number; longitude: number; condition: Condition; departmentId: string | null; installedAt: string | null };
async function kindId(tx: Prisma.TransactionClient, cityId: string, kind: AssetKind) {
  const [row] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO asset_types (city_id,key,label) VALUES (${cityId}::uuid,${kind},${kind}) ON CONFLICT (city_id,key) DO UPDATE SET key=EXCLUDED.key RETURNING id`;
  return row.id;
}
/** The ward comes from the place, never from the form. Outside the city nothing can be owned. */
async function placeOf(cityId: string, latitude: number, longitude: number) {
  const place = await resolveLocationToWard(latitude, longitude);
  if (!place || place.cityId !== cityId) throw fail('OUT_OF_SERVICE_AREA', 'This place is outside the city.');
  return place;
}
async function checkDepartment(tx: Prisma.TransactionClient, cityId: string, id: string | null) { if (id && !await tx.department.count({ where: { id, cityId } })) throw fail('VALIDATION_ERROR', 'This department is not in the city.'); }
const changed = (before: Record<string, unknown>, after: Record<string, unknown>) => Object.fromEntries(Object.keys(after).filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)).map((key) => [key, { from: before[key] ?? null, to: after[key] ?? null }])) as Prisma.InputJsonObject;

export async function saveAsset(actor: ScopedUser, cityId: string, id: string | null, input: AssetInput, seen: number | null) {
  if (!mayManageAssets(actor.role)) throw fail('FORBIDDEN', 'Only the people who run the city change this list.');
  input = { ...input, latitude: exact(input.latitude), longitude: exact(input.longitude) };
  const place = await placeOf(cityId, input.latitude, input.longitude);
  return prisma.$transaction(async (tx) => {
    await checkDepartment(tx, cityId, input.departmentId);
    const type = await kindId(tx, cityId, input.kind), installed = input.installedAt ? new Date(`${input.installedAt}T00:00:00Z`) : null;
    const [taken] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM civic_assets WHERE city_id=${cityId}::uuid AND asset_type_id=${type}::uuid AND external_id=${input.code} AND id IS DISTINCT FROM ${id}::uuid`;
    if (taken) throw fail('CODE_TAKEN', 'Something of this kind has this number already.');
    if (!id) {
      const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO civic_assets (city_id,asset_type_id,external_id,name,latitude,longitude,condition,ward_id,zone_id,owner_department_id,installed_at) VALUES (${cityId}::uuid,${type}::uuid,${input.code},${input.name},${input.latitude},${input.longitude},${input.condition},${place.wardId}::uuid,${place.zoneId}::uuid,${input.departmentId}::uuid,${installed}) RETURNING id`;
      await recordAdminEvent(tx, { cityId, area: 'settings', action: 'ASSET_ADDED', actorId: actor.id, actorRole: actor.role, targetId: made.id, details: { name: `${input.name} (${input.code})` } });
      return made.id;
    }
    const before = await find(tx, actor, id);
    if (before.version !== seen) throw fail('CHANGED', 'Someone else changed this in the meantime. Reload the page and try again.');
    await tx.$executeRaw`UPDATE civic_assets SET asset_type_id=${type}::uuid,external_id=${input.code},name=${input.name},latitude=${input.latitude},longitude=${input.longitude},condition=${input.condition},ward_id=${place.wardId}::uuid,zone_id=${place.zoneId}::uuid,owner_department_id=${input.departmentId}::uuid,installed_at=${installed},version=version+1,updated_at=NOW() WHERE id=${id}::uuid`;
    const { departmentId, installedAt, ...plain } = input;
    void departmentId; void installedAt;
    await recordAdminEvent(tx, { cityId, area: 'settings', action: 'ASSET_CHANGED', actorId: actor.id, actorRole: actor.role, targetId: id, details: { name: `${input.name} (${input.code})`, ...changed(before as unknown as Record<string, unknown>, plain) } });
    return id;
  });
}

export async function retireAsset(actor: ScopedUser, id: string, retired: boolean, reason: string) {
  if (!mayManageAssets(actor.role)) throw fail('FORBIDDEN', 'Only the people who run the city change this list.');
  return prisma.$transaction(async (tx) => {
    const asset = await find(tx, actor, id);
    if ((asset.state === 'RETIRED') === retired) throw fail('INVALID_STATE', retired ? 'This is already out of use.' : 'This is already in use.');
    await tx.$executeRaw`UPDATE civic_assets SET lifecycle_state=${retired ? 'RETIRED' : 'ACTIVE'},retired_at=${retired ? new Date() : null},version=version+1,updated_at=NOW() WHERE id=${id}::uuid`;
    await recordAdminEvent(tx, { cityId: asset.cityId, area: 'settings', action: retired ? 'ASSET_RETIRED' : 'ASSET_BACK', actorId: actor.id, actorRole: actor.role, targetId: id, reason, details: { name: `${asset.name} (${asset.code})` } });
  });
}

/** Everyone who sees it may write down what was done to it. */
export async function addWork(actor: ScopedUser, id: string, input: { kind: (typeof WORK)[number]; notes: string; condition: Condition | null; at: Date }) {
  return prisma.$transaction(async (tx) => {
    const asset = await find(tx, actor, id);
    await tx.$executeRaw`INSERT INTO asset_maintenance_events (asset_id,event_type,notes,condition_after,performed_by,occurred_at) VALUES (${asset.id}::uuid,${input.kind},${input.notes},${input.condition},${actor.id}::uuid,${input.at})`;
    // Work from the past must not hide what was found since.
    if (input.condition) await tx.$executeRaw`UPDATE civic_assets SET condition=${input.condition},version=version+1,updated_at=NOW() WHERE id=${id}::uuid AND NOT EXISTS (SELECT 1 FROM asset_maintenance_events e WHERE e.asset_id=${id}::uuid AND e.condition_after IS NOT NULL AND e.occurred_at>${input.at})`;
  });
}

/* ---- Lists from a file ---- */
/** Commas or semicolons, quoted cells, and line breaks inside quotes. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const source = text.replace(/^\uFEFF/, ''), head = source.split('\n', 1)[0], separator = (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const letter = source[index];
    if (quoted) { if (letter !== '"') cell += letter; else if (source[index + 1] === '"') { cell += '"'; index += 1; } else quoted = false; }
    else if (letter === '"' && !cell.trim()) { cell = ''; quoted = true; }
    else if (letter === separator) { rows.at(-1)!.push(cell); cell = ''; }
    else if (letter === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]); }
    else if (letter !== '\r') cell += letter;
  }
  rows.at(-1)!.push(cell);
  const [names, ...lines] = rows.filter((row) => row.some((value) => value.trim()));
  return (lines ?? []).map((line) => Object.fromEntries((names ?? []).map((name, index) => [name.trim(), (line[index] ?? '').trim()])));
}
const COLUMNS: Record<string, string[]> = { code: ['code', 'externalid', 'id', 'number', 'assetid'], kind: ['kind', 'type', 'assettype'], name: ['name', 'title', 'description'], latitude: ['latitude', 'lat', 'y'], longitude: ['longitude', 'lng', 'lon', 'long', 'x'], condition: ['condition', 'state', 'status'], department: ['department', 'owner'], installed: ['installed', 'installedat', 'installedon'] };
const KIND_WORDS: Record<string, AssetKind> = { LIGHT: 'STREETLIGHT', LAMP: 'STREETLIGHT', STREET_LIGHT: 'STREETLIGHT', POTHOLE: 'ROAD', STREET: 'ROAD', SEWER: 'DRAIN', SEWAGE: 'DRAIN', MANHOLE: 'DRAIN', WATER: 'WATER_POINT', PIPE: 'WATER_POINT', HYDRANT: 'WATER_POINT', GARBAGE: 'BIN', DUSTBIN: 'BIN', TRAFFIC_SIGN: 'SIGN', TRAFFIC_LIGHT: 'SIGN', SIGNAL: 'SIGN', GARDEN: 'PARK' };
type FileRow = { line: number; code: string; kind: AssetKind; name: string; latitude: number; longitude: number; condition: Condition; departmentId: string | null; installedAt: string | null; wardId: string; zoneId: string };
type Problem = { line: number; what: 'code' | 'kind' | 'name' | 'place' | 'outside' | 'condition' | 'department' | 'installed' | 'twice' };

function rawRows(name: string, text: string): Array<Record<string, unknown>> {
  if (/\.csv$/i.test(name)) return parseCsv(text);
  let content: unknown;
  try { content = JSON.parse(text); } catch { throw fail('INVALID_FILE', 'This file could not be read. Use a CSV or GeoJSON file.'); }
  const features = (content as { features?: unknown } | null)?.features;
  if (Array.isArray(features)) return features.map((feature) => { const { properties, geometry } = (feature ?? {}) as { properties?: object; geometry?: { type?: string; coordinates?: unknown } }; const [lng, lat] = geometry?.type === 'Point' && Array.isArray(geometry.coordinates) ? geometry.coordinates : []; return { ...properties, latitude: lat, longitude: lng }; });
  if (Array.isArray(content)) return content as Array<Record<string, unknown>>;
  throw fail('INVALID_FILE', 'This file could not be read. Use a CSV or GeoJSON file.');
}
export async function readFile(cityId: string, name: string, text: string): Promise<{ rows: FileRow[]; problems: Problem[] }> {
  const raw = rawRows(name, text);
  if (!raw.length) throw fail('INVALID_FILE', 'This file holds no rows.');
  if (raw.length > MAX_ROWS) throw fail('INVALID_FILE', `A file holds up to ${MAX_ROWS} rows. Split it.`);
  const departments = await prisma.department.findMany({ where: { cityId }, select: { id: true, name: true } }), byName = new Map(departments.map((item) => [item.name.toLowerCase(), item.id]));
  const rows: FileRow[] = [], problems: Problem[] = [], met = new Set<string>();
  for (const [index, item] of raw.entries()) {
    // The first line of a table holds the names of the columns.
    const line = index + 2, own = new Map(Object.entries(item && typeof item === 'object' ? item : {}).map(([key, value]) => [key.toLowerCase().replace(/[^a-z]/g, ''), value === null || value === undefined ? '' : String(value).trim()]));
    const read = (column: string) => COLUMNS[column].map((key) => own.get(key)).find(Boolean) ?? '', wrong = (what: Problem['what']) => { problems.push({ line, what }); return null; };
    const code = read('code').slice(0, 60), title = read('name').slice(0, 160), word = read('kind').toUpperCase().replace(/[^A-Z]+/g, '_'), kind = (word in ASSET_KINDS ? word : KIND_WORDS[word]) as AssetKind | undefined;
    const latitude = exact(Number(read('latitude') || NaN)), longitude = exact(Number(read('longitude') || NaN)), given = read('condition').toUpperCase(), condition = (given ? CONDITIONS.find((entry) => entry === given) : 'UNKNOWN'), owner = read('department'), installed = read('installed').slice(0, 10);
    if (!code) { wrong('code'); continue; }
    if (!kind) { wrong('kind'); continue; }
    if (title.length < 2) { wrong('name'); continue; }
    if (!condition) { wrong('condition'); continue; }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) { wrong('place'); continue; }
    if (owner && !byName.has(owner.toLowerCase())) { wrong('department'); continue; }
    if (installed && (!/^\d{4}-\d{2}-\d{2}$/.test(installed) || Number.isNaN(new Date(installed).getTime()))) { wrong('installed'); continue; }
    if (met.has(`${kind}|${code}`)) { wrong('twice'); continue; }
    const place = await resolveLocationToWard(latitude, longitude);
    if (!place || place.cityId !== cityId) { wrong('outside'); continue; }
    met.add(`${kind}|${code}`);
    rows.push({ line, code, kind, name: title, latitude, longitude, condition, departmentId: owner ? byName.get(owner.toLowerCase())! : null, installedAt: installed || null, wardId: place.wardId, zoneId: place.zoneId });
  }
  return { rows, problems };
}
type Stored = { id: string; code: string; kind: AssetKind; name: string; latitude: number | null; longitude: number | null; condition: string; departmentId: string | null; wardId: string | null; zoneId: string | null; installedAt: string | null; state: string };
const stored = (db: Prisma.TransactionClient | typeof prisma, cityId: string) => db.$queryRaw<Stored[]>`SELECT a.id,a.external_id code,t.key kind,a.name,a.latitude,a.longitude,a.condition,a.owner_department_id "departmentId",a.ward_id "wardId",a.zone_id "zoneId",to_char(a.installed_at,'YYYY-MM-DD') "installedAt",a.lifecycle_state state FROM civic_assets a JOIN asset_types t ON t.id=a.asset_type_id WHERE a.city_id=${cityId}::uuid`;
/** What the file does not say stays as it is. */
const merged = (row: FileRow, old: Stored) => ({ name: row.name, latitude: row.latitude, longitude: row.longitude, condition: row.condition === 'UNKNOWN' ? old.condition : row.condition, departmentId: row.departmentId ?? old.departmentId, wardId: row.wardId, zoneId: row.zoneId, installedAt: row.installedAt ?? old.installedAt });
const differs = (row: FileRow, old: Stored) => { const next = merged(row, old) as Record<string, unknown>; old = { ...old, latitude: old.latitude === null ? null : exact(old.latitude), longitude: old.longitude === null ? null : exact(old.longitude) }; return old.state !== 'ACTIVE' || Object.keys(next).some((key) => (next[key] ?? null) !== ((old as unknown as Record<string, unknown>)[key] ?? null)); };

/** Reads the file and says what it would do. Nothing is changed. */
export async function previewImport(actor: ScopedUser, cityId: string, name: string, text: string) {
  if (!mayManageAssets(actor.role)) throw fail('FORBIDDEN', 'Only the people who run the city change this list.');
  const { rows, problems } = await readFile(cityId, name, text), now = new Map((await stored(prisma, cityId)).map((item) => [`${item.kind}|${item.code}`, item]));
  const summary = { added: 0, changed: 0, same: 0, wrong: problems.length };
  for (const row of rows) { const old = now.get(`${row.kind}|${row.code}`); summary[!old ? 'added' : differs(row, old) ? 'changed' : 'same'] += 1; }
  const checksum = `${crypto.createHash('sha256').update(text).digest('hex')}:${crypto.randomUUID()}`;
  const [run] = await prisma.$queryRaw<Array<{ id: string }>>`INSERT INTO asset_import_runs (city_id,source,format,checksum,status,row_count,error_count,errors,created_by,rows,summary) VALUES (${cityId}::uuid,${name.slice(0, 200)},${/\.csv$/i.test(name) ? 'CSV' : 'GEOJSON'},${checksum},'PREVIEW',${rows.length},${problems.length},${JSON.stringify(problems.slice(0, 200))}::jsonb,${actor.id}::uuid,${JSON.stringify(rows)}::jsonb,${JSON.stringify(summary)}::jsonb) RETURNING id`;
  return { id: run.id, summary, problems: problems.slice(0, 50) };
}
type Run = { id: string; cityId: string; status: string; source: string; rows: FileRow[] | null; before: { added: string[]; changed: Stored[] } | null };
async function lockRun(tx: Prisma.TransactionClient, actor: ScopedUser, id: string): Promise<Run> {
  if (!mayManageAssets(actor.role)) throw fail('FORBIDDEN', 'Only the people who run the city change this list.');
  const [run] = await tx.$queryRaw<Run[]>`SELECT id,city_id "cityId",status,source,rows,before FROM asset_import_runs WHERE id=${id}::uuid FOR UPDATE`;
  if (!run || (actor.role !== UserRole.SUPER_ADMIN && run.cityId !== actor.cityId)) throw fail('NOT_FOUND', 'This file was not found.');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assets:${run.cityId}`}))`;
  return run;
}
/** Uses exactly the rows that were looked at. Rows with a mistake were never among them. */
export async function applyImport(actor: ScopedUser, id: string) {
  return prisma.$transaction(async (tx) => {
    const run = await lockRun(tx, actor, id);
    if (run.status !== 'PREVIEW' || !run.rows?.length) throw fail('INVALID_STATE', 'This file was already used, or holds nothing to use.');
    const now = new Map((await stored(tx, run.cityId)).map((item) => [`${item.kind}|${item.code}`, item])), kinds = new Map<string, string>(), before: { added: string[]; changed: Stored[] } = { added: [], changed: [] };
    for (const row of run.rows) {
      const old = now.get(`${row.kind}|${row.code}`), date = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`) : null);
      if (old) {
        if (!differs(row, old)) continue;
        const next = merged(row, old);
        before.changed.push(old);
        await tx.$executeRaw`UPDATE civic_assets SET name=${next.name},latitude=${next.latitude},longitude=${next.longitude},condition=${next.condition},owner_department_id=${next.departmentId}::uuid,ward_id=${next.wardId}::uuid,zone_id=${next.zoneId}::uuid,installed_at=${date(next.installedAt)},lifecycle_state='ACTIVE',retired_at=NULL,version=version+1,updated_at=NOW() WHERE id=${old.id}::uuid`;
        continue;
      }
      if (!kinds.has(row.kind)) kinds.set(row.kind, await kindId(tx, run.cityId, row.kind));
      const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO civic_assets (city_id,asset_type_id,external_id,name,latitude,longitude,condition,owner_department_id,ward_id,zone_id,installed_at,import_run_id) VALUES (${run.cityId}::uuid,${kinds.get(row.kind)}::uuid,${row.code},${row.name},${row.latitude},${row.longitude},${row.condition},${row.departmentId}::uuid,${row.wardId}::uuid,${row.zoneId}::uuid,${date(row.installedAt)},${id}::uuid) RETURNING id`;
      before.added.push(made.id);
    }
    const summary = { added: before.added.length, changed: before.changed.length };
    await tx.$executeRaw`UPDATE asset_import_runs SET status='APPLIED',applied_at=NOW(),before=${JSON.stringify(before)}::jsonb,created_asset_ids=${JSON.stringify(before.added)}::jsonb WHERE id=${id}::uuid`;
    await recordAdminEvent(tx, { cityId: run.cityId, area: 'settings', action: 'ASSETS_IMPORTED', actorId: actor.id, actorRole: actor.role, targetId: id, details: { file: run.source, ...summary } });
    return summary;
  }, { maxWait: 15_000, timeout: 120_000 });
}
/** Takes the newest file back. What someone worked on since then stays, and is counted. */
export async function undoImport(actor: ScopedUser, id: string) {
  return prisma.$transaction(async (tx) => {
    const run = await lockRun(tx, actor, id), [newest] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM asset_import_runs WHERE city_id=${run.cityId}::uuid AND status='APPLIED' ORDER BY applied_at DESC LIMIT 1`;
    if (run.status !== 'APPLIED' || newest?.id !== id || !run.before) throw fail('INVALID_STATE', 'Only the newest file can be taken back.');
    const removed = await tx.$executeRaw`DELETE FROM civic_assets a WHERE a.id=ANY(${run.before.added}::uuid[]) AND a.version=1 AND NOT EXISTS (SELECT 1 FROM asset_incident_links l WHERE l.asset_id=a.id) AND NOT EXISTS (SELECT 1 FROM asset_maintenance_events e WHERE e.asset_id=a.id)`;
    let restored = 0;
    for (const old of run.before.changed) restored += await tx.$executeRaw`UPDATE civic_assets a SET name=${old.name},latitude=${old.latitude},longitude=${old.longitude},condition=${old.condition},owner_department_id=${old.departmentId}::uuid,ward_id=${old.wardId}::uuid,zone_id=${old.zoneId}::uuid,installed_at=${old.installedAt ? new Date(`${old.installedAt}T00:00:00Z`) : null},lifecycle_state=${old.state},version=version+1,updated_at=NOW() FROM asset_import_runs r WHERE r.id=${id}::uuid AND a.id=${old.id}::uuid AND a.updated_at<=r.applied_at`;
    const kept = run.before.added.length - removed + run.before.changed.length - restored;
    await tx.$executeRaw`UPDATE asset_import_runs SET status='ROLLED_BACK',rolled_back_at=NOW() WHERE id=${id}::uuid`;
    await recordAdminEvent(tx, { cityId: run.cityId, area: 'settings', action: 'ASSETS_IMPORT_UNDONE', actorId: actor.id, actorRole: actor.role, targetId: id, details: { file: run.source, removed, changed: restored, kept } });
    return { removed, restored, kept };
  }, { maxWait: 15_000, timeout: 120_000 });
}
export const importsOf = (cityId: string) => prisma.$queryRaw<Array<{ id: string; file: string; status: string; summary: object | null; at: Date; undoneAt: Date | null }>>`SELECT id,source file,status,summary,applied_at at,rolled_back_at "undoneAt" FROM asset_import_runs WHERE city_id=${cityId}::uuid AND status<>'PREVIEW' ORDER BY applied_at DESC LIMIT 10`;

/* ---- Problems and assets ---- */
const NEAR_METERS = 120;
async function incidentFor(actor: PolicyActor, id: string) {
  const incident = await prisma.incident.findFirst({ where: { AND: [{ id }, incidentScope(actor)] }, select: { id: true, category: true, latitude: true, longitude: true, cityId: true, zoneId: true, wardId: true, departmentId: true, triageOwnerId: true } });
  if (!incident) throw fail('NOT_FOUND', 'This problem is not in your area.');
  return incident;
}
/** What this problem is about, and what of the right kind stands close to it. */
export async function assetsFor(actor: PolicyActor, incidentId: string) {
  const incident = await incidentFor(actor, incidentId), reach = NEAR_METERS / 111_000, reachLng = reach / Math.max(0.2, Math.cos((incident.latitude * Math.PI) / 180));
  const linked = await prisma.$queryRaw<Array<AssetRow & { linkId: string }>>`SELECT l.id "linkId",${FIELDS} ${FROM} JOIN asset_incident_links l ON l.asset_id=a.id WHERE l.incident_id=${incidentId}::uuid AND l.unlinked_at IS NULL ORDER BY l.created_at`;
  const mayLink = actor.role !== UserRole.FIELD_WORKER && canTriage(actor, incident);
  const close = mayLink && incident.cityId ? await prisma.$queryRaw<AssetRow[]>`SELECT ${FIELDS} ${FROM} WHERE a.city_id=${incident.cityId}::uuid AND a.lifecycle_state='ACTIVE' AND a.latitude BETWEEN ${incident.latitude - reach} AND ${incident.latitude + reach} AND a.longitude BETWEEN ${incident.longitude - reachLng} AND ${incident.longitude + reachLng} LIMIT 200` : [];
  const have = new Set(linked.map((item) => item.id)), category = incident.category === 'OTHERS' ? 'OTHER' : incident.category;
  const near = close.filter((item) => !have.has(item.id)).map((item) => ({ ...item, meters: Math.round(getDistanceInMeters(incident.latitude, incident.longitude, item.latitude!, item.longitude!)), fits: ASSET_KINDS[item.kind as AssetKind] === category })).filter((item) => item.meters <= NEAR_METERS).sort((a, b) => Number(b.fits) - Number(a.fits) || a.meters - b.meters).slice(0, 10);
  return { linked, near, mayLink };
}
export async function linkAsset(actor: PolicyActor, incidentId: string, assetId: string) {
  const incident = await incidentFor(actor, incidentId);
  if (actor.role === UserRole.FIELD_WORKER || !canTriage(actor, incident)) throw fail('FORBIDDEN', 'Only officials of this problem can do that.');
  await prisma.$transaction(async (tx) => {
    const [asset] = await tx.$queryRaw<Array<{ id: string; name: string; code: string }>>`SELECT id,name,external_id code FROM civic_assets WHERE id=${assetId}::uuid AND city_id=${incident.cityId}::uuid AND lifecycle_state='ACTIVE'`;
    if (!asset) throw fail('NOT_FOUND', 'This was not found in the city.');
    const count = await tx.$executeRaw`INSERT INTO asset_incident_links (asset_id,incident_id,confidence,method,confirmed,created_by) VALUES (${assetId}::uuid,${incidentId}::uuid,1,'HUMAN_CONFIRMED',true,${actor.id}::uuid) ON CONFLICT (asset_id,incident_id) WHERE unlinked_at IS NULL DO NOTHING`;
    if (count) await logIncidentChange(tx, incidentId, 'ASSET_LINK_CONFIRMED', actor.id, { assetId, assetName: `${asset.name} (${asset.code})` });
  });
}
export async function unlinkAsset(actor: PolicyActor, incidentId: string, linkId: string) {
  const incident = await incidentFor(actor, incidentId);
  if (actor.role === UserRole.FIELD_WORKER || !canTriage(actor, incident)) throw fail('FORBIDDEN', 'Only officials of this problem can do that.');
  await prisma.$transaction(async (tx) => {
    const [link] = await tx.$queryRaw<Array<{ assetId: string; name: string }>>`UPDATE asset_incident_links l SET unlinked_at=NOW() FROM civic_assets a WHERE a.id=l.asset_id AND l.id=${linkId}::uuid AND l.incident_id=${incidentId}::uuid AND l.unlinked_at IS NULL RETURNING l.asset_id "assetId",a.name||' ('||a.external_id||')' AS name`;
    if (!link) throw fail('NOT_FOUND', 'This is not linked any more.');
    await logIncidentChange(tx, incidentId, 'ASSET_LINK_REMOVED', actor.id, { assetId: link.assetId, assetName: link.name });
  });
}

/** For the code on a lamp post: enough to begin a report, nothing about its condition or history. */
export async function publicAsset(id: string) {
  const [asset] = await prisma.$queryRaw<Array<{ id: string; name: string; code: string; kind: AssetKind; latitude: number; longitude: number }>>`SELECT a.id,a.name,a.external_id code,t.key kind,a.latitude,a.longitude FROM civic_assets a JOIN asset_types t ON t.id=a.asset_type_id WHERE a.id=${id}::uuid AND a.public AND a.lifecycle_state='ACTIVE' AND a.latitude IS NOT NULL`;
  return asset ? { ...asset, category: ASSET_KINDS[asset.kind] ?? 'OTHER' } : null;
}
