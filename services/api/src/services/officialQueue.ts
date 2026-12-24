import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { CLOSED_STATUSES } from '../utils/duplicate';
import { incidentScope } from '../utils/scope';
import { CLOCK_RUNS } from './deadlines';
import type { ScopedUser } from '../utils/scope';

/** Work counts as "at risk" from four hours before its deadline until it is closed. */
export const RISK_HOURS = 4;
export const EXPORT_LIMIT = 5000;
export const QUEUE_VIEWS = ['all', 'triage', 'unassigned', 'risk', 'verify', 'closed'] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];
export const QUEUE_SORTS = ['created', 'title', 'status', 'priority', 'deadline', 'reports', 'worker'] as const;
export type QueueSort = (typeof QUEUE_SORTS)[number];

/** The words the AI service may answer about a photo. A report without one of them was not judged, and is never shown as real. */
const PHOTO_CHECKS = { real: ['REAL', 'LIKELY_REAL', 'LIKELY_AUTHENTIC'], doubt: ['SUSPICIOUS', 'LIKELY_SYNTHETIC'] } as const;
export type PhotoCheck = keyof typeof PHOTO_CHECKS | 'none';
export const photoCheckOf = (result: unknown): PhotoCheck => {
  const verdict = (result as { authenticity?: { verdict?: string } } | null)?.authenticity?.verdict ?? '';
  return (Object.keys(PHOTO_CHECKS) as Array<keyof typeof PHOTO_CHECKS>).find((key) => (PHOTO_CHECKS[key] as readonly string[]).includes(verdict)) ?? 'none';
};
const judged = (verdicts: readonly string[]): Prisma.IncidentWhereInput => ({ reports: { some: { aiAnalyses: { some: { OR: verdicts.map((equals) => ({ result: { path: ['authenticity', 'verdict'], equals } })) } } } } });

export function viewFilter(view: QueueView, now = new Date()): Prisma.IncidentWhereInput {
  const open: Prisma.IncidentWhereInput = { status: { notIn: CLOSED_STATUSES } };
  return ({
    all: open,
    triage: { status: { in: ['REPORTED', 'AI_REVIEW', 'OPEN'] } },
    unassigned: { ...open, assignedTo: null },
    risk: { status: { in: CLOCK_RUNS }, slaDeadline: { lte: new Date(now.getTime() + RISK_HOURS * 3_600_000) } },
    verify: { status: { in: ['RESOLUTION_SUBMITTED', 'AI_VERIFICATION'] } },
    closed: { status: { in: CLOSED_STATUSES } },
  } satisfies Record<QueueView, Prisma.IncidentWhereInput>)[view];
}

export type QueueQuery = { view?: QueueView; search: string; status?: IncidentStatus; priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; category?: string; photo?: PhotoCheck; sort: QueueSort; descending: boolean; page: number; limit: number };

/** Reads the request, or says which filter is wrong. An unknown filter is refused: ignoring it would show more than was asked for. */
export function parseQueueQuery(query: Record<string, unknown>): QueueQuery | { invalid: string } {
  const text = (key: string) => (typeof query[key] === 'string' ? (query[key] as string).trim() : '');
  const whole = (key: string, fallback: number, max: number) => Math.min(Math.max(Math.trunc(Number(text(key))) || fallback, 1), max);
  const allowed: Record<string, readonly string[]> = { view: QUEUE_VIEWS, status: Object.values(IncidentStatus), priority: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], photo: ['real', 'doubt', 'none'], sort: QUEUE_SORTS, direction: ['asc', 'desc'] };
  const invalid = Object.keys(allowed).find((key) => text(key) && !allowed[key].includes(text(key)));
  if (invalid) return { invalid };
  if (text('search').length > 200) return { invalid: 'search' };
  const sort = (text('sort') || 'created') as QueueSort;
  return {
    // Without a view every status counts, as the search in the top bar needs.
    view: (text('view') || undefined) as QueueView | undefined, search: text('search'), status: (text('status') || undefined) as QueueQuery['status'],
    priority: (text('priority') || undefined) as QueueQuery['priority'], category: text('category').toUpperCase() || undefined, photo: (text('photo') || undefined) as PhotoCheck | undefined,
    sort, descending: text('direction') ? text('direction') === 'desc' : sort === 'created', page: whole('page', 1, 100_000), limit: whole('limit', 10, 100),
  };
}

const sameCategory = (category: string) => (/^OTHERS?$/.test(category) ? { in: ['OTHER', 'OTHERS'] } : category);

/** Always starts from the official's own area. Filters can only make the result smaller. */
export function queueFilter(actor: ScopedUser, query: Omit<QueueQuery, 'sort' | 'descending' | 'page' | 'limit'>, now = new Date()): Prisma.IncidentWhereInput {
  const contains = { contains: query.search, mode: 'insensitive' as const };
  const isId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.search);
  return { AND: [
    incidentScope(actor),
    query.view ? viewFilter(query.view, now) : {},
    query.status ? { status: query.status } : {},
    query.priority ? { priority: query.priority } : {},
    query.category ? { category: sameCategory(query.category) } : {},
    query.photo === 'none' ? { NOT: judged([...PHOTO_CHECKS.real, ...PHOTO_CHECKS.doubt]) } : query.photo ? judged(PHOTO_CHECKS[query.photo]) : {},
    query.search ? { OR: [
      { publicTrackingId: contains }, { category: contains }, { ward: { is: { name: contains } } },
      { reports: { some: { OR: [{ title: contains }, { description: contains }, { landmark: contains }, { access: { is: { trackingNumber: contains } } }, ...(isId ? [{ id: query.search }] : [])] } } },
      ...(isId ? [{ id: query.search }] : []),
    ] } : {},
  ] };
}

const rowFields = {
  id: true, publicTrackingId: true, category: true, status: true, priority: true, reportCount: true, slaDeadline: true, deadlinePausedAt: true, createdAt: true, departmentId: true, assignedTo: true,
  ward: { select: { id: true, name: true } }, assignee: { select: { email: true } }, reports: { select: { title: true }, orderBy: { createdAt: 'asc' }, take: 1 },
} satisfies Prisma.IncidentSelect;
const toRow = ({ reports, assignee, ...incident }: Prisma.IncidentGetPayload<{ select: typeof rowFields }>) => ({ ...incident, title: reports[0]?.title ?? null, assigneeEmail: assignee?.email ?? null });

export async function queueRows(where: Prisma.IncidentWhereInput, { sort, descending, page, limit }: Pick<QueueQuery, 'sort' | 'descending' | 'page' | 'limit'>) {
  const skip = (page - 1) * limit;
  if (sort === 'title') {
    // The title belongs to the first report, which the query builder cannot sort by.
    const ids = (await prisma.incident.findMany({ where, select: { id: true } })).map((row) => row.id);
    const order = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT i.id FROM incidents i LEFT JOIN LATERAL (SELECT title FROM reports WHERE incident_id=i.id ORDER BY created_at LIMIT 1) r ON true
      WHERE i.id=ANY(${ids}::uuid[]) ORDER BY LOWER(COALESCE(r.title,i.category)) ${descending ? Prisma.sql`DESC` : Prisma.sql`ASC`},i.id LIMIT ${limit} OFFSET ${skip}`;
    const found = new Map((await prisma.incident.findMany({ where: { id: { in: order.map((row) => row.id) } }, select: rowFields })).map((row) => [row.id, row]));
    return order.flatMap((row) => found.get(row.id) ?? []).map(toRow);
  }
  const way = descending ? 'desc' as const : 'asc' as const;
  const orders: Record<Exclude<QueueSort, 'title'>, Prisma.IncidentOrderByWithRelationInput> = {
    created: { createdAt: way }, status: { status: way }, deadline: { slaDeadline: { sort: way, nulls: 'last' } }, reports: { reportCount: way }, worker: { assignee: { email: way } },
    // Ascending starts with the most urgent, as the list has always done.
    priority: { priority: descending ? 'asc' : 'desc' },
  };
  return (await prisma.incident.findMany({ where, select: rowFields, orderBy: [orders[sort], { createdAt: 'desc' }, { id: 'desc' }], take: limit, skip })).map(toRow);
}

/** How many problems each saved view holds, without the other filters. */
export async function viewCounts(actor: ScopedUser, now = new Date()): Promise<Record<QueueView, number>> {
  const counts = await Promise.all(QUEUE_VIEWS.map((view) => prisma.incident.count({ where: { AND: [incidentScope(actor), viewFilter(view, now)] } })));
  return Object.fromEntries(QUEUE_VIEWS.map((view, index) => [view, counts[index]])) as Record<QueueView, number>;
}

/** What the filters of a view can offer: its types, and how many problems have each photo check. */
export async function viewFacts(actor: ScopedUser, view: QueueView, now = new Date()) {
  const where = queueFilter(actor, { view, search: '' }, now);
  const photos = (photo: 'real' | 'doubt' | 'none') => prisma.incident.count({ where: queueFilter(actor, { view, search: '', photo }, now) });
  const [types, real, doubt, none, sum] = await Promise.all([
    prisma.incident.groupBy({ by: ['category'], where }),
    photos('real'), photos('doubt'), photos('none'),
    prisma.incident.aggregate({ where, _sum: { reportCount: true } }),
  ]);
  return { categories: [...new Set(types.map(({ category }) => (category === 'OTHER' ? 'OTHERS' : category)))].sort(), photos: { real, doubt, none }, reports: sum._sum.reportCount ?? 0 };
}

/** Everything the dashboard shows, counted in the database. */
export async function officialOverview(actor: ScopedUser, now = new Date()) {
  const scope = incidentScope(actor);
  const within = (...parts: Prisma.IncidentWhereInput[]) => ({ AND: [scope, ...parts] });
  const [views, criticalUnassigned, overdue, oldestTriage, oldestEvidence, due, types] = await Promise.all([
    viewCounts(actor, now),
    prisma.incident.count({ where: within(viewFilter('unassigned', now), { priority: 'CRITICAL' }) }),
    prisma.incident.count({ where: within({ status: { in: CLOCK_RUNS } }, { slaDeadline: { lt: now } }) }),
    prisma.incident.findFirst({ where: within(viewFilter('triage', now)), orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.incident.findFirst({ where: within(viewFilter('verify', now), { completedAt: { not: null } }), orderBy: { completedAt: 'asc' }, select: { completedAt: true } }),
    queueRows(within(viewFilter('risk', now)), { sort: 'deadline', descending: false, page: 1, limit: 6 }),
    prisma.incident.groupBy({ by: ['category'], where: within(viewFilter('all', now)), _count: { _all: true } }),
  ]);
  const byType = new Map<string, number>();
  for (const type of types) { const key = type.category === 'OTHER' ? 'OTHERS' : type.category; byType.set(key, (byType.get(key) ?? 0) + type._count._all); }
  return { area: await areaOf(actor), views, criticalUnassigned, overdue, oldestTriageAt: oldestTriage?.createdAt ?? null, oldestEvidenceAt: oldestEvidence?.completedAt ?? null, due, byType: [...byType].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count) };
}

/** The name of the area `incidentScope` allows, or null when nothing is assigned. */
export async function areaOf(actor: ScopedUser): Promise<{ type: 'all' | 'ward' | 'zone' | 'department' | 'city'; name: string } | null> {
  const select = { name: true };
  const named = async (type: 'ward' | 'zone' | 'department' | 'city', found: Promise<{ name: string } | null> | null) => { const row = await found; return row && { type, name: row.name }; };
  switch (actor.role) {
    case 'SUPER_ADMIN': return { type: 'all', name: '' };
    case 'WARD_OFFICER': return named('ward', actor.wardId ? prisma.ward.findUnique({ where: { id: actor.wardId }, select }) : null);
    case 'ZONAL_OFFICER': return named('zone', actor.zoneId ? prisma.zone.findUnique({ where: { id: actor.zoneId }, select }) : null);
    case 'DEPARTMENT_HEAD': return named('department', actor.departmentId ? prisma.department.findUnique({ where: { id: actor.departmentId }, select }) : null);
    case 'CITY_ADMIN':
    case 'COMMISSIONER': return named('city', actor.cityId ? prisma.city.findUnique({ where: { id: actor.cityId }, select }) : null);
    default: return null;
  }
}

/** One spreadsheet cell. Citizens write the titles, so text that a spreadsheet would run as a formula is made plain. */
export const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value).replace(/[\r\n]+/g, ' ');
  return `"${(/^[=+\-@\t]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
export async function queueCsv(where: Prisma.IncidentWhereInput, query: Pick<QueueQuery, 'sort' | 'descending'>) {
  const rows = await queueRows(where, { ...query, page: 1, limit: EXPORT_LIMIT });
  const lines = rows.map((row) => [row.publicTrackingId, row.title, row.category, row.status, row.priority, row.ward?.name, row.slaDeadline?.toISOString(), row.reportCount, row.assigneeEmail?.split('@')[0], row.createdAt.toISOString()]);
  // The mark at the start tells spreadsheet programs that the file can hold Hindi.
  return `\uFEFF${[['Tracking number', 'Problem', 'Type', 'Status', 'Priority', 'Ward', 'Deadline (UTC)', 'Reports', 'Field worker', 'First reported (UTC)'], ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
