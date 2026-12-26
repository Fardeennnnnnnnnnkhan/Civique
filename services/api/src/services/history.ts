import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { verifyAuditChain } from '../utils/audit';
import type { ScopedUser } from '../utils/scope';
import { adminHistoryIsWhole } from './adminHistory';
import { csvCell } from './officialQueue';

/** The whole history of a city: what happened to problems, people and settings, newest first. Reading is all it can do. */
export const KINDS = ['incident', 'people', 'settings', 'automatic'] as const;
export type Kind = (typeof KINDS)[number];
export type HistoryQuery = { kind: Kind | null; search: string; page: number; limit: number };
export const HISTORY_EXPORT_LIMIT = 10_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** What the parts of Civique write as their name. Everyone else is a person. */
const SYSTEM = Prisma.sql`(a.actor !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' AND a.actor NOT LIKE '%@%' AND a.actor NOT LIKE 'report:%' AND a.actor<>'GUEST')`;

type Line = { source: 'incident' | 'admin'; id: string; at: Date };
/** Both histories as one list of places to look. Without a city only a super admin reads everything. */
async function lines(actor: ScopedUser, { kind, search }: Pick<HistoryQuery, 'kind' | 'search'>) {
  const all = actor.role === UserRole.SUPER_ADMIN;
  const incidentParts = [all ? Prisma.sql`true` : Prisma.sql`i.city_id=${actor.cityId}::uuid`], adminParts = [all ? Prisma.sql`true` : Prisma.sql`e.city_id=${actor.cityId}::uuid`];
  if (kind === 'automatic') incidentParts.push(SYSTEM);
  if (kind === 'incident') incidentParts.push(Prisma.sql`NOT ${SYSTEM}`);
  if (kind === 'people' || kind === 'settings') { incidentParts.push(Prisma.sql`false`); adminParts.push(Prisma.sql`e.area=${kind}`); }
  if (kind === 'incident' || kind === 'automatic') adminParts.push(Prisma.sql`false`);
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    // Citizens are not searchable by name here: the history never tells who reported something.
    const staff = await prisma.user.findMany({ where: { role: { not: UserRole.CITIZEN }, OR: [{ email: { contains: search, mode: 'insensitive' } }, { displayName: { contains: search, mode: 'insensitive' } }] }, select: { id: true, email: true }, take: 200 });
    const ids = staff.map((person) => person.id), names = [...ids, ...staff.flatMap((person) => person.email ?? [])];
    incidentParts.push(Prisma.sql`(i.public_tracking_id ILIKE ${like} OR a.metadata->>'reason' ILIKE ${like} OR a.actor=ANY(${names}::text[]) OR a.metadata->>'workerId'=ANY(${ids}::text[]))`);
    adminParts.push(Prisma.sql`(e.reason ILIKE ${like} OR e.actor_id=ANY(${ids}::uuid[]) OR e.target_id=ANY(${ids}::uuid[]) OR e.details->>'name' ILIKE ${like} OR e.details->>'ward' ILIKE ${like} OR e.details->>'file' ILIKE ${like})`);
  }
  return Prisma.sql`SELECT 'incident' source,a.id,a.timestamp at,a.chain_sequence n FROM audit_logs a JOIN incidents i ON i.id=a.incident_id WHERE ${Prisma.join(incidentParts, ' AND ')}
    UNION ALL SELECT 'admin' source,e.id,e.created_at at,e.sequence n FROM admin_events e WHERE ${Prisma.join(adminParts, ' AND ')}`;
}

type Change = { group: 'type' | 'route' | 'hours' | 'rule' | 'staff' | 'citizens' | 'right'; key: string; part: 'active' | 'aiSuggests' | 'app' | 'email' | null; from: string | number | boolean | null; to: string | number | boolean | null };
export type HistoryEntry = {
  id: string; number: string; kind: Kind; event: string; at: Date; seal: string; sealBefore: string | null;
  who: { type: 'staff' | 'citizen' | 'system' | 'former'; name: string | null; role: UserRole | null };
  about: { type: 'incident' | 'person' | 'settings'; id: string | null; name: string | null };
  /** Only what a reader needs. Paths, places and what citizens wrote stay in the export of the one problem. */
  facts: Partial<Record<'status' | 'previousStatus' | 'category' | 'previousCategory' | 'level' | 'previousLevel' | 'department' | 'worker' | 'ward' | 'role' | 'toldRole' | 'dueAt' | 'until' | 'name' | 'file' | 'fromName' | 'toName' | 'type', string>> & Partial<Record<'confidence' | 'jobs' | 'problems' | 'devices' | 'count' | 'moved' | 'added' | 'removed', number>>;
  changes: Change[]; reason: string | null;
};
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const number = (value: unknown) => (typeof value === 'number' ? value : undefined);
const simple = (value: unknown) => (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : Array.isArray(value) ? value.join(', ') : null);

/** Turns the saved difference of one settings change into single lines. */
function changesOf(action: string, details: Record<string, unknown>, departments: Map<string, string>): Change[] {
  const result: Change[] = [];
  const department = (id: unknown) => (typeof id === 'string' ? departments.get(id) ?? id : null);
  // One line for each right that was given to or taken from a role.
  if (action === 'RIGHTS_CHANGED') for (const [list, to] of [[details.allowed, true], [details.stopped, false]] as const) for (const key of Array.isArray(list) ? list : []) result.push({ group: 'right', key: String(key), part: null, from: !to, to });
  for (const [key, value] of Object.entries(details)) {
    if (!value || typeof value !== 'object' || !('to' in value)) continue;
    const { from, to } = value as { from: unknown; to: unknown };
    const parts = (group: Change['group'], name: string, before: unknown, after: unknown, names: Array<NonNullable<Change['part']>>) => { for (const part of names) if (record(before)[part] !== record(after)[part]) result.push({ group, key: name, part, from: simple(record(before)[part]), to: simple(record(after)[part]) }); };
    if (action === 'TYPES_SAVED') parts('type', key, from, to, ['active', 'aiSuggests']);
    else if (action === 'ROUTING_SAVED') result.push({ group: 'route', key, part: null, from: department(from), to: department(to) });
    else if (action === 'ALERTS_SAVED') for (const row of Object.keys(record(to))) parts(key === 'citizens' ? 'citizens' : 'staff', row, record(from)[row], record(to)[row], ['app', 'email']);
    else if (key === 'hours') { for (const id of Object.keys(record(to))) if (record(from)[id] !== record(to)[id]) result.push({ group: 'hours', key: departments.get(id) ?? id, part: null, from: simple(record(from)[id]), to: simple(record(to)[id]) }); }
    else result.push({ group: 'rule', key, part: null, from: simple(from), to: simple(to) });
  }
  return result;
}

async function read(places: Line[]): Promise<HistoryEntry[]> {
  const idsOf = (source: Line['source']) => places.filter((line) => line.source === source).map((line) => line.id);
  const [logs, events] = await Promise.all([
    prisma.auditLog.findMany({ where: { id: { in: idsOf('incident') } }, include: { incident: { select: { publicTrackingId: true } } } }),
    prisma.adminEvent.findMany({ where: { id: { in: idsOf('admin') } } }),
  ]);
  const people = new Set<string>(), mails = new Set<string>(), wardIds = new Set<string>();
  for (const log of logs) { const meta = record(log.metadata); for (const id of [log.actor, meta.workerId]) if (typeof id === 'string' && UUID.test(id)) people.add(id); if (log.actor.includes('@')) mails.add(log.actor); if (typeof meta.wardId === 'string') wardIds.add(meta.wardId); }
  for (const event of events) for (const id of [event.actorId, event.area === 'people' ? event.targetId : null, record(event.details).nextUserId]) if (typeof id === 'string') people.add(id);
  const [users, departmentRows, wardRows] = await Promise.all([
    prisma.user.findMany({ where: { OR: [{ id: { in: [...people] } }, { email: { in: [...mails] } }] }, select: { id: true, email: true, displayName: true, role: true } }),
    prisma.department.findMany({ select: { id: true, name: true } }), prisma.ward.findMany({ where: { id: { in: [...wardIds] } }, select: { id: true, name: true } }),
  ]);
  const byId = new Map(users.flatMap((user) => [[user.id, user] as const, ...(user.email ? [[user.email, user] as const] : [])])), departments = new Map(departmentRows.map((item) => [item.id, item.name])), wards = new Map(wardRows.map((item) => [item.id, item.name]));
  const staffName = (key: unknown) => { const user = typeof key === 'string' ? byId.get(key) : undefined; return user && user.role !== UserRole.CITIZEN ? user.displayName || user.email?.split('@')[0] : undefined; };
  const whoIs = (actor: string | null): HistoryEntry['who'] => {
    if (!actor || !(UUID.test(actor) || actor.includes('@') || actor.startsWith('report:') || actor === 'GUEST')) return { type: 'system', name: null, role: null };
    if (actor.startsWith('report:') || actor === 'GUEST') return { type: 'citizen', name: null, role: null };
    const user = byId.get(actor);
    if (!user) return { type: 'former', name: null, role: null };
    return user.role === UserRole.CITIZEN ? { type: 'citizen', name: null, role: null } : { type: 'staff', name: staffName(actor) ?? null, role: user.role };
  };
  const entries = new Map<string, HistoryEntry>();
  const clean = (facts: Record<string, unknown>) => Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== null)) as HistoryEntry['facts'];
  for (const log of logs) {
    const meta = record(log.metadata), who = whoIs(log.actor), department = text(meta.departmentId);
    entries.set(log.id, {
      id: log.id, number: String(log.chainSequence), kind: who.type === 'system' ? 'automatic' : 'incident', event: log.eventType, at: log.timestamp, seal: log.currentHash.slice(0, 12), sealBefore: log.previousHash && !/^0+$/.test(log.previousHash) ? log.previousHash.slice(0, 12) : null, who,
      about: { type: 'incident', id: log.incidentId, name: log.incident.publicTrackingId },
      facts: clean({ status: text(meta.newStatus), previousStatus: text(meta.previousStatus), category: UUID.test(String(meta.category)) || who.type === 'citizen' && log.eventType !== 'INCIDENT_CREATED' ? undefined : text(meta.suggestedCategory) ?? text(meta.category), previousCategory: text(meta.previousCategory), level: text(meta.level), previousLevel: text(meta.previousLevel), department: department && departments.get(department), worker: staffName(meta.workerId), ward: typeof meta.wardId === 'string' ? wards.get(meta.wardId) : undefined, toldRole: text(meta.toldRole), dueAt: text(meta.dueAt) ?? text(meta.deadline), until: text(meta.until), name: text(meta.assetName), confidence: number(meta.confidence) }),
      // A citizen's words can name a person or a house. They are in the problem itself, for those who work on it.
      changes: [], reason: who.type === 'citizen' ? null : text(meta.reason)?.replace(/^[A-Z0-9_]+(:.*)?$/, '') || null,
    });
  }
  for (const event of events) {
    const details = record(event.details), after = record(details.after), person = event.area === 'people';
    entries.set(event.id, {
      id: event.id, number: `A${event.sequence}`, kind: person ? 'people' : 'settings', event: event.action, at: event.createdAt, seal: event.currentHash.slice(0, 12), sealBefore: /^0+$/.test(event.previousHash) ? null : event.previousHash.slice(0, 12), who: whoIs(event.actorId),
      about: person ? { type: 'person', id: event.targetId, name: staffName(event.targetId) ?? null } : { type: 'settings', id: null, name: null },
      facts: clean({ role: text(after.role) ?? text(details.role), worker: staffName(details.nextUserId), department: typeof details.departmentId === 'string' ? departments.get(details.departmentId) : undefined, ward: text(details.ward), type: text(details.type), name: text(details.name), fromName: text(details.from), toName: text(details.to), file: text(details.file), jobs: number(details.jobs), problems: number(details.problems), devices: number(details.devices), count: number(details.count), moved: number(details.moved), added: number(details.added), removed: number(details.removed) }),
      changes: changesOf(event.action, details, departments), reason: event.reason,
    });
  }
  return places.flatMap((line) => entries.get(line.id) ?? []);
}

export async function listHistory(actor: ScopedUser, query: HistoryQuery) {
  const where = await lines(actor, query);
  const [places, [{ total }]] = await Promise.all([
    prisma.$queryRaw<Line[]>`SELECT source,id::text id,at FROM (${where}) entries ORDER BY at DESC,source,n DESC LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`,
    prisma.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int total FROM (${where}) entries`,
  ]);
  return { entries: await read(places), pagination: { page: query.page, limit: query.limit, total } };
}

/** The entries of the list as a spreadsheet. Null when there are more than one file should hold. */
export async function historyCsv(actor: ScopedUser, query: Pick<HistoryQuery, 'kind' | 'search'>): Promise<string | null> {
  const where = await lines(actor, query);
  const places = await prisma.$queryRaw<Line[]>`SELECT source,id::text id,at FROM (${where}) entries ORDER BY at DESC,source,n DESC LIMIT ${HISTORY_EXPORT_LIMIT + 1}`;
  if (places.length > HISTORY_EXPORT_LIMIT) return null;
  const rows: string[] = [];
  for (let start = 0; start < places.length; start += 1000) for (const entry of await read(places.slice(start, start + 1000))) {
    const facts = [...Object.entries(entry.facts).map(([key, value]) => `${key}: ${value}`), ...entry.changes.map((change) => `${[change.group, change.key, change.part].filter(Boolean).join(' ')}: ${change.from ?? 'none'} > ${change.to ?? 'none'}`)].join('; ');
    rows.push([entry.number, entry.at.toISOString(), entry.kind, entry.event, entry.about.name ?? entry.about.type, facts, entry.who.name ?? entry.who.type, entry.who.role, entry.reason, entry.seal, entry.sealBefore].map(csvCell).join(','));
  }
  return `\uFEFF${[['Entry', 'Time (UTC)', 'Kind', 'What', 'About', 'Details', 'Who', 'Role', 'Reason', 'Seal', 'Seal of the entry before'].map(csvCell).join(','), ...rows].join('\r\n')}\r\n`;
}

/**
 * Looks at every entry again. Each problem has a chain of its own; people and settings share one.
 * That one is always checked as a whole, because an entry of another city can hold the seal of the one before.
 */
export async function checkHistory(actor: ScopedUser) {
  const scope: Prisma.IncidentWhereInput = actor.role === UserRole.SUPER_ADMIN ? {} : { cityId: actor.cityId ?? '00000000-0000-0000-0000-000000000000' };
  let checked = 0, after: string | undefined;
  const broken = (entry: HistoryEntry | null, about: string | null, elsewhere = false) => ({ valid: false, checked, at: new Date(), firstFailure: { entry, about, elsewhere } });
  for (;;) {
    const incidents = await prisma.incident.findMany({ where: { AND: [scope, after ? { id: { gt: after } } : {}] }, orderBy: { id: 'asc' }, take: 200, select: { id: true, publicTrackingId: true } });
    if (!incidents.length) break;
    const ids = incidents.map((incident) => incident.id);
    // One moment for both reads, so a change that is being written never looks like a missing entry.
    const [heads, logs] = await prisma.$transaction([
      prisma.$queryRaw<Array<{ id: string; headHash: string; headSequence: bigint }>>`SELECT incident_id::text id,head_hash "headHash",head_sequence "headSequence" FROM audit_chain_heads WHERE incident_id=ANY(${ids}::uuid[])`,
      prisma.auditLog.findMany({ where: { incidentId: { in: ids } }, orderBy: { chainSequence: 'asc' } }),
    ], { isolationLevel: 'RepeatableRead' });
    const headOf = new Map(heads.map((head) => [head.id, head])), chains = new Map<string, typeof logs>();
    for (const log of logs) { const chain = chains.get(log.incidentId); if (chain) chain.push(log); else chains.set(log.incidentId, [log]); }
    for (const incident of incidents) {
      const chain = chains.get(incident.id) ?? [], head = headOf.get(incident.id);
      const result = chain.length && !head ? { valid: false, checked: chain.length } : verifyAuditChain(chain, head);
      checked += result.checked;
      if (result.valid) continue;
      const failure = 'firstFailure' in result ? result.firstFailure?.id : undefined;
      return broken(failure && UUID.test(failure) ? (await read([{ source: 'incident', id: failure, at: new Date() }]))[0] ?? null : null, incident.publicTrackingId);
    }
    after = ids.at(-1);
  }
  const admin = await adminHistoryIsWhole(prisma);
  checked += admin.checked;
  if (admin.valid) return { valid: true, checked, at: new Date(), firstFailure: null };
  const event = admin.firstFailure ? await prisma.adminEvent.findUnique({ where: { id: admin.firstFailure }, select: { cityId: true } }) : null;
  const mine = event && (actor.role === UserRole.SUPER_ADMIN || event.cityId === actor.cityId);
  return broken(mine ? (await read([{ source: 'admin', id: admin.firstFailure!, at: new Date() }]))[0] ?? null : null, null, Boolean(admin.firstFailure) && !mine);
}
