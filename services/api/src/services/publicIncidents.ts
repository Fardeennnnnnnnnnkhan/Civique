import { IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { PUBLIC_STATUSES, toPublicIncidentDetail, toPublicIncidentSummary } from '../utils/publicIncident';
import { MIN_PUBLIC_COHORT } from './accountabilityPolicy';
import { BY_OFFICIAL, stageOf, stepsOf } from './citizenReport';

/** Only an official or a field worker brings an incident to these states. */
const AFTER_AN_OFFICIAL: IncidentStatus[] = ['ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLUTION_SUBMITTED', 'AI_VERIFICATION', 'CITIZEN_CONFIRMATION', 'RESOLVED', 'REOPENED', 'DISPUTED'];
/** A guest's report is the only kind with a secret code. */
const fromGuest = { access: { is: { codeHash: { not: null } } } } satisfies Prisma.ReportWhereInput;

/**
 * What anyone may see. A problem that only guests have reported waits until an official has checked it:
 * nobody confirmed who sent it, and a made-up one should not reach the public map.
 */
export const PUBLIC_INCIDENTS: Prisma.IncidentWhereInput = {
  isPublic: true,
  status: { in: PUBLIC_STATUSES },
  OR: [
    { status: { in: AFTER_AN_OFFICIAL } },
    { reports: { none: fromGuest } },
    { reports: { some: { NOT: fromGuest } } },
    { timelineEvents: { some: { eventType: { in: BY_OFFICIAL }, actorRole: { not: UserRole.CITIZEN } } } },
  ],
};

/** Which of these incidents anyone may see now. */
export async function publicIds(ids: string[]): Promise<Set<string>> {
  const rows = ids.length ? await prisma.incident.findMany({ where: { AND: [{ id: { in: [...new Set(ids)] } }, PUBLIC_INCIDENTS] }, select: { id: true } }) : [];
  return new Set(rows.map((row) => row.id));
}

const fields = {
  id: true, publicTrackingId: true, category: true, status: true, priority: true, latitude: true, longitude: true, reportCount: true, slaBreached: true, slaDeadline: true,
  createdAt: true, assignedAt: true, completedAt: true, resolvedAt: true, ward: { select: { id: true, name: true } },
  timelineEvents: { where: { visibility: 'CITIZEN' }, select: { eventType: true, actorRole: true, createdAt: true }, orderBy: { sequence: 'asc' } },
} satisfies Prisma.IncidentSelect;
type Row = Prisma.IncidentGetPayload<{ select: typeof fields }>;

/** The same stage the reporter sees, so the map and a person's own report never disagree. */
function progress(row: Row) {
  const events = row.timelineEvents.map((event) => ({ ...event, reason: null, reportId: null }));
  return { events, stage: stageOf(row, events), updatedAt: events.at(-1)?.createdAt ?? row.resolvedAt ?? row.assignedAt ?? row.createdAt };
}

export async function listIncidents(where: Prisma.IncidentWhereInput, limit: number, cursor?: string) {
  const found = await prisma.incident.findMany({ where, select: fields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
  const rows = found.slice(0, limit), hasMore = found.length > limit;
  return { rows, incidents: rows.map((row) => { const { stage, updatedAt } = progress(row); return { ...toPublicIncidentSummary(row), stage, updatedAt }; }), pagination: { limit, hasMore, nextCursor: hasMore ? rows[rows.length - 1].id : null } };
}

export async function oneIncident(where: Prisma.IncidentWhereInput) {
  const row = await prisma.incident.findFirst({ where, select: fields });
  if (!row) return null;
  const { events, stage, updatedAt } = progress(row);
  const confirmation = stage === 'fixed' ? events.filter((event) => event.eventType === 'CITIZEN_CONFIRMED').at(-1) : undefined;
  return {
    ...toPublicIncidentDetail(row), stage, updatedAt, lastUpdatedAt: updatedAt,
    steps: stepsOf(stage, row.createdAt, events),
    /** Who closed it: a person who reported it, or an official after nobody answered. */
    fixedBy: stage !== 'fixed' ? null : confirmation?.actorRole === UserRole.CITIZEN ? 'reporter' as const : 'official' as const,
  };
}

const DAYS = 30;
/** Counts for the landing page. `recent` is null until there are enough problems for the figures to be fair. */
export async function publicSummary(now = new Date()) {
  const from = new Date(now.getTime() - DAYS * 86_400_000);
  const [open, reported, fixed] = await Promise.all([
    prisma.incident.count({ where: { AND: [PUBLIC_INCIDENTS, { status: { not: 'RESOLVED' } }] } }),
    prisma.incident.count({ where: { AND: [PUBLIC_INCIDENTS, { createdAt: { gte: from } }] } }),
    prisma.incident.findMany({ where: { AND: [PUBLIC_INCIDENTS, { status: 'RESOLVED', resolvedAt: { gte: from } }] }, select: { createdAt: true, resolvedAt: true } }),
  ]);
  const hours = fixed.map((row) => (row.resolvedAt!.getTime() - row.createdAt.getTime()) / 3_600_000).sort((a, b) => a - b);
  const enough = reported >= MIN_PUBLIC_COHORT && fixed.length >= MIN_PUBLIC_COHORT;
  return { open, recent: enough ? { days: DAYS, reported, fixed: fixed.length, medianHours: Math.max(1, Math.round(hours[Math.floor((hours.length - 1) / 2)])) } : null };
}
