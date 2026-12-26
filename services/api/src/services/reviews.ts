import { can } from './rbac';
import crypto from 'crypto';
import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { CLOSED_STATUSES, OFFICIAL_LINK_METERS, canLinkTo } from '../utils/duplicate';
import { incidentScope, incidentScopeSql } from '../utils/scope';
import { createSignedMediaUrl } from '../utils/supabase';
import { duplicateDistanceMeters, scoreDuplicateCandidate } from './duplicateIntelligence';
import { isValidIncidentTransition } from './incidentTransitions';
import { canReadIncident, canTriage } from './policies';
import type { PolicyActor } from './policies';
import { persistIncidentPriority } from './priorityEngine';
import { emitLifecycle } from './workflowEvents';

/**
 * Review tasks are read from the state of the incidents, so a task exists exactly as long as its question is open.
 * type: is the type right? · repair: is the repair good enough? · again: it was opened again · timeout: nobody answered · same: is it a duplicate?
 */
export const TASK_TYPES = ['type', 'same', 'repair', 'again', 'timeout'] as const;
export type TaskType = (typeof TASK_TYPES)[number];
/** Pairs this close are put to an official unasked. By hand they may compare up to OFFICIAL_LINK_METERS. */
export const ASK_WITHIN_METERS = 150;
const VERY_LIKELY = 0.6;
const EARLY: IncidentStatus[] = ['REPORTED', 'AI_REVIEW', 'OPEN'];
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

type Pair = { sourceId: string; targetId: string; meters: number };
const LAT_METERS = 111_320;

/**
 * Pairs of problems that may be the same one, both inside the actor's area. The source is the one that can still be joined:
 * the newer of two that nobody has started on, or the untouched one when work on the other has begun.
 */
async function possiblePairs(actor: PolicyActor): Promise<Pair[]> {
  // Joining on a strip of latitude keeps this a hash join, instead of comparing every problem with every other.
  const strip = Prisma.raw(String(ASK_WITHIN_METERS / LAT_METERS));
  return prisma.$queryRaw<Pair[]>`
    SELECT * FROM (
      SELECT s.id "sourceId",t.id "targetId",
        6371000*2*ASIN(SQRT(POWER(SIN(RADIANS(t.latitude-s.latitude)/2),2)+COS(RADIANS(s.latitude))*COS(RADIANS(t.latitude))*POWER(SIN(RADIANS(t.longitude-s.longitude)/2),2)))::float8 meters
      FROM incidents s CROSS JOIN (VALUES (-1),(0),(1)) near(step)
      JOIN incidents t ON t.city_id=s.city_id AND REPLACE(t.category,'OTHERS','OTHER')=REPLACE(s.category,'OTHERS','OTHER')
        AND FLOOR(t.latitude/${strip})=FLOOR(s.latitude/${strip})+near.step
      WHERE s.status=ANY(${EARLY}::"IncidentStatus"[]) AND t.id<>s.id AND t.status<>ALL(${CLOSED_STATUSES}::"IncidentStatus"[])
        AND (t.status<>ALL(${EARLY}::"IncidentStatus"[]) OR (t.created_at,t.id)<(s.created_at,s.id))
        AND ${incidentScopeSql(actor, 's')} AND ${incidentScopeSql(actor, 't')}
        AND NOT EXISTS (SELECT 1 FROM duplicate_decisions d WHERE d.decision='NOT_DUPLICATE' AND ((d.source_incident_id=s.id AND d.incident_id=t.id) OR (d.source_incident_id=t.id AND d.incident_id=s.id)))
    ) pairs WHERE meters<=${ASK_WITHIN_METERS} ORDER BY meters`;
}

type Task = { type: TaskType; incidentId: string; ownerId: string | null; dueAt: Date | null; since: Date; matches?: number; meters?: number };

async function openTasks(actor: PolicyActor, now: Date): Promise<Task[]> {
  const [incidents, pairs] = await Promise.all([
    prisma.incident.findMany({
      where: { AND: [incidentScope(actor), { OR: [{ status: { in: ['AI_REVIEW', 'AI_VERIFICATION', 'REOPENED'] } }, { status: 'CITIZEN_CONFIRMATION', citizenConfirmationDeadline: { lte: now } }] }] },
      select: { id: true, status: true, triageOwnerId: true, slaDeadline: true, createdAt: true, citizenConfirmationDeadline: true, completedAt: true, resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, take: 1, select: { id: true, verificationStatus: true } } },
    }),
    possiblePairs(actor),
  ]);
  // While the automatic check of a repair is still running there is no question for a person yet.
  const pending = incidents.flatMap((row) => (row.status === 'AI_VERIFICATION' && row.resolutionSubmissions[0]?.verificationStatus === 'PENDING' ? [`resolution-verification:${row.resolutionSubmissions[0].id}`] : []));
  const running = new Set((pending.length ? await prisma.job.findMany({ where: { idempotencyKey: { in: pending }, status: { in: ['QUEUED', 'RUNNING', 'RETRY_WAIT'] } }, select: { idempotencyKey: true } }) : []).map((job) => job.idempotencyKey));
  const types: Partial<Record<IncidentStatus, TaskType>> = { AI_REVIEW: 'type', AI_VERIFICATION: 'repair', REOPENED: 'again', CITIZEN_CONFIRMATION: 'timeout' };
  const tasks: Task[] = incidents.filter((row) => !running.has(`resolution-verification:${row.resolutionSubmissions[0]?.id}`)).map((row) => ({
    type: types[row.status]!, incidentId: row.id, ownerId: row.triageOwnerId, since: row.createdAt,
    dueAt: row.status === 'CITIZEN_CONFIRMATION' ? row.citizenConfirmationDeadline : row.slaDeadline,
  }));
  const bySource = new Map<string, Pair[]>();
  for (const pair of pairs) bySource.set(pair.sourceId, [...(bySource.get(pair.sourceId) ?? []), pair]);
  const sources = await prisma.incident.findMany({ where: { id: { in: [...bySource.keys()] } }, select: { id: true, triageOwnerId: true, slaDeadline: true, createdAt: true } });
  for (const row of sources) {
    const matches = bySource.get(row.id)!;
    tasks.push({ type: 'same', incidentId: row.id, ownerId: row.triageOwnerId, dueAt: row.slaDeadline, since: row.createdAt, matches: matches.length, meters: Math.round(matches[0].meters) });
  }
  // Closest deadline first. Without a deadline, the longest wait first.
  return tasks.sort((a, b) => (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) || a.since.getTime() - b.since.getTime() || a.type.localeCompare(b.type) || a.incidentId.localeCompare(b.incidentId));
}

export const countReviewTasks = async (actor: PolicyActor, now = new Date()) => (await openTasks(actor, now)).length;

export async function reviewTasks(actor: PolicyActor, query: { type?: TaskType; mine: boolean; page: number; limit: number }, now = new Date()) {
  const all = (await openTasks(actor, now)).filter((task) => !query.mine || task.ownerId === actor.id);
  const counts = Object.fromEntries([['all', all.length], ...TASK_TYPES.map((type) => [type, all.filter((task) => task.type === type).length])]) as Record<TaskType | 'all', number>;
  const chosen = query.type ? all.filter((task) => task.type === query.type) : all;
  const page = chosen.slice((query.page - 1) * query.limit, query.page * query.limit);
  const ids = page.map((task) => task.incidentId);
  const [incidents, reopenings] = await Promise.all([
    prisma.incident.findMany({ where: { id: { in: ids } }, select: { id: true, publicTrackingId: true, category: true, ward: { select: { name: true } }, triageOwner: { select: { id: true, email: true } }, reports: { select: { title: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
    // A repair can be sent back by a citizen, by an official or by the automatic check. The question must say which.
    prisma.$queryRaw<Array<{ incidentId: string; byCitizen: boolean }>>`
      SELECT DISTINCT ON (incident_id) incident_id "incidentId",COALESCE(actor_role='CITIZEN',false) "byCitizen" FROM incident_timeline_events
      WHERE incident_id=ANY(${ids}::uuid[]) AND event_type IN ('CITIZEN_DISPUTED','INCIDENT_REOPENED') ORDER BY incident_id,sequence DESC`,
  ]);
  const found = new Map(incidents.map((row) => [row.id, row]));
  const byCitizen = new Set(reopenings.filter((row) => row.byCitizen).map((row) => row.incidentId));
  return {
    counts, total: chosen.length,
    tasks: page.flatMap(({ ownerId: _owner, since: _since, ...task }) => {
      const row = found.get(task.incidentId);
      return row ? [{ ...task, trackingId: row.publicTrackingId, title: row.reports[0]?.title ?? null, category: row.category, ward: row.ward?.name ?? null, owner: row.triageOwner && { you: row.triageOwner.id === actor.id, name: row.triageOwner.email?.split('@')[0] ?? null }, byCitizen: byCitizen.has(row.id) }] : [];
    }),
  };
}

const problemFields = {
  id: true, publicTrackingId: true, category: true, status: true, cityId: true, zoneId: true, wardId: true, departmentId: true, assignedTo: true, triageOwnerId: true, latitude: true, longitude: true, createdAt: true, reportCount: true, slaDeadline: true,
  ward: { select: { name: true } }, reports: { orderBy: { createdAt: 'asc' }, select: { id: true, title: true, description: true, landmark: true, photoUrl: true, createdAt: true, mediaAssets: { where: { kind: 'ORIGINAL' }, select: { sha256: true } } } },
} satisfies Prisma.IncidentSelect;
type Problem = Prisma.IncidentGetPayload<{ select: typeof problemFields }>;

function compare(source: Problem, target: Problem) {
  const distanceMeters = duplicateDistanceMeters(source, target);
  const photos = (problem: Problem) => problem.reports.flatMap((report) => report.mediaAssets.map((asset) => asset.sha256));
  const known = new Set(photos(source));
  const samePhoto = photos(target).some((hash) => known.has(hash));
  const days = Math.abs(source.createdAt.getTime() - target.createdAt.getTime()) / 86_400_000;
  const { score, band, signals } = scoreDuplicateCandidate({ categoryMatch: true, distanceMeters, temporalDays: days, hashMatch: samePhoto });
  return { score, band, signals, distanceMeters: Math.round(distanceMeters), samePhoto, days: Math.floor(days), veryLikely: samePhoto || score >= VERY_LIKELY };
}
const shown = async (problem: Problem, photoPath?: string) => ({
  id: problem.id, trackingId: problem.publicTrackingId, title: problem.reports[0]?.title ?? null, category: problem.category, status: problem.status, ward: problem.ward?.name ?? null,
  description: problem.reports[0]?.description ?? null, landmark: problem.reports[0]?.landmark ?? null, reportCount: problem.reportCount, createdAt: problem.createdAt, slaDeadline: problem.slaDeadline,
  latitude: problem.latitude, longitude: problem.longitude, photoUrl: photoPath ? await createSignedMediaUrl(photoPath).catch(() => null) : null,
});

/** The join that a problem marked DUPLICATE is part of. */
async function joinOf(db: Prisma.TransactionClient | typeof prisma, sourceId: string) {
  const rows = await db.$queryRaw<Array<{ id: string; report_id: string; incident_id: string; reason: string; created_at: Date }>>`
    SELECT id,report_id,incident_id,reason,created_at FROM duplicate_decisions WHERE source_incident_id=${sourceId}::uuid AND decision='LINK' ORDER BY created_at DESC`;
  return rows.filter((row) => row.incident_id === rows[0].incident_id);
}

/** Finds a problem by its id, a report's id, or a tracking number, and what it may be the same as. */
export async function duplicateReview(actor: PolicyActor, reference: string) {
  const isId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference);
  const number = { equals: reference, mode: 'insensitive' as const };
  const source = await prisma.incident.findFirst({
    where: { AND: [incidentScope(actor), { OR: isId ? [{ id: reference }, { reports: { some: { id: reference } } }] : [{ publicTrackingId: number }, { reports: { some: { access: { is: { trackingNumber: number } } } } }] }] },
    // A number whose report was joined finds the open problem, unless the number names a problem itself.
    orderBy: { createdAt: 'desc' }, select: problemFields,
  });
  if (!source) throw fail('NOT_FOUND', 'The problem was not found in your area.');
  const canDecide = await can(actor.role, 'problems.decide') && canTriage(actor, source);
  if (source.status === IncidentStatus.DUPLICATE) {
    const [join] = await joinOf(prisma, source.id);
    // The other problem may have moved out of this official's area since.
    const target = join && await prisma.incident.findFirst({ where: { AND: [{ id: join.incident_id }, incidentScope(actor)] }, select: { id: true, publicTrackingId: true, reportCount: true } });
    return { source: await shown(source), canDecide, open: false, joined: target ? { id: target.id, trackingId: target.publicTrackingId, reportCount: target.reportCount, reason: join.reason, at: join.created_at } : null, matches: [] };
  }
  if (!EARLY.includes(source.status)) return { source: await shown(source), canDecide, open: false, joined: null, matches: [] };
  const box = OFFICIAL_LINK_METERS / LAT_METERS;
  const wide = box / Math.max(Math.cos((source.latitude * Math.PI) / 180), 0.1);
  const nearby = await prisma.incident.findMany({
    where: { AND: [incidentScope(actor), { id: { not: source.id }, cityId: source.cityId, status: { notIn: CLOSED_STATUSES }, latitude: { gte: source.latitude - box, lte: source.latitude + box }, longitude: { gte: source.longitude - wide, lte: source.longitude + wide } }] },
    select: problemFields,
  });
  const ruledOut = new Set((await prisma.$queryRaw<Array<{ id: string }>>`SELECT CASE WHEN source_incident_id=${source.id}::uuid THEN incident_id ELSE source_incident_id END id FROM duplicate_decisions WHERE decision='NOT_DUPLICATE' AND ${source.id}::uuid IN (source_incident_id,incident_id)`).map((row) => row.id));
  const matches = nearby.filter((target) => canLinkTo(target, source, OFFICIAL_LINK_METERS)).map((target) => ({ target, ...compare(source, target), ruledOut: ruledOut.has(target.id) }))
    .sort((a, b) => Number(a.ruledOut) - Number(b.ruledOut) || b.score - a.score || a.distanceMeters - b.distanceMeters).slice(0, 10);
  return {
    source: await shown(source, source.reports[0]?.photoUrl), canDecide, open: true, joined: null,
    matches: await Promise.all(matches.map(async ({ target, distanceMeters, samePhoto, days, veryLikely, ruledOut }) => ({ ...(await shown(target, target.reports[0]?.photoUrl)), distanceMeters, samePhoto, days, veryLikely, ruledOut }))),
  };
}

/** Both problems, locked in a fixed order so that two decisions at once cannot block each other. */
async function lockPair(tx: Prisma.TransactionClient, actor: PolicyActor, sourceId: string, targetId: string) {
  await tx.$queryRaw`SELECT id FROM incidents WHERE id=ANY(${[sourceId, targetId]}::uuid[]) ORDER BY id FOR UPDATE`;
  const [source, target] = await Promise.all([sourceId, targetId].map((id) => tx.incident.findUnique({ where: { id }, select: problemFields })));
  if (!source || !target || !canReadIncident(actor, source) || !canReadIncident(actor, target)) throw fail('NOT_FOUND', 'The problem was not found in your area.');
  if (!canTriage(actor, source)) throw fail('FORBIDDEN', 'Another official looks after this problem.');
  return { source, target };
}

export async function decideDuplicate(tx: Prisma.TransactionClient, actor: PolicyActor, input: { sourceId: string; targetId: string; same: boolean; reason: string }) {
  const { reason, same } = input;
  const { source, target } = await lockPair(tx, actor, input.sourceId, input.targetId);
  if (!isValidIncidentTransition(source.status, 'DUPLICATE')) throw fail('INVALID_STATE', 'Work on this problem has started or it is closed, so it can no longer be joined.');
  if (source.id === target.id || !canLinkTo(target, source, OFFICIAL_LINK_METERS)) throw fail('INVALID_STATE', 'The two problems must have the same type and city, be within 250 metres, and the other one must still be open.');
  const { score, band, signals } = compare(source, target);
  const decision = same ? 'LINK' : 'NOT_DUPLICATE';
  const reports = same ? source.reports : source.reports.slice(0, 1);
  if (!reports.length) throw fail('INVALID_STATE', 'This problem has no report to join.');
  for (const report of reports) {
    await tx.$executeRaw`INSERT INTO duplicate_candidates (report_id,incident_id,score,band,signals,status,reviewed_by,review_reason,reviewed_at)
      VALUES (${report.id}::uuid,${target.id}::uuid,${score}::decimal,${band},${JSON.stringify(signals)}::jsonb,${same ? 'ACCEPTED' : 'REJECTED'},${actor.id}::uuid,${reason},NOW())
      ON CONFLICT (report_id,incident_id) DO UPDATE SET score=EXCLUDED.score,band=EXCLUDED.band,signals=EXCLUDED.signals,status=EXCLUDED.status,reviewed_by=EXCLUDED.reviewed_by,review_reason=EXCLUDED.review_reason,reviewed_at=EXCLUDED.reviewed_at`;
    await tx.$executeRaw`INSERT INTO duplicate_decisions (report_id,source_incident_id,incident_id,decision,reason,actor_id) VALUES (${report.id}::uuid,${source.id}::uuid,${target.id}::uuid,${decision},${reason},${actor.id}::uuid)`;
  }
  if (!same) {
    await logIncidentChange(tx, source.id, 'DUPLICATE_RULED_OUT', actor.id, { targetIncidentId: target.id, reason });
    return { decision: 'DIFFERENT' as const, incidentId: source.id };
  }
  const reportIds = reports.map((report) => report.id);
  await tx.report.updateMany({ where: { id: { in: reportIds } }, data: { incidentId: target.id } });
  await tx.incident.update({ where: { id: target.id }, data: { reportCount: { increment: reportIds.length }, beforePhotoUrls: { push: reports.map((report) => report.photoUrl) } } });
  await tx.incident.update({ where: { id: source.id }, data: { status: IncidentStatus.DUPLICATE, reportCount: 0 } });
  await logIncidentChange(tx, source.id, 'JOINED_AS_DUPLICATE', actor.id, { previousStatus: source.status, newStatus: IncidentStatus.DUPLICATE, targetIncidentId: target.id, reportIds, reason });
  await logIncidentChange(tx, target.id, 'DUPLICATE_ADDED', actor.id, { sourceIncidentId: source.id, reportIds, reason });
  for (const reportId of reportIds) await emitLifecycle(tx, { incidentId: target.id, reportId, eventType: 'REPORT_JOINED', state: target.status, actorRole: actor.role, actorLabel: 'Official', metadata: { from: source.publicTrackingId, reason }, correlationId: `report-joined:${reportId}:${crypto.randomUUID()}` });
  await persistIncidentPriority(tx, target.id);
  return { decision: 'JOIN' as const, incidentId: target.id, trackingId: target.publicTrackingId };
}

export async function undoJoin(tx: Prisma.TransactionClient, actor: PolicyActor, input: { sourceId: string; reason: string }) {
  const [first] = await joinOf(tx, input.sourceId);
  if (!first) throw fail('NOT_FOUND', 'This problem was not joined to another one.');
  const { source, target } = await lockPair(tx, actor, input.sourceId, first.incident_id);
  // Read again under the lock: someone else may have undone it a moment ago.
  const rows = await joinOf(tx, source.id);
  const moved = rows.map((row) => row.report_id);
  const reports = await tx.report.findMany({ where: { id: { in: moved }, incidentId: target.id }, select: { id: true, photoUrl: true } });
  if (source.status !== IncidentStatus.DUPLICATE || !rows.length || rows[0].incident_id !== target.id) throw fail('INVALID_STATE', 'This join has already been undone.');
  if (reports.length !== moved.length) throw fail('INVALID_STATE', 'The open problem was itself joined to another one. Undo that join first.');
  const [joined] = await tx.auditLog.findMany({ where: { incidentId: source.id, eventType: 'JOINED_AS_DUPLICATE' }, orderBy: { chainSequence: 'desc' }, take: 1, select: { metadata: true } });
  const before = (joined?.metadata as { previousStatus?: IncidentStatus } | null)?.previousStatus;
  const status = before && EARLY.includes(before) ? before : IncidentStatus.OPEN;
  await tx.report.updateMany({ where: { id: { in: moved } }, data: { incidentId: source.id } });
  const { beforePhotoUrls } = await tx.incident.findUniqueOrThrow({ where: { id: target.id }, select: { beforePhotoUrls: true } });
  const photos = new Set(reports.map((report) => report.photoUrl));
  await tx.incident.update({ where: { id: target.id }, data: { reportCount: { decrement: moved.length }, beforePhotoUrls: beforePhotoUrls.filter((path) => !photos.has(path)) } });
  await tx.incident.update({ where: { id: source.id }, data: { status, reportCount: moved.length } });
  await tx.$executeRaw`UPDATE duplicate_decisions SET decision='UNLINK' WHERE id=ANY(${rows.map((row) => row.id)}::uuid[])`;
  await tx.$executeRaw`UPDATE duplicate_candidates SET status='PENDING',reviewed_by=NULL,review_reason=NULL,reviewed_at=NULL WHERE incident_id=${target.id}::uuid AND report_id=ANY(${moved}::uuid[])`;
  await logIncidentChange(tx, source.id, 'DUPLICATE_JOIN_UNDONE', actor.id, { previousStatus: IncidentStatus.DUPLICATE, newStatus: status, targetIncidentId: target.id, reportIds: moved, reason: input.reason });
  await logIncidentChange(tx, target.id, 'DUPLICATE_REMOVED', actor.id, { sourceIncidentId: source.id, reportIds: moved, reason: input.reason });
  for (const reportId of moved) await emitLifecycle(tx, { incidentId: source.id, reportId, eventType: 'REPORT_SEPARATED', state: status, actorRole: actor.role, actorLabel: 'Official', metadata: { from: target.publicTrackingId, reason: input.reason }, correlationId: `report-separated:${reportId}:${crypto.randomUUID()}` });
  await persistIncidentPriority(tx, target.id);
  await persistIncidentPriority(tx, source.id);
  return { incidentId: source.id, status };
}
