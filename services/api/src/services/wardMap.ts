import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { clearGeofenceCache, isPointInGeometry } from '../utils/geofence';
import { recordAdminEvent } from './adminHistory';
import { canonicalChecksum, isSupportedGeometry, validateWardInputs } from './geographyImport';
import type { GeographyGeometry, GeographyWardInput } from './geographyImport';
import type { Actor } from './people';
import { assignLeastLoadedWardOfficer } from './triageAssignment';
import { emitLifecycle } from './workflowEvents';

export const UNDO_DAYS = 30;
const DONE: IncidentStatus[] = ['RESOLVED', 'REJECTED', 'DUPLICATE'];
const fail = (code: string, message: string, details?: string[]) => Object.assign(new Error(message), { code, details });
const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
/** The names that city data uses for a ward's number, name and zone. */
const NUMBER = ['sourcewardcode', 'ward_no', 'ward_number', 'wardno', 'number', 'sourceCode'], NAME = ['ward_lgd_name', 'ward_name', 'wardname', 'name'], ZONE = ['zone_name', 'zonename', 'zone', 'zoneName'];
const first = (props: Record<string, unknown>, keys: string[]) => { const lower = new Map(Object.entries(props).map(([key, value]) => [key.toLowerCase(), value])); for (const key of keys) { const value = clean(lower.get(key.toLowerCase())); if (value) return value; } return ''; };

type Current = { id: string; datasetId: string | null; sourceCode: string | null; name: string; active: boolean; zoneId: string; boundary: Prisma.JsonValue; zone: { name: string } };
const wardsOf = (db: Prisma.TransactionClient | typeof prisma, cityId: string): Promise<Current[]> => db.ward.findMany({ where: { zone: { cityId } }, select: { id: true, datasetId: true, sourceCode: true, name: true, active: true, zoneId: true, boundary: true, zone: { select: { name: true } } } });

/** Reads a GeoJSON file, or the older `{ wards: [...] }` form. A ward without a zone keeps the zone it has today. */
function read(file: unknown, current: Current[]): GeographyWardInput[] {
  const root = file as { features?: unknown; wards?: unknown } | null;
  const zones = new Map(current.map((ward) => [ward.sourceCode ?? '', ward.zone.name]));
  const rows = Array.isArray(root?.features) ? root.features.map((feature) => { const { properties, geometry } = (feature ?? {}) as { properties?: Record<string, unknown>; geometry?: unknown }; return { props: properties ?? {}, boundary: geometry }; })
    : Array.isArray(root?.wards) ? root.wards.map((ward) => ({ props: (ward ?? {}) as Record<string, unknown>, boundary: (ward as { boundary?: unknown } | null)?.boundary })) : null;
  if (!rows?.length) throw fail('INVALID_FILE', 'This is not a ward map. Choose a GeoJSON file with one shape per ward.');
  if (rows.length > 1000) throw fail('INVALID_FILE', 'This file has more than 1000 shapes.');
  const wards = rows.map(({ props, boundary }) => { const sourceCode = first(props, NUMBER); return { sourceCode, name: first(props, NAME), zoneName: first(props, ZONE) || zones.get(sourceCode) || '', boundary: boundary as GeographyGeometry }; });
  const errors = [...validateWardInputs(wards), ...wards.flatMap((ward, index) => (isSupportedGeometry(ward.boundary) && !ringsAreGood(ward.boundary) ? [`wards[${index}].boundary is not a closed shape`] : []))];
  if (errors.length) throw fail('INVALID_FILE', 'Some wards in this file have no number, name, zone or closed border.', errors.slice(0, 20).map(plain));
  return wards;
}
/** "wards[0].zoneName is required" is for programs. People read which shape it is and what is missing. */
function plain(error: string) {
  const [, index, field, rest] = /^wards\[(\d+)\]\.(\w+) (.*)$/.exec(error) ?? [];
  if (!index) return error;
  const what = field === 'boundary' ? 'has no closed border' : /duplicated/.test(rest) ? 'has the same number as another ward' : `has no ${{ sourceCode: 'number', name: 'name', zoneName: 'zone' }[field] ?? field}`;
  return `Shape ${Number(index) + 1} ${what}`;
}
type Ring = Array<[number, number]>;
const polygonsOf = (shape: GeographyGeometry) => (shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates) as Ring[][];
function ringsAreGood(shape: GeographyGeometry): boolean {
  const polygons = polygonsOf(shape);
  return polygons.length > 0 && polygons.every((rings) => Array.isArray(rings) && rings.length > 0 && rings.every((ring) => Array.isArray(ring) && ring.length >= 4 && ring.every((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90) && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1]));
}
const boxOf = (shape: GeographyGeometry) => { let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity]; for (const rings of polygonsOf(shape)) for (const [x, y] of rings[0]) { west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, y); north = Math.max(north, y); } return { west, south, east, north }; };
/** Finds the wards at a point quickly: most are ruled out by their box. */
const finder = <T extends { boundary: unknown }>(wards: T[]) => { const boxed = wards.map((ward) => ({ ward, shape: ward.boundary as GeographyGeometry, box: boxOf(ward.boundary as GeographyGeometry) })); return (lat: number, lng: number) => boxed.filter(({ box, shape }) => lng >= box.west && lng <= box.east && lat >= box.south && lat <= box.north && isPointInGeometry(lat, lng, shape)).map(({ ward }) => ward); };

export type MapCheck = { checksum: string; wards: number; same: number; moved: string[]; added: string[]; removed: string[]; renamed: Array<{ from: string; to: string }>; points: number; uncovered: number; doubled: number; problems: number; outside: number; officers: number };
/** What would change, without changing anything. Gaps and overlaps are looked for on a grid over the city. */
async function compare(db: Prisma.TransactionClient | typeof prisma, cityId: string, wards: GeographyWardInput[]) {
  const all = await wardsOf(db, cityId), current = all.filter((ward) => ward.active);
  const byNumber = new Map(current.map((ward) => [ward.sourceCode ?? '', ward]));
  const same: string[] = [], moved: string[] = [], added: string[] = [], renamed: Array<{ from: string; to: string }> = [];
  for (const ward of wards) {
    const old = byNumber.get(ward.sourceCode);
    if (!old) { added.push(ward.name); continue; }
    if (old.name !== ward.name) renamed.push({ from: old.name, to: ward.name });
    if (canonicalChecksum((old.boundary as unknown as GeographyGeometry).coordinates) === canonicalChecksum(ward.boundary.coordinates)) same.push(ward.name); else moved.push(ward.name);
  }
  const numbers = new Set(wards.map((ward) => ward.sourceCode)), removed = current.filter((ward) => !numbers.has(ward.sourceCode ?? ''));
  const before = finder(current), after = finder(wards), boxes = [...current, ...wards].map((ward) => boxOf(ward.boundary as unknown as GeographyGeometry));
  const box = { west: Math.min(...boxes.map((item) => item.west)), east: Math.max(...boxes.map((item) => item.east)), south: Math.min(...boxes.map((item) => item.south)), north: Math.max(...boxes.map((item) => item.north)) };
  const GRID = 90; let points = 0, uncovered = 0, doubled = 0;
  for (let x = 0; x < GRID; x += 1) for (let y = 0; y < GRID; y += 1) {
    const lng = box.west + ((x + 0.5) / GRID) * (box.east - box.west), lat = box.south + ((y + 0.5) / GRID) * (box.north - box.south);
    const now = after(lat, lng).length, was = before(lat, lng).length;
    if (!now && !was) continue;
    points += 1;
    if (!now) uncovered += 1;
    if (now > 1) doubled += 1;
  }
  const open = await db.incident.findMany({ where: { cityId, status: { notIn: DONE } }, select: { id: true, latitude: true, longitude: true, wardId: true, ward: { select: { sourceCode: true } } } });
  const changes = open.map((incident) => ({ incident, to: after(incident.latitude, incident.longitude)[0]?.sourceCode ?? null })).filter(({ incident, to }) => to !== (incident.ward?.sourceCode ?? null));
  const officers = await db.user.count({ where: { wardId: { in: removed.map((ward) => ward.id) }, active: true } });
  const check: MapCheck = { checksum: canonicalChecksum({ cityId, wards }), wards: wards.length, same: same.length, moved, added, removed: removed.map((ward) => ward.name), renamed, points, uncovered, doubled, problems: changes.filter(({ to }) => to).length, outside: changes.filter(({ to }) => !to).length, officers };
  return { check, all, removed, changes };
}

export async function checkWardMap(cityId: string, file: unknown): Promise<MapCheck> {
  return (await compare(prisma, cityId, read(file, await wardsOf(prisma, cityId)))).check;
}

type Snapshot = Array<{ id: string; datasetId?: string | null; name: string; active: boolean; zoneId: string; sourceCode: string | null; boundary: Prisma.JsonValue }>;
/** Open problems follow the new borders, and their new officers are told. */
async function moveProblems(tx: Prisma.TransactionClient, actor: Actor, cityId: string, reason: string, datasetId: string) {
  const wards = (await wardsOf(tx, cityId)).filter((ward) => ward.active), at = finder(wards);
  const open = await tx.incident.findMany({ where: { cityId, status: { notIn: DONE } }, select: { id: true, latitude: true, longitude: true, wardId: true, status: true, publicTrackingId: true } });
  let count = 0;
  for (const incident of open) {
    const ward = at(incident.latitude, incident.longitude)[0];
    // A problem that lies in no ward any more keeps its old one, so somebody stays responsible.
    if (!ward || ward.id === incident.wardId) continue;
    await tx.incident.update({ where: { id: incident.id }, data: { wardId: ward.id, zoneId: ward.zoneId } });
    const { officerId } = await assignLeastLoadedWardOfficer(tx, { incidentId: incident.id, wardId: ward.id, assignedById: actor.id });
    await logIncidentChange(tx, incident.id, 'WARD_CHANGED', actor.id, { previousWardId: incident.wardId, wardId: ward.id, reason, datasetId });
    await emitLifecycle(tx, { incidentId: incident.id, eventType: 'WARD_CHANGED', state: incident.status, actorId: actor.id, actorRole: actor.role, actorLabel: 'City admin', visibility: 'OFFICIAL', metadata: { wardName: ward.name }, ...(officerId ? { recipients: [officerId] } : {}), correlationId: `ward-changed:${datasetId}:${incident.id}` });
    count += 1;
  }
  return count;
}

export async function replaceWardMap(actor: Actor, cityId: string, file: unknown, name: string, checksum: string) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ward-map:${cityId}`}))`;
    const wards = read(file, await wardsOf(tx, cityId));
    const { check, all, removed } = await compare(tx, cityId, wards);
    // The person agreed to one comparison. If the file or the map changed since, they look again.
    if (check.checksum !== checksum) throw fail('CHANGED', 'The file is not the one you checked. Look at the changes again.');
    if (!check.moved.length && !check.added.length && !check.removed.length && !check.renamed.length) throw fail('INVALID_STATE', 'This map is the same as the one in use.');
    const before: Snapshot = all.map(({ id, datasetId, name: wardName, active, zoneId, sourceCode, boundary }) => ({ id, datasetId, name: wardName, active, zoneId, sourceCode, boundary }));
    // The first map of a city was loaded without naming the city. It stays in the list of maps once its wards belong to the new one.
    await tx.geographyDataset.updateMany({ where: { cityId: null, id: { in: all.flatMap((ward) => ward.datasetId ?? []) } }, data: { cityId } });
    const dataset = await tx.geographyDataset.create({ data: { source: name.slice(0, 200) || 'Ward map', version: new Date().toISOString(), checksum: `${checksum}:${Date.now()}`, status: 'ACTIVE', importedAt: new Date(), cityId, ...(before.length ? { before: before as unknown as Prisma.InputJsonValue } : {}) } });
    const byNumber = new Map(all.map((ward) => [ward.sourceCode ?? '', ward]));
    // Names are unique inside a zone. Two wards that swap names would block each other without this first step.
    for (const ward of removed) await tx.ward.update({ where: { id: ward.id }, data: { active: false, name: `${ward.name} (until ${new Date().toISOString().slice(0, 10)} ${ward.id.slice(0, 4)})` } });
    for (const ward of wards) { const old = byNumber.get(ward.sourceCode); if (old && old.name !== ward.name) await tx.ward.update({ where: { id: old.id }, data: { name: `~${old.id}` } }); }
    for (const ward of wards) {
      const zone = await tx.zone.upsert({ where: { name_cityId: { name: ward.zoneName, cityId } }, update: {}, create: { name: ward.zoneName, cityId } });
      const data = { name: ward.name, zoneId: zone.id, boundary: ward.boundary as unknown as Prisma.InputJsonValue, datasetId: dataset.id, active: true };
      const old = byNumber.get(ward.sourceCode);
      if (old) await tx.ward.update({ where: { id: old.id }, data }); else await tx.ward.create({ data: { ...data, sourceCode: ward.sourceCode, idempotencyKey: `${dataset.id}:${ward.sourceCode}` } });
    }
    const problems = await moveProblems(tx, actor, cityId, 'The ward map was replaced', dataset.id);
    await recordAdminEvent(tx, { cityId, area: 'settings', action: 'WARD_MAP_REPLACED', actorId: actor.id, actorRole: actor.role, targetId: dataset.id, details: { file: dataset.source, wards: check.wards, moved: check.moved.length, added: check.added.length, removed: check.removed.length, problems } });
    return { datasetId: dataset.id, problems };
  }, { maxWait: 15_000, timeout: 120_000 });
  clearGeofenceCache();
  return result;
}

/** Goes back to the map from before the last replacement. */
export async function undoWardMap(actor: Actor, cityId: string) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ward-map:${cityId}`}))`;
    const last = await tx.geographyDataset.findFirst({ where: { cityId, undoneAt: null, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' } });
    if (!last?.before || last.createdAt < new Date(Date.now() - UNDO_DAYS * 86_400_000)) throw fail('INVALID_STATE', `There is no replacement from the last ${UNDO_DAYS} days to undo.`);
    const before = last.before as unknown as Snapshot, known = new Set(before.map((ward) => ward.id));
    const now = await wardsOf(tx, cityId);
    for (const ward of now) await tx.ward.update({ where: { id: ward.id }, data: { name: `~${ward.id}` } });
    for (const { id, datasetId, name, active, zoneId, sourceCode, boundary } of before) await tx.ward.update({ where: { id }, data: { datasetId, name, active, zoneId, sourceCode, boundary: boundary as Prisma.InputJsonValue } });
    for (const ward of now) if (!known.has(ward.id)) await tx.ward.update({ where: { id: ward.id }, data: { active: false, name: `${ward.name} (undone ${ward.id.slice(0, 4)})` } });
    await tx.geographyDataset.update({ where: { id: last.id }, data: { undoneAt: new Date() } });
    const problems = await moveProblems(tx, actor, cityId, 'The ward map was put back', `${last.id}:undo`);
    await recordAdminEvent(tx, { cityId, area: 'settings', action: 'WARD_MAP_UNDONE', actorId: actor.id, actorRole: actor.role, targetId: last.id, details: { problems } });
    return { problems };
  }, { maxWait: 15_000, timeout: 120_000 });
  clearGeofenceCache();
  return result;
}
