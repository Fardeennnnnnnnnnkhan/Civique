import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../db';
import { IncidentStatus, PriorityLevel, UserRole, Prisma } from '@prisma/client';
import { AuthenticatedRequest, authenticateJWT, identifyUser, requirePermission, requireRole } from '../middleware/auth';
import { logIncidentChange, verifyAuditChain } from '../utils/audit';
import { broadcastIncident, readRealtimeEvents } from '../utils/socket';
import { normalizeImageBuffer, upload } from '../middleware/upload';
import { createSignedMediaUrl, supabase } from '../utils/supabase';
import { clusterPublicIncidents, publicWindow, toPublicEventPayload } from '../utils/publicIncident';
import { PUBLIC_INCIDENTS, listIncidents, oneIncident, publicIds } from '../services/publicIncidents';
import { incidentScope, scopeLabel } from '../utils/scope';
import { enqueueJob } from '../jobs/queue';
import { appendTimeline, emitLifecycle } from '../services/workflowEvents';
import { checkedByOfficial, evaluateIncidentPriority, persistIncidentPriority, priorityPolicyVersion } from '../services/priorityEngine';
import { canTriage, loadPolicyActor } from '../services/policies';
import { answerForStaff } from '../services/citizenAnswer';
import { MAY_PAUSE, runDeadlines } from '../services/deadlines';
import { previewRouting } from '../services/routing';
import { checkPlace, happenedAt, heldSecondsUntil, holdEnded } from '../services/fieldJob';
import { withoutReporter } from '../utils/reporterPrivacy';
import { duplicateDistanceMeters } from '../services/duplicateIntelligence';
import { APPEAL_WINDOW_DAYS } from '../services/resolutionVerificationPolicy';
import { PERMISSIONS } from '../services/rbac';
import { EXPORT_LIMIT, officialOverview, parseQueueQuery, photoCheckOf, queueCsv, queueFilter, queueRows, viewCounts, viewFacts } from '../services/officialQueue';
import { countReviewTasks } from '../services/reviews';
import { figuresCsv, publicFigures, publicSummary, staffFigures, toPeriod } from '../services/figures';
import { cityOf } from '../services/site';
import type { FigureSet } from '../services/figures';

const router = Router();
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

router.get('/public/events', async (req: Request, res: Response) => {
  const rawAfter = typeof req.query.afterSequence === 'string' ? req.query.afterSequence : '0';
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 250;
  if (!/^\d+$/.test(rawAfter) || !Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 250) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_CURSOR', message: 'afterSequence must be a non-negative integer and limit must be between 1 and 250.' } });
  }
  try {
    const rows = await readRealtimeEvents(BigInt(rawAfter), rawLimit);
    // An incident can stop being public after its event was stored.
    const visible = await publicIds(rows.map((row) => row.entity_id));
    return res.json({
      success: true,
      events: rows.filter((row) => visible.has(row.entity_id)).map((row) => ({ version: 1, eventId: `${row.event_type}:${row.entity_id}:${row.sequence}`, entityId: row.entity_id, type: row.event_type, timestamp: row.created_at.toISOString(), sequence: row.sequence.toString(), payload: toPublicEventPayload(row.payload, row.entity_id) })),
      latestSequence: rows.length ? rows[rows.length - 1].sequence.toString() : rawAfter,
      hasMore: rows.length === rawLimit,
    });
  } catch (error) {
    console.error('Failed to read realtime event backlog:', error);
    return res.status(503).json({ success: false, error: { code: 'REALTIME_BACKFILL_UNAVAILABLE', message: 'Realtime synchronization is temporarily unavailable.' } });
  }
});

router.get('/work-orders', authenticateJWT, requireRole([UserRole.FIELD_WORKER]), async (req: AuthenticatedRequest, res: Response) => {
  const orders = await (prisma as any).workOrder.findMany({ where: { workerId: req.user!.id, status: { in: ['ASSIGNED', 'IN_PROGRESS', 'RESOLUTION_SUBMITTED'] } }, include: { incident: { select: { id: true, publicTrackingId: true, category: true, status: true, priority: true, latitude: true, longitude: true, ward: { select: { id: true, name: true } }, slaDeadline: true } } }, orderBy: { assignedAt: 'asc' } });
  res.json({ success: true, workOrders: orders });
});

/**
 * GET /api/v1/incidents
 * Fetches all incidents with optional filters: status, category, and bbox (bounding box).
 * Bounding box format: bbox=minLng,minLat,maxLng,maxLat
 */
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status, category, bbox, cursor } = req.query;
    // Signed-in officials see their own area; everyone else sees what is public.
    await identifyUser(req);
    const actor = req.user && req.user.role !== UserRole.CITIZEN ? await loadPolicyActor(prisma, req.user.id) : null;
    const filters: Prisma.IncidentWhereInput[] = actor ? [incidentScope(actor)] : [PUBLIC_INCIDENTS, { cityId: await cityOf(req) }];

    if (status) {
      if (typeof status !== 'string' || !Object.values(IncidentStatus).includes(status as IncidentStatus)) return res.status(400).json({ success: false, error: { code: 'INVALID_FILTER', message: `Invalid status filter. Must be one of: ${Object.values(IncidentStatus).join(', ')}` } });
      filters.push({ status: status as IncidentStatus });
    }
    if (typeof category === 'string' && category) filters.push({ category });
    if (typeof bbox === 'string' && bbox) {
      const coords = bbox.split(',').map(Number);
      if (coords.length !== 4 || coords.some((value) => !Number.isFinite(value))) return res.status(400).json({ success: false, error: { code: 'INVALID_BBOX', message: 'Bounding box (bbox) must be format minLng,minLat,maxLng,maxLat numbers.' } });
      const [minLng, minLat, maxLng, maxLat] = coords;
      if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90 || minLng >= maxLng || minLat >= maxLat || (maxLng - minLng) > 20 || (maxLat - minLat) > 20) return res.status(400).json({ success: false, error: { code: 'BBOX_TOO_LARGE', message: 'Map viewport is invalid or too large.' } });
      filters.push(publicWindow(coords));
    }
    if (cursor !== undefined && (typeof cursor !== 'string' || !UUID_PATTERN.test(cursor))) return res.status(400).json({ success: false, error: { code: 'INVALID_CURSOR', message: 'The cursor is not valid.' } });

    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 50, 1), 100);
    const { rows, incidents, pagination } = await listIncidents({ AND: filters }, limit, cursor);
    return res.json({ success: true, incidents, clusters: req.query.cluster === 'true' ? clusterPublicIncidents(rows) : undefined, pagination });
  } catch (error) {
    console.error('Failed to query incidents:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'The incidents could not be loaded.' } });
  }
});

/**
 * GET /api/v1/incidents/admin-metrics
 * Fetches dashboard statistics (Open Incidents, Resolved Today, SLA Breach Ratio, etc.) scoped by user role.
 */
router.get('/admin-metrics', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true },
    });

    if (!dbUser || dbUser.role === UserRole.CITIZEN) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied. Official permissions required.',
        },
      });
    }

    const where = incidentScope(dbUser);

    const openCount = await prisma.incident.count({
      where: {
        ...where,
        status: {
          notIn: ['RESOLVED', 'REJECTED'],
        },
      },
    });

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const resolvedTodayCount = await prisma.incident.count({
      where: {
        ...where,
        status: 'RESOLVED',
        resolvedAt: {
          gte: startOfToday,
        },
      },
    });

    const activeTicketsCount = await prisma.incident.count({
      where: {
        ...where,
        status: {
          notIn: ['RESOLVED', 'REJECTED'],
        },
      },
    });

    const breachedTicketsCount = await prisma.incident.count({
      where: {
        ...where,
        status: {
          notIn: ['RESOLVED', 'REJECTED'],
        },
        OR: [
          { slaBreached: true },
          {
            slaDeadline: {
              lt: new Date(),
            },
          },
        ],
      },
    });

    let slaCompliance = 100;
    if (activeTicketsCount > 0) {
      const compliantCount = activeTicketsCount - breachedTicketsCount;
      slaCompliance = Math.round((compliantCount / activeTicketsCount) * 100);
    }

    const recentIncidents = await prisma.incident.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
      take: 5,
      select: { id: true, publicTrackingId: true, category: true, status: true, priority: true, createdAt: true },
    });

    const recentActivities = recentIncidents.map((inc) => {
      let timeDesc = 'Recently';
      const diffMs = Date.now() - new Date(inc.createdAt).getTime();
      const diffMins = Math.round(diffMs / 60000);
      if (diffMins < 60) {
        timeDesc = `${diffMins} mins ago`;
      } else {
        const diffHrs = Math.round(diffMins / 60);
        if (diffHrs < 24) {
          timeDesc = `${diffHrs} hours ago`;
        } else {
          timeDesc = new Date(inc.createdAt).toLocaleDateString();
        }
      }

      let desc = `Incident ${inc.publicTrackingId} created in ward.`;
      if (inc.status === 'RESOLVED') {
        desc = `Incident ${inc.publicTrackingId} marked resolved.`;
      } else if (inc.status === 'ASSIGNED') {
        desc = `Incident ${inc.publicTrackingId} assigned to field crew.`;
      } else if (inc.status === 'IN_PROGRESS') {
        desc = `Incident ${inc.publicTrackingId} repair works active.`;
      }

      return {
        time: timeDesc,
        title: `${inc.category} Incident`,
        desc,
        type: inc.status === 'RESOLVED' ? 'resolved' : inc.priority === 'HIGH' || inc.priority === 'CRITICAL' ? 'critical' : 'reported',
      };
    });

    return res.json({
      success: true,
      data: {
        metrics: {
          openCount,
          resolvedCount: resolvedTodayCount,
          slaCompliance,
        },
        scope: scopeLabel(dbUser),
        recentActivities,
      },
    });
  } catch (error: any) {
    console.error('Failed to retrieve admin dashboard metrics:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while loading dashboard metrics.',
      },
    });
  }
});

const officialRoles = [UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];

/**
 * GET /api/v1/incidents/admin-queue
 * The incidents of the caller's own area, filtered, sorted and paged by the server.
 * This is intentionally separate from the privacy-safe public map endpoint above.
 */
router.get('/admin-queue', authenticateJWT, requireRole([UserRole.FIELD_WORKER, ...officialRoles]), async (req: AuthenticatedRequest, res: Response) => {
  const query = parseQueueQuery(req.query);
  if ('invalid' in query) return res.status(400).json({ success: false, error: { code: 'INVALID_FILTER', message: `Invalid ${query.invalid} filter.` } });
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const where = queueFilter(actor, query);
    // The counts beside views and filters are for the list. Search in the top bar does not need them.
    const [incidents, total, views, facts] = await Promise.all([
      queueRows(where, query), prisma.incident.count({ where }),
      query.view ? viewCounts(actor) : undefined, query.view ? viewFacts(actor, query.view) : undefined,
    ]);
    return res.json({ success: true, data: { incidents, pagination: { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total }, views, ...facts, scope: scopeLabel(actor) } });
  } catch (error) {
    console.error('Failed to query admin incident queue:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load the operational queue.' } });
  }
});

/** GET /api/v1/incidents/admin-queue/export: the same list as a spreadsheet, without anything about the people who reported. */
router.get('/admin-queue/export', authenticateJWT, requireRole(officialRoles), async (req: AuthenticatedRequest, res: Response) => {
  const query = parseQueueQuery(req.query);
  if ('invalid' in query) return res.status(400).json({ success: false, error: { code: 'INVALID_FILTER', message: `Invalid ${query.invalid} filter.` } });
  try {
    const where = queueFilter(await loadPolicyActor(prisma, req.user!.id), query);
    if (await prisma.incident.count({ where }) > EXPORT_LIMIT) return res.status(422).json({ success: false, error: { code: 'EXPORT_TOO_LARGE', message: `An export holds up to ${EXPORT_LIMIT} incidents. Narrow the list first.` } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="civique-incidents-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(await queueCsv(where, query));
  } catch (error) {
    console.error('Failed to export the incident queue:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to export the incidents.' } });
  }
});

/** GET /api/v1/incidents/overview: what needs this official now. */
router.get('/overview', authenticateJWT, requireRole(officialRoles), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const [overview, reviews] = await Promise.all([officialOverview(actor), countReviewTasks(actor)]);
    return res.json({ success: true, data: { ...overview, reviews } });
  } catch (error) {
    console.error('Failed to load the official overview:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load the overview.' } });
  }
});

const sendFigures = (res: Response, figures: FigureSet, csv: boolean, name: string) => {
  if (!csv) return res.json({ success: true, data: figures });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="civique-${name}-${figures.period.to}.csv"`);
  return res.send(figuresCsv(figures));
};
/** GET /api/v1/incidents/analytics?days=30|90: the public figures for this official's own area, with what is open now. */
router.get('/analytics', authenticateJWT, requireRole(officialRoles), async (req: AuthenticatedRequest, res: Response) => {
  try { return sendFigures(res, await staffFigures(await loadPolicyActor(prisma, req.user!.id), toPeriod(req.query.days)), req.query.format === 'csv', 'figures'); }
  catch (error) {
    console.error('Failed to compute analytics:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'The figures could not be counted.' } });
  }
});

router.get('/public/summary', async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await publicSummary(await cityOf(req)) }); }
  catch (error) {
    console.error('Failed to count public incidents:', error);
    return res.status(503).json({ success: false, error: { code: 'SUMMARY_UNAVAILABLE', message: 'The figures are not available right now.' } });
  }
});

/** One problem without identity, exact place, words or photo. An official also finds the ones in their area that are not public yet. */
router.get('/public/:id', async (req: AuthenticatedRequest, res: Response) => {
  const missing = () => res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Public incident not found.' } });
  if (!UUID_PATTERN.test(req.params.id)) return missing();
  try {
    await identifyUser(req);
    const actor = req.user && req.user.role !== UserRole.CITIZEN ? await loadPolicyActor(prisma, req.user.id) : null;
    const incident = await oneIncident({ AND: [{ id: req.params.id }, actor ? { OR: [PUBLIC_INCIDENTS, incidentScope(actor)] } : PUBLIC_INCIDENTS] });
    return incident ? res.json({ success: true, data: { incident } }) : missing();
  } catch (error) {
    console.error('Failed to read a public incident:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'The problem could not be loaded.' } });
  }
});

/** GET /api/v1/incidents/accountability?days=30|90: is the city fixing what people report? Counted for everyone, without small groups. */
router.get('/accountability', async (req: Request, res: Response) => {
  try { return sendFigures(res, await publicFigures(toPeriod(req.query.days), await cityOf(req)), req.query.format === 'csv', 'public-figures'); }
  catch (error) {
    console.error('Failed to compute public figures:', error);
    return res.status(503).json({ success: false, error: { code: 'ACCOUNTABILITY_UNAVAILABLE', message: 'The figures are not available right now.' } });
  }
});

router.get('/:id/priority-explanation', authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    const incident = actor && await prisma.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, include: { reports: { orderBy: { createdAt: 'desc' }, take: 1 } } });
    if (!incident) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Incident was not found in your scope.' } });
    const latest = incident.reports[0];
    const evaluation = evaluateIncidentPriority(incident, latest, await checkedByOfficial(prisma, incident));
    const overrides = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('SELECT id,previous_level "previousLevel",override_level "overrideLevel",reason,expires_at "expiresAt",created_at "createdAt" FROM priority_overrides WHERE incident_id=$1::uuid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>NOW()) ORDER BY created_at DESC LIMIT 1', incident.id);
    return res.json({ success: true, data: { incidentId: incident.id, currentPriority: incident.priority, currentScore: incident.priorityScore, evaluation, activeOverride: overrides[0] || null } });
  } catch (error: any) { return res.status(500).json({ success: false, error: { code: 'PRIORITY_EXPLANATION_FAILED', message: error.message || 'Unable to calculate priority explanation.' } }); }
});

router.post('/:id/priority-override', authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  const level = typeof req.body.level === 'string' ? req.body.level.toUpperCase() : '';
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  const expiry = req.body.expiresAt ? new Date(String(req.body.expiresAt)) : null;
  if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(level) || reason.length < 5 || (expiry && (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now() || expiry.getTime() > Date.now() + 90 * 86400000))) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Priority level, reason, and an optional expiry within 90 days are required.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await tx.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
      const incident = actor && await tx.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) } });
      if (!actor || !incident) throw Object.assign(new Error('Incident was not found in your scope'), { code: 'NOT_FOUND' });
      await tx.$executeRawUnsafe('UPDATE priority_overrides SET revoked_at=NOW() WHERE incident_id=$1::uuid AND revoked_at IS NULL', incident.id);
      const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>('INSERT INTO priority_overrides (incident_id,previous_level,override_level,reason,expires_at,actor_id) VALUES ($1::uuid,$2::"PriorityLevel",$3::"PriorityLevel",$4,$5,$6::uuid) RETURNING id', incident.id, incident.priority, level, reason, expiry, actor.id);
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { priority: level as PriorityLevel, priorityScore: level === 'CRITICAL' ? 100 : level === 'HIGH' ? 75 : level === 'MEDIUM' ? 50 : 20 } });
      await logIncidentChange(tx, incident.id, 'PRIORITY_OVERRIDDEN', actor.id, { previousLevel: incident.priority, level, reason, expiresAt: expiry, policyVersion: priorityPolicyVersion() });
      await appendTimeline(tx, { incidentId: incident.id, eventType: 'PRIORITY_CHANGED', actorRole: actor.role, visibility: 'OFFICIAL', metadata: { level, reason, until: expiry?.toISOString() ?? null }, correlationId: `priority:${rows[0].id}` });
      return { incident: updated, overrideId: rows[0]?.id };
    });
    return res.json({ success: true, data: result });
  } catch (error: any) { return res.status(error.code === 'NOT_FOUND' ? 404 : 500).json({ success: false, error: { code: error.code || 'PRIORITY_OVERRIDE_FAILED', message: error.message } }); }
});

router.post('/priority-overrides/:overrideId/revoke', authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 5) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'A revocation reason is required.' } });
  if (!UUID_PATTERN.test(req.params.overrideId)) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Active priority override was not found in your scope.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await loadPolicyActor(tx, req.user!.id);
      const notFound = () => Object.assign(new Error('Active priority override was not found in your scope.'), { code: 'NOT_FOUND' });
      const overrides = await tx.$queryRaw<Array<{ incidentId: string; overrideLevel: PriorityLevel }>>`SELECT incident_id "incidentId",override_level "overrideLevel" FROM priority_overrides WHERE id=${req.params.overrideId}::uuid AND revoked_at IS NULL FOR UPDATE`;
      if (!overrides[0]) throw notFound();
      // Out-of-scope overrides answer exactly like missing ones, so IDs cannot be probed.
      const incident = await tx.incident.findFirst({ where: { AND: [{ id: overrides[0].incidentId }, incidentScope(actor)] } });
      if (!incident) throw notFound();
      await tx.$executeRaw`UPDATE priority_overrides SET revoked_at=NOW(),reason=reason || ${` [Revoked: ${reason}]`} WHERE id=${req.params.overrideId}::uuid`;
      const evaluation = await persistIncidentPriority(tx, incident.id);
      await logIncidentChange(tx, incident.id, 'PRIORITY_OVERRIDE_REVOKED', actor.id, { overrideId: req.params.overrideId, revokedLevel: overrides[0].overrideLevel, previousLevel: incident.priority, level: evaluation?.level ?? incident.priority, reason, policyVersion: priorityPolicyVersion() });
      await appendTimeline(tx, { incidentId: incident.id, eventType: 'PRIORITY_RETURNED', actorRole: actor.role, visibility: 'OFFICIAL', metadata: { level: evaluation?.level ?? incident.priority, reason }, correlationId: `priority-returned:${req.params.overrideId}` });
      return { revoked: true, incidentId: incident.id, priority: evaluation?.level ?? incident.priority, priorityScore: evaluation?.score ?? incident.priorityScore };
    });
    return res.json({ success: true, data: result });
  } catch (error: any) { return res.status(error.code === 'NOT_FOUND' ? 404 : error.code === 'FORBIDDEN' ? 403 : 500).json({ success: false, error: { code: error.code || 'PRIORITY_REVOKE_FAILED', message: error.message } }); }
});

router.get('/:id/audit/integrity', authenticateJWT, requirePermission(PERMISSIONS.AUDIT_READ), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    const incident = actor && await prisma.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, select: { id: true, publicTrackingId: true } });
    if (!incident) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Incident was not found in your scope.' } });
    const rows = await prisma.$queryRawUnsafe<any[]>('SELECT id,incident_id "incidentId",event_type "eventType",actor,previous_hash "previousHash",current_hash "currentHash",metadata,chain_sequence "chainSequence",hash_version "hashVersion",timestamp FROM audit_logs WHERE incident_id=$1::uuid ORDER BY chain_sequence ASC', incident.id);
    const heads = await prisma.$queryRawUnsafe<Array<{ headHash: string; headSequence: bigint }>>('SELECT head_hash "headHash",head_sequence "headSequence" FROM audit_chain_heads WHERE incident_id=$1::uuid', incident.id);
    const integrity = verifyAuditChain(rows, heads[0] || null);
    return res.json({ success: true, data: { incidentId: incident.id, trackingId: incident.publicTrackingId, integrity, events: rows.map((row) => ({ ...row, chainSequence: row.chainSequence.toString() })) } });
  } catch (error: any) { return res.status(500).json({ success: false, error: { code: 'AUDIT_INTEGRITY_FAILED', message: error.message || 'Unable to verify audit integrity.' } }); }
});

router.get('/:id/audit/export', authenticateJWT, requirePermission(PERMISSIONS.AUDIT_READ), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    const incident = actor && await prisma.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, select: { id: true, publicTrackingId: true } });
    if (!incident) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Incident was not found in your scope.' } });
    const rows = await prisma.$queryRawUnsafe<any[]>('SELECT id,incident_id "incidentId",event_type "eventType",actor,previous_hash "previousHash",current_hash "currentHash",metadata,chain_sequence "chainSequence",hash_version "hashVersion",timestamp FROM audit_logs WHERE incident_id=$1::uuid ORDER BY chain_sequence ASC', incident.id);
    const heads = await prisma.$queryRawUnsafe<Array<{ headHash: string; headSequence: bigint }>>('SELECT head_hash "headHash",head_sequence "headSequence" FROM audit_chain_heads WHERE incident_id=$1::uuid', incident.id);
    const integrity = verifyAuditChain(rows, heads[0] || null);
    res.setHeader('Content-Disposition', `attachment; filename="civique-${incident.publicTrackingId}-audit.json"`);
    return res.json({ schemaVersion: 'm17-v1', exportedAt: new Date().toISOString(), incident, integrity, events: rows.map((row) => ({ ...row, chainSequence: row.chainSequence.toString() })) });
  } catch (error: any) { return res.status(500).json({ success: false, error: { code: 'AUDIT_EXPORT_FAILED', message: error.message || 'Unable to export audit history.' } }); }
});

/** What the AI said about a photo, in the few words an official needs. `photo` is "none" when it gave no verdict. */
const toAnalysis = (analysis: { category: string | null; confidence: Prisma.Decimal | null; status: string; result: Prisma.JsonValue }) => {
  const result = analysis.result as { category_rationale?: unknown; visual_observations?: unknown } | null;
  const words = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  return { category: analysis.category, confidence: analysis.confidence === null ? null : Number(analysis.confidence), status: analysis.status, photo: photoCheckOf(analysis.result), rationale: words(result?.category_rationale), observations: Array.isArray(result?.visual_observations) ? result.visual_observations.filter((item): item is string => typeof item === 'string') : [] };
};

router.get('/:id', authenticateJWT, requireRole([UserRole.FIELD_WORKER, UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const scopedUser = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, active: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    if (!scopedUser?.active) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Official access required.' } });
    const incident = await prisma.incident.findFirst({
      where: { id, ...incidentScope(scopedUser) },
      include: {
        ward: true,
        reports: {
          orderBy: {
            createdAt: 'desc',
          },
          include: { aiAnalyses: { orderBy: { createdAt: 'desc' }, take: 1, select: { category: true, confidence: true, status: true, result: true } } },
        },
        assignee: { select: { id: true, email: true, role: true } },
        resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, take: 1, select: { notes: true, verificationStatus: true, submittedAt: true, latitude: true, longitude: true, placeCheck: true, siteSafe: true } },
        workOrder: { select: { status: true, assignedAt: true, startedAt: true, completedAt: true, dueAt: true, heldAt: true, holdReason: true, heldByRole: true, heldSeconds: true } },
        assignmentHistory: { orderBy: { createdAt: 'desc' }, take: 1, select: { reason: true } },
        slaState: { select: { pausedReason: true, resumeOn: true } },
      },
    });

    if (!incident) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Incident with ID ${id} was not found.`,
        },
      });
    }

    const reports = await Promise.all(incident.reports.map(async ({ aiAnalyses: [analysis], ...report }) => ({ ...withoutReporter(report), analysis: analysis ? toAnalysis(analysis) : null, photoUrl: await createSignedMediaUrl(report.photoUrl).catch(() => null) })));
    const afterPhotoUrls = await Promise.all(incident.afterPhotoUrls.map((path) => path.startsWith('http') ? path : createSignedMediaUrl(path).catch(() => null)));
    const [workflow] = await prisma.$queryRaw<Array<{ triageOwnerId: string | null; triageOwnerEmail: string | null; unassignedReason: string | null; citizenConfirmationDeadline: Date | null }>>`SELECT i.triage_owner_id "triageOwnerId",u.email "triageOwnerEmail",i.unassigned_reason "unassignedReason",i.citizen_confirmation_deadline "citizenConfirmationDeadline" FROM incidents i LEFT JOIN users u ON u.id=i.triage_owner_id WHERE i.id=${incident.id}::uuid`;
    const timeline = await prisma.$queryRaw<Array<{ sequence: bigint; eventType: string; lifecycleState: string | null; actorRole: UserRole | null; actorLabel: string | null; metadata: unknown; createdAt: Date }>>`SELECT sequence,event_type "eventType",lifecycle_state "lifecycleState",actor_role "actorRole",actor_label "actorLabel",metadata,created_at "createdAt" FROM incident_timeline_events WHERE incident_id=${incident.id}::uuid ORDER BY sequence`;
    const department = incident.departmentId ? await prisma.department.findUnique({ where: { id: incident.departmentId }, select: { id: true, name: true } }) : null;
    // The history names people the way every other list does. Events keep only the id, because citizens' answers are built from them too.
    const workerIds = [...new Set(timeline.flatMap((event) => { const id = (event.metadata as { workerId?: unknown } | null)?.workerId; return typeof id === 'string' ? [id] : []; }))];
    const workerNames = new Map((await prisma.user.findMany({ where: { id: { in: workerIds } }, select: { id: true, email: true } })).map((user) => [user.id, user.email]));
    const usual = scopedUser.role === UserRole.FIELD_WORKER ? null : (await previewRouting(prisma, incident)).department;
    const { workOrder: order, assignmentHistory: [lastPlan], resolutionSubmissions, slaState, ...facts } = incident;
    const answer = await answerForStaff(incident.id);
    const submissions = resolutionSubmissions.map(({ latitude, longitude, ...submission }) => ({ ...submission, metersAway: latitude === null || longitude === null ? null : Math.round(duplicateDistanceMeters(incident, { latitude, longitude })) }));
    return res.json({
      success: true,
      data: { incident: { ...facts, ...workflow, department, answer, resolutionSubmissions: submissions,
        usualDepartment: usual ? { id: usual.id, name: usual.name } : null,
        job: order ? { ...order, heldSeconds: heldSecondsUntil(order), note: lastPlan?.reason ?? null } : null,
        appealUntil: incident.status === IncidentStatus.RESOLVED && incident.resolvedAt ? new Date(incident.resolvedAt.getTime() + APPEAL_WINDOW_DAYS * 86_400_000) : null,
        // Reading an incident and deciding about it are two rights: another officer of the ward may own it.
        mayPause: MAY_PAUSE.includes(scopedUser.role) && canTriage(scopedUser, incident),
        deadlinePause: slaState && incident.deadlinePausedAt ? { reason: slaState.pausedReason, until: slaState.resumeOn } : null,
        mayDecide: scopedUser.role !== UserRole.FIELD_WORKER && canTriage(scopedUser, incident), triageOwner: workflow?.triageOwnerId ? { id: workflow.triageOwnerId, email: workflow.triageOwnerEmail } : null, reports, afterPhotoUrls: afterPhotoUrls.filter(Boolean), timeline: timeline.map((event) => ({ ...event, sequence: event.sequence.toString(), workerEmail: workerNames.get((event.metadata as { workerId?: string } | null)?.workerId ?? '') ?? null })) } },
    });
  } catch (error: any) {
    console.error('Failed to query incident details:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while fetching incident details.',
      },
    });
  }
});

/**
 * PATCH /api/v1/incidents/:id/status
 * Updates the status of an incident.
 */
router.patch('/:id/status', authenticateJWT, requireRole([
  UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN, UserRole.FIELD_WORKER
]), async (req: AuthenticatedRequest, res: Response) => {
  return res.status(410).json({ success: false, error: { code: 'GENERIC_STATUS_RETIRED', message: 'Use an explicit lifecycle command endpoint.' } });
});

router.post('/:id/assign', (_req: Request, res: Response) => res.status(410).json({ success: false, error: { code: 'LEGACY_ASSIGNMENT_RETIRED', message: 'Use /route and /assign-worker.' } }));

/**
 * POST /api/v1/incidents/:id/start
 * Marks an incident as IN_PROGRESS.
 */
router.post('/:id/start', authenticateJWT, requireRole([
  UserRole.FIELD_WORKER
]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const actor = req.user!;

    const result = await prisma.$transaction(async (tx) => {
      const incident = await tx.incident.findUnique({
        where: { id },
      });

      if (!incident) {
        throw new Error('INCIDENT_NOT_FOUND');
      }

      // A phone that lost the answer sends the same start again.
      const started = incident.status === IncidentStatus.IN_PROGRESS && incident.assignedTo === actor.id;
      if (started) return { incident, changed: false };

      // Field workers can only start incidents assigned to them
      if (actor.role === UserRole.FIELD_WORKER && incident.assignedTo !== actor.id) {
        throw new Error('UNAUTHORIZED_ASSIGNMENT_OPERATION');
      }

      // Check status: must be ASSIGNED to start work
      if (incident.status !== IncidentStatus.ASSIGNED) {
        throw new Error('INVALID_STATUS_TRANSITION');
      }
      const workOrder = await (tx as any).workOrder.findUnique({ where: { incidentId: id } });
      if (!workOrder || workOrder.status !== 'ASSIGNED' || workOrder.workerId !== incident.assignedTo) throw new Error('STALE_ASSIGNMENT');
      const startedAt = happenedAt(req.body?.happenedAt, workOrder.assignedAt);

      const updatedIncident = await tx.incident.update({
        where: { id },
        data: {
          status: IncidentStatus.IN_PROGRESS,
          startedAt,
        },
      });
      await (tx as any).workOrder.update({ where: { incidentId: id }, data: { ...holdEnded(workOrder), status: 'IN_PROGRESS', startedAt } });

      await logIncidentChange(
        tx,
        id,
        'INCIDENT_STARTED',
        actor.email || actor.id,
        {
          previousStatus: incident.status,
          newStatus: IncidentStatus.IN_PROGRESS,
          startedAt,
        }
      );
      await emitLifecycle(tx, { incidentId: id, eventType: 'WORK_STARTED', state: IncidentStatus.IN_PROGRESS, actorId: actor.id, actorRole: actor.role, actorLabel: 'Assigned field worker', correlationId: `work-started:${workOrder.id}:${workOrder.assignedAt.getTime()}` });

      return { incident: updatedIncident, changed: true };
    }, {
      // Restored Supabase environments can have several-second round trips.
      // The default Prisma interactive timeout is too short for the audited
      // start-work transition and expires while appending the audit chain.
      maxWait: 10000,
      timeout: 30000,
    });

    try {
      if (result.changed) void broadcastIncident('incident:updated', result.incident);
    } catch (wsErr) {
      console.error('Socket broadcast failed on start work:', wsErr);
    }

    return res.json({
      success: true,
      incident: result.incident,
    });
  } catch (error: any) {
    console.error('Failed to start incident repair:', error);

    let status = 500;
    let code = 'SERVER_ERROR';
    let message = error.message || 'An unexpected error occurred while starting incident repair.';

    if (error.message === 'INCIDENT_NOT_FOUND') {
      status = 404;
      code = 'NOT_FOUND';
      message = 'Incident not found.';
    } else if (error.message === 'INVALID_STATUS_TRANSITION') {
      status = 400;
      code = 'INVALID_STATUS';
      message = 'Incident is not in ASSIGNED status. Cannot start work.';
    } else if (error.message === 'UNAUTHORIZED_ASSIGNMENT_OPERATION') {
      status = 403;
      code = 'FORBIDDEN';
      message = 'You are not authorized to start work on this incident since it is not assigned to you.';
    } else if (error.message === 'STALE_ASSIGNMENT') {
      status = 409;
      code = 'STALE_ASSIGNMENT';
      message = 'This work order is no longer active. Refresh before starting work.';
    } else if (error?.code === 'P2028' || /Transaction API error|Transaction not found/i.test(String(error?.message || ''))) {
      status = 503;
      code = 'WORK_START_TEMPORARILY_UNAVAILABLE';
      message = 'The work order could not be started in time. Please refresh and try again.';
    }

    return res.status(status).json({
      success: false,
      error: {
        code,
        message,
      },
    });
  }
});

/**
 * POST /api/v1/incidents/:id/resolve
 * Submits work order resolutions with after-photo proof.
 */
router.post(['/:id/resolve', '/:id/resolution-submissions'], authenticateJWT, requireRole([
  UserRole.FIELD_WORKER
]), upload.single('photo'), async (req: AuthenticatedRequest, res: Response) => {
  const uploadedPaths: string[] = [];
  try {
    const { id } = req.params;
    const { resolvedNotes, captureAt, latitude: evidenceLat, longitude: evidenceLng, idempotencyKey } = req.body;
    const actor = req.user!;
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) return res.status(400).json({ success: false, error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'An idempotency key is required.' } });
    const replays = await prisma.$queryRaw<Array<{ id: string; incident_id: string; worker_id: string }>>`SELECT id,incident_id,worker_id FROM resolution_submissions WHERE idempotency_key=${idempotencyKey.trim()} LIMIT 1`;
    if (replays[0] && (replays[0].worker_id !== req.user!.id || replays[0].incident_id !== id)) return res.status(409).json({ success: false, error: { code: 'IDEMPOTENCY_KEY_CONFLICT', message: 'This idempotency key belongs to another resolution submission.' } });
    if (replays[0]) return res.status(200).json({ success: true, data: { submissionId: replays[0].id, incidentId: replays[0].incident_id, idempotentReplay: true } });

    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'PHOTO_REQUIRED',
          message: 'An after-photo is required to submit a resolution.',
        },
      });
    }
    if (typeof resolvedNotes !== 'string' || resolvedNotes.trim().length < 5) return res.status(400).json({ success: false, error: { code: 'NOTES_REQUIRED', message: 'Describe the completed work in at least 5 characters.' } });
    let validatedEvidence: Awaited<ReturnType<typeof normalizeImageBuffer>>;
    try {
      validatedEvidence = await normalizeImageBuffer(req.file.buffer, req.file.mimetype);
    } catch {
      return res.status(400).json({ success: false, error: { code: 'INVALID_IMAGE_CONTENT', message: 'The evidence image is corrupt, unsupported, animated, too small, or exceeds safe pixel limits.' } });
    }
    const capturedAt = captureAt ? new Date(String(captureAt)) : new Date();
    if (Number.isNaN(capturedAt.getTime()) || capturedAt.getTime() > Date.now() + 5 * 60 * 1000 || capturedAt.getTime() < Date.now() - 30 * 86400000) return res.status(400).json({ success: false, error: { code: 'INVALID_CAPTURE_TIME', message: 'Evidence capture time is outside the accepted window.' } });
    const parsedLat = evidenceLat === undefined || evidenceLat === '' ? null : Number(evidenceLat);
    const parsedLng = evidenceLng === undefined || evidenceLng === '' ? null : Number(evidenceLng);
    if ((parsedLat !== null && (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90)) || (parsedLng !== null && (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180))) return res.status(400).json({ success: false, error: { code: 'INVALID_EVIDENCE_GPS', message: 'Evidence GPS coordinates are invalid.' } });

    const incident = await prisma.incident.findUnique({
      where: { id },
    });

    if (!incident) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Incident not found.',
        },
      });
    }

    if (incident.status !== IncidentStatus.IN_PROGRESS) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_STATUS',
          message: 'Incident is not in IN_PROGRESS status. Cannot submit resolution.',
        },
      });
    }

    if (actor.role === UserRole.FIELD_WORKER && incident.assignedTo !== actor.id) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'You are not authorized to submit resolution for this incident since it is not assigned to you.',
        },
      });
    }
    const activeOrder = await (prisma as any).workOrder.findUnique({ where: { incidentId: id } });
    if (!activeOrder || activeOrder.status !== 'IN_PROGRESS' || activeOrder.workerId !== incident.assignedTo) return res.status(409).json({ success: false, error: { code: 'STALE_ASSIGNMENT', message: 'No active work order exists for this resolution.' } });
    // A wrong pin or a phone without a place must not stop a finished repair. A person checks those.
    const accuracy = Number(req.body.accuracy);
    const locationAccuracy = req.body.accuracy !== undefined && req.body.accuracy !== '' && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null;
    const place = checkPlace(incident, { latitude: parsedLat, longitude: parsedLng, accuracy: locationAccuracy });

    const originalExt = validatedEvidence.original.mimeType === 'image/png' ? 'png' : validatedEvidence.original.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const evidenceStem = crypto.randomBytes(24).toString('hex');
    const originalPath = `resolutions/${id}/original/${evidenceStem}.${originalExt}`;
    const uploadedPath = `resolutions/${id}/normalized/${evidenceStem}.webp`;

    // The original and normalized artifacts are independent uploads. Run them in
    // parallel so a slow storage request cannot unnecessarily hold up the
    // subsequent database transaction. Track each successful artifact so a
    // partial upload is still removed on failure.
    const [originalUpload, normalizedUpload] = await Promise.all([
      supabase.storage.from('report-images').upload(originalPath, req.file.buffer, {
        contentType: validatedEvidence.original.mimeType,
        upsert: false,
      }),
      supabase.storage.from('report-images').upload(uploadedPath, validatedEvidence.buffer, {
        contentType: validatedEvidence.mimeType,
        upsert: false,
      }),
    ]);
    if (!originalUpload.error) uploadedPaths.push(originalPath);
    if (!normalizedUpload.error) uploadedPaths.push(uploadedPath);
    if (originalUpload.error) throw new Error(`Supabase Storage resolution original upload failed: ${originalUpload.error.message}`);
    if (normalizedUpload.error) throw new Error(`Supabase Storage resolution derivative upload failed: ${normalizedUpload.error.message}`);

    const result = await prisma.$transaction(async (tx) => {
      const updatedIncident = await tx.incident.update({
        where: { id },
        data: {
          status: IncidentStatus.AI_VERIFICATION,
          completedAt: new Date(),
          resolvedNotes: resolvedNotes || null,
          afterPhotoUrls: {
            push: uploadedPath,
          },
        },
      });
      const duplicate = await (tx as any).resolutionSubmission.findFirst({ where: { incidentId: id, evidenceSha256: validatedEvidence.sha256 } });
      if (duplicate) throw new Error('DUPLICATE_EVIDENCE');
      const submission = await tx.resolutionSubmission.create({ data: { incidentId: id, workerId: actor.id, evidencePath: uploadedPath, evidenceSha256: validatedEvidence.sha256, notes: resolvedNotes.trim(), captureAt: capturedAt, latitude: parsedLat, longitude: parsedLng, locationAccuracy, distanceMeters: place.meters, placeCheck: place.check, siteSafe: req.body.siteSafe === undefined ? null : String(req.body.siteSafe) === 'true' } });
      await tx.$executeRaw`UPDATE resolution_submissions SET evidence_original_path=${originalPath},evidence_mime_type=${validatedEvidence.mimeType},evidence_width=${validatedEvidence.width ?? null},evidence_height=${validatedEvidence.height ?? null},idempotency_key=${idempotencyKey.trim()} WHERE id=${submission.id}::uuid`;
      await (tx as any).workOrder.update({ where: { incidentId: id }, data: { ...holdEnded(activeOrder), status: 'RESOLUTION_SUBMITTED', completedAt: new Date() } });
      await enqueueJob(tx, { type: 'RESOLUTION_VERIFICATION', payload: { submissionId: submission.id }, idempotencyKey: `resolution-verification:${submission.id}`, maxAttempts: 12 });

      await logIncidentChange(
        tx,
        id,
        'INCIDENT_RESOLVED_SUBMITTED',
        actor.email || actor.id,
        {
          previousStatus: incident.status,
          newStatus: IncidentStatus.AI_VERIFICATION,
          evidencePath: uploadedPath,
          resolvedNotes: resolvedNotes || '',
          placeCheck: place.check,
          distanceMeters: place.meters,
        }
      );
      await emitLifecycle(tx, { incidentId: id, eventType: 'RESOLUTION_SUBMITTED', state: IncidentStatus.AI_VERIFICATION, actorId: actor.id, actorRole: actor.role, actorLabel: 'Assigned field worker', metadata: { submissionId: submission.id }, correlationId: `resolution-submitted:${submission.id}` });

      return { incident: updatedIncident, submissionId: submission.id };
    }, {
      // Resolution submission writes the incident, evidence, work order,
      // verification job, audit event, and lifecycle outbox event atomically.
      // The default Prisma interactive timeout is too short for a restored
      // Supabase database under normal local load.
      maxWait: 10_000,
      timeout: 45_000,
    });

    try {
      broadcastIncident('incident:updated', result.incident);
    } catch (wsErr) {
      console.error('Socket broadcast failed on resolution:', wsErr);
    }

    return res.json({
      success: true,
      data: { incident: result.incident, submissionId: result.submissionId },
    });
  } catch (error: any) {
    console.error('Failed to resolve incident:', error);

    if (uploadedPaths.length) {
      try {
        await supabase.storage.from('report-images').remove(uploadedPaths);
      } catch (cleanupErr) {
        console.error('Failed to cleanup resolution uploaded file:', cleanupErr);
      }
    }

    if (error.message === 'DUPLICATE_EVIDENCE') return res.status(409).json({ success: false, error: { code: 'DUPLICATE_EVIDENCE', message: 'This evidence has already been submitted.' } });
    if (error.message === 'INVALID_IMAGE_CONTENT') return res.status(400).json({ success: false, error: { code: 'INVALID_IMAGE_CONTENT', message: 'The uploaded evidence is not a valid supported image.' } });
    if (/^Supabase Storage resolution /i.test(String(error?.message))) {
      return res.status(503).json({ success: false, error: { code: 'EVIDENCE_STORAGE_UNAVAILABLE', message: 'The evidence image could not be stored. Please retry the submission.' } });
    }
    if (error?.code === 'P2028' || /Transaction API error: Transaction not found|Transaction not found/i.test(String(error?.message))) {
      return res.status(503).json({
        success: false,
        error: {
          code: 'RESOLUTION_SUBMISSION_TEMPORARILY_UNAVAILABLE',
          message: 'The resolution evidence could not be saved in time. Please retry the submission.',
        },
      });
    }
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while submitting resolution.',
      },
    });
  }
});

/** Kept for old callers. The clocks are checked every minute anyway. */
router.post('/sla-scan', authenticateJWT, requireRole([UserRole.CITY_ADMIN, UserRole.COMMISSIONER, UserRole.SUPER_ADMIN]), async (_req: Request, res: Response) => {
  try { return res.json({ success: true, data: await runDeadlines() }); }
  catch (error) { console.error('Failed to check the deadlines:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to check the deadlines.' } }); }
});

export default router;
