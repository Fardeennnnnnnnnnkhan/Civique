import { randomUUID } from 'crypto';
import { Router, Response } from 'express';
import { IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { assertTriageAccess, loadPolicyActor } from '../services/policies';
import { emitLifecycle } from '../services/workflowEvents';
import { previewRouting, recordRoutingDecision } from '../services/routing';
import { MAY_PAUSE, pauseClock, resumeClock, setClock } from '../services/deadlines';
import { persistIncidentPriority } from '../services/priorityEngine';
import { finishBy, holdEnded, tellPreviousWorker } from '../services/fieldJob';
import { broadcastIncident } from '../utils/socket';
import { logIncidentChange } from '../utils/audit';
import { assertGenericTransitionAllowed, transitionIncident } from '../services/incidentTransitions';
import { incidentScope } from '../utils/scope';
import { answerStatus, optionalPhoto, saveAnswer } from '../services/citizenAnswer';
import { repairCheck } from '../services/repairCheck';
import { canAdministrativeClose } from '../services/resolutionVerificationPolicy';

const router = Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OFFICIALS = [UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];
function errorStatus(error: any) { return error.code === 'NOT_FOUND' ? 404 : error.code === 'FORBIDDEN' ? 403 : ['INVALID_STATE', 'INVALID_STATE_TRANSITION', 'DEDICATED_COMMAND_REQUIRED'].includes(error.code) ? 409 : 500; }
/** The public map follows at once. A failed broadcast is logged there and never undoes the change. */
const live = (incident: { id: string }) => { void broadcastIncident('incident:updated', incident); };
async function scopedIncident(tx: any, id: string) {
  return tx.incident.findUnique({ where: { id } });
}

router.post('/:id/acknowledge', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actor, incident] = await Promise.all([loadPolicyActor(tx, req.user!.id), scopedIncident(tx, req.params.id)]);
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      if (incident.status !== IncidentStatus.OPEN) throw Object.assign(new Error('Only an OPEN incident can be acknowledged'), { code: 'INVALID_STATE' });
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { status: IncidentStatus.ACKNOWLEDGED } });
      await logIncidentChange(tx, incident.id, 'INCIDENT_ACKNOWLEDGED', actor.id, { previousStatus: incident.status, newStatus: 'ACKNOWLEDGED' });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: 'INCIDENT_ACKNOWLEDGED', state: IncidentStatus.ACKNOWLEDGED, actorId: actor.id, actorRole: actor.role, actorLabel: 'Ward officer', correlationId: `acknowledge:${incident.id}` });
      await persistIncidentPriority(tx, incident.id);
      return tx.incident.findUniqueOrThrow({ where: { id: updated.id } });
    }, { maxWait: 15000, timeout: 30000 });
    live(result);
    res.json({ success: true, data: { incident: result } });
  } catch (error: any) { res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

router.post('/:id/confirm-classification', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const category = typeof req.body.category === 'string' ? req.body.category.trim().toUpperCase() : '';
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!category || reason.length < 5) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Choose a type and write a reason of at least 5 characters.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actor, incident, taxonomy] = await Promise.all([loadPolicyActor(tx, req.user!.id), scopedIncident(tx, req.params.id), tx.category.findUnique({ where: { key: category } })]);
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      if (!taxonomy?.active) throw Object.assign(new Error('Unsupported taxonomy category'), { code: 'INVALID_STATE' });
      if (incident.status !== IncidentStatus.AI_REVIEW && incident.status !== IncidentStatus.OPEN) throw Object.assign(new Error('Classification cannot be changed in this state'), { code: 'INVALID_STATE' });
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { category, status: IncidentStatus.OPEN } });
      await tx.report.updateMany({ where: { incidentId: incident.id }, data: { categoryConfirmed: category } });
      await logIncidentChange(tx, incident.id, 'CLASSIFICATION_CONFIRMED', actor.id, { previousCategory: incident.category, category, reason });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: 'CLASSIFICATION_ACCEPTED', state: IncidentStatus.OPEN, actorId: actor.id, actorRole: actor.role, actorLabel: 'Ward officer', metadata: { category, override: incident.category !== category, reason }, correlationId: `classification-confirmed:${incident.id}:${category}` });
      // Another type usually belongs to another department. A department an official chose by hand stays.
      if (incident.category !== category || !incident.departmentId) {
        const before = await previewRouting(tx, { category: incident.category, cityId: incident.cityId, wardId: incident.wardId });
        if (!incident.departmentId || before.department?.id === incident.departmentId) {
          const decision = await recordRoutingDecision(tx, { incidentId: incident.id, category, cityId: incident.cityId, wardId: incident.wardId, previousDepartmentId: incident.departmentId });
          if (decision.department && decision.department.id !== incident.departmentId) {
            await tx.incident.update({ where: { id: incident.id }, data: { departmentId: decision.department.id } });
            await setClock(tx, { ...incident, departmentId: decision.department.id }, { start: incident.createdAt });
            await logIncidentChange(tx, incident.id, 'DEPARTMENT_ROUTED', actor.id, { previousDepartmentId: incident.departmentId, departmentId: decision.department.id, manual: false, reason: decision.reason });
            await emitLifecycle(tx, { incidentId: incident.id, eventType: 'DEPARTMENT_ROUTED', state: updated.status, actorId: actor.id, actorRole: actor.role, actorLabel: 'Ward officer', metadata: { departmentId: decision.department.id, departmentName: decision.department.name, byRule: true }, correlationId: `route:${incident.id}:${decision.department.id}:${Date.now()}` });
          }
        }
      }
      await persistIncidentPriority(tx, incident.id);
      return tx.incident.findUniqueOrThrow({ where: { id: updated.id } });
    }, { maxWait: 15000, timeout: 30000 });
    live(result);
    res.json({ success: true, data: { incident: result } });
  } catch (error: any) { res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

router.post('/:id/route', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const departmentId = typeof req.body.departmentId === 'string' ? req.body.departmentId : null;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (departmentId && !uuid.test(departmentId)) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid department ID.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actor, incident] = await Promise.all([loadPolicyActor(tx, req.user!.id), scopedIncident(tx, req.params.id)]);
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      if (incident.status !== IncidentStatus.OPEN && incident.status !== IncidentStatus.ACKNOWLEDGED) throw Object.assign(new Error('Incident must be open or acknowledged before routing'), { code: 'INVALID_STATE' });
      let selectedDepartmentId = departmentId;
      if (departmentId) { const department = await tx.department.findUnique({ where: { id: departmentId } }); if (!department || (incident.cityId && department.cityId !== incident.cityId)) throw Object.assign(new Error('Department is outside incident city'), { code: 'FORBIDDEN' }); }
      const decision = await recordRoutingDecision(tx, { incidentId: incident.id, category: incident.category, cityId: incident.cityId, wardId: incident.wardId, previousDepartmentId: incident.departmentId });
      selectedDepartmentId ||= decision.department?.id || null;
      if (!selectedDepartmentId) throw Object.assign(new Error('No deterministic route exists; select a department and provide a reason'), { code: 'INVALID_STATE' });
      if (departmentId && reason.length < 5) throw Object.assign(new Error('Write a reason of at least 5 characters for another department.'), { code: 'INVALID_STATE' });
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { departmentId: selectedDepartmentId } });
      if (selectedDepartmentId !== incident.departmentId) await setClock(tx, updated, { start: incident.createdAt });
      if (departmentId) await tx.$executeRaw`INSERT INTO routing_decisions (incident_id,category_key,department_id,previous_department_id,reason,fallback_used,actor_id) VALUES (${incident.id}::uuid,${incident.category},${departmentId}::uuid,${incident.departmentId}::uuid,${reason},true,${actor.id}::uuid)`;
      const department = await tx.department.findUniqueOrThrow({ where: { id: selectedDepartmentId }, select: { name: true } });
      await logIncidentChange(tx, incident.id, 'DEPARTMENT_ROUTED', actor.id, { previousDepartmentId: incident.departmentId, departmentId: selectedDepartmentId, manual: Boolean(departmentId), reason: reason || decision.reason });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: 'DEPARTMENT_ROUTED', state: updated.status, actorId: actor.id, actorRole: actor.role, actorLabel: 'Ward officer', metadata: { departmentId: selectedDepartmentId, departmentName: department.name, ...(reason ? { reason } : { byRule: true }) }, correlationId: `route:${incident.id}:${selectedDepartmentId}:${Date.now()}` });
      return updated;
    }, { maxWait: 15000, timeout: 30000 });
    live(result);
    res.json({ success: true, data: { incident: result } });
  } catch (error: any) { res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

/** The states in which a job can be given, given to someone else, or planned again. */
const ASSIGNABLE: IncidentStatus[] = ['OPEN', 'ACKNOWLEDGED', 'REOPENED', 'ESCALATED', 'ASSIGNED', 'IN_PROGRESS'];
router.post('/:id/assign-worker', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const workerId = typeof req.body.workerId === 'string' ? req.body.workerId : '';
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  const idempotencyKey = typeof req.body.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
  const dueAt = finishBy(req.body.dueOn);

  if (!uuid.test(workerId) || !reason || !idempotencyKey) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Eligible worker, reason, and idempotency key are required.' } });
  if (dueAt === undefined) return res.status(400).json({ success: false, error: { code: 'INVALID_DATE', message: 'Choose a finish-by day from today to a year ahead.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actor, incident, worker] = await Promise.all([loadPolicyActor(tx, req.user!.id), scopedIncident(tx, req.params.id), tx.user.findUnique({ where: { id: workerId } })]);
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      // Two officials may decide at the same moment. The second one waits here and then sees the first decision.
      await tx.$queryRaw`SELECT id FROM incidents WHERE id=${incident.id}::uuid FOR UPDATE`;
      const correlationId = `assign-worker:${idempotencyKey}`;
      const sent = await tx.incidentTimelineEvent.findUnique({ where: { correlationId }, select: { incidentId: true } });
      if (sent && sent.incidentId !== incident.id) throw Object.assign(new Error('This key belongs to another assignment'), { code: 'INVALID_STATE' });
      const now = await tx.incident.findUniqueOrThrow({ where: { id: incident.id } });
      if (sent) return now;
      if (!ASSIGNABLE.includes(now.status)) throw Object.assign(new Error('Incident is not assignable in its current state'), { code: 'INVALID_STATE' });
      if (!worker?.active || worker.role !== UserRole.FIELD_WORKER) throw Object.assign(new Error('Selected user is not an active field worker'), { code: 'FORBIDDEN' });
      if (worker.cityId && incident.cityId && worker.cityId !== incident.cityId) throw Object.assign(new Error('Worker must belong to the same municipal city jurisdiction'), { code: 'FORBIDDEN' });

      const order = await tx.workOrder.findUnique({ where: { incidentId: incident.id } });
      const departmentId = incident.departmentId || worker.departmentId;
      const active = now.status === IncidentStatus.ASSIGNED || now.status === IncidentStatus.IN_PROGRESS;
      // The same person with a new plan keeps the job and its progress. A plan also ends a hold.
      if (active && order && now.assignedTo === worker.id && order.workerId === worker.id) {
        await tx.workOrder.update({ where: { id: order.id }, data: { ...holdEnded(order), ...(dueAt ? { dueAt } : {}) } });
        await tx.assignmentHistory.create({ data: { incidentId: incident.id, workerId: worker.id, departmentId, action: 'PLAN_CHANGED', reason } });
        await logIncidentChange(tx, incident.id, 'WORK_PLAN_CHANGED', actor.id, { workerId: worker.id, previousDueAt: order.dueAt, dueAt: dueAt ?? order.dueAt, endedHold: Boolean(order.heldAt), reason });
        await emitLifecycle(tx, { incidentId: incident.id, eventType: 'WORK_PLAN_CHANGED', state: now.status, actorId: actor.id, actorRole: actor.role, actorLabel: 'Official', visibility: 'OFFICIAL', metadata: { workerId: worker.id, dueAt: (dueAt ?? order.dueAt)?.toISOString() ?? null, reason }, correlationId });
        return now;
      }
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { assignedTo: worker.id, workerRef: worker.id, assignedBy: actor.id, assignedAt: new Date(), startedAt: null, departmentId, status: IncidentStatus.ASSIGNED } });
      const job = { workerId: worker.id, dueAt, heldAt: null, holdReason: null, heldByRole: null, heldSeconds: 0 };
      await tx.workOrder.upsert({ where: { incidentId: incident.id }, update: { ...job, status: 'ASSIGNED', assignedAt: new Date(), startedAt: null, completedAt: null }, create: { ...job, incidentId: incident.id } });
      await tx.assignmentHistory.create({ data: { incidentId: incident.id, workerId: worker.id, departmentId, action: 'WORKER_ASSIGNED', reason } });
      await logIncidentChange(tx, incident.id, 'WORKER_ASSIGNED', actor.id, { previousStatus: now.status, newStatus: IncidentStatus.ASSIGNED, previousWorkerId: now.assignedTo, workerId: worker.id, departmentId, dueAt, reason });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: 'WORKER_ASSIGNED', state: IncidentStatus.ASSIGNED, actorId: actor.id, actorRole: actor.role, actorLabel: 'Ward officer', metadata: { workerId: worker.id, departmentId, dueAt: dueAt?.toISOString() ?? null, reason }, correlationId });
      if (active && now.assignedTo && now.assignedTo !== worker.id) await tellPreviousWorker(tx, incident, now.assignedTo, idempotencyKey);
      return updated;
    }, { maxWait: 15000, timeout: 30000 });
    live(result);
    res.json({ success: true, data: { incident: result } });
  } catch (error: any) { res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

/** Stops the clock of a problem until a day, or starts it again. A ward officer may not do this. */
router.post('/:id/deadline/:command(pause|resume)', authenticateJWT, requireRole(MAY_PAUSE), async (req: AuthenticatedRequest, res: Response) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  const pause = req.params.command === 'pause';
  const day = pause ? finishBy(req.body?.until) : null;
  if (pause && reason.length < 5) return res.status(400).json({ success: false, error: { code: 'REASON_REQUIRED', message: 'Write why it has to wait, in at least 5 characters.' } });
  // The clock starts again in the morning of that day, so today would not pause anything.
  const until = day ? new Date(day.getTime() - 86_399_000) : null;
  if (pause && (!until || until <= new Date())) return res.status(400).json({ success: false, error: { code: 'INVALID_DATE', message: 'Choose a day from tomorrow to a year ahead.' } });
  try {
    if (!uuid.test(req.params.id)) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const incident = pause ? await pauseClock(actor, req.params.id, reason, until!) : await resumeClock(actor, req.params.id);
    live(incident);
    return res.json({ success: true, data: { incidentId: incident.id, slaDeadline: incident.slaDeadline, deadlinePausedAt: incident.deadlinePausedAt } });
  } catch (error: any) { return res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

/** A job waits, with the reason, or goes on. The field worker who has it or an official in charge may say so. The deadline keeps running. */
router.post('/:id/:command(hold|resume)', authenticateJWT, requireRole([UserRole.FIELD_WORKER, UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  const hold = req.params.command === 'hold';
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim().slice(0, 100) : '';
  if (hold && reason.length < 5) return res.status(400).json({ success: false, error: { code: 'REASON_REQUIRED', message: 'Write why the job has to wait, in at least 5 characters.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await loadPolicyActor(tx, req.user!.id);
      if (!uuid.test(req.params.id)) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      // Locked, so two taps cannot count the same hold twice.
      await tx.$queryRaw`SELECT id FROM incidents WHERE id=${req.params.id}::uuid FOR UPDATE`;
      const incident = await tx.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, include: { workOrder: true } });
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      if (actor.role !== UserRole.FIELD_WORKER) assertTriageAccess(actor, incident);
      const order = incident.workOrder;
      const correlationId = `${req.params.command}:${key || `${order?.id}:${Date.now()}`}`;
      // A phone that lost the answer sends the same step again.
      const sent = key && order && await tx.incidentTimelineEvent.findUnique({ where: { correlationId }, select: { incidentId: true } });
      if (sent && sent.incidentId === incident.id) return { incidentId: incident.id, heldAt: order.heldAt, holdReason: order.holdReason, heldSeconds: order.heldSeconds };
      const working = incident.status === IncidentStatus.ASSIGNED || incident.status === IncidentStatus.IN_PROGRESS;
      if (!order || !working || order.workerId !== incident.assignedTo) throw Object.assign(new Error('Nobody is working on this problem now.'), { code: 'INVALID_STATE' });
      if (Boolean(order.heldAt) === hold) throw Object.assign(new Error(hold ? 'This job is already on hold.' : 'This job is not on hold.'), { code: 'INVALID_STATE' });
      const eventType = hold ? 'WORK_ON_HOLD' : 'WORK_RESUMED';
      const workOrder = await tx.workOrder.update({ where: { id: order.id }, data: hold ? { heldAt: new Date(), holdReason: reason, heldByRole: actor.role } : holdEnded(order) });
      await logIncidentChange(tx, incident.id, eventType, actor.id, { workerId: order.workerId, ...(reason ? { reason } : {}), ...(hold ? {} : { heldSeconds: workOrder.heldSeconds }) });
      await emitLifecycle(tx, { incidentId: incident.id, eventType, state: incident.status, actorId: actor.id, actorRole: actor.role, actorLabel: actor.role === UserRole.FIELD_WORKER ? 'Assigned field worker' : 'Official', visibility: 'OFFICIAL', metadata: { ...(reason ? { reason } : {}) }, correlationId });
      return { incidentId: incident.id, heldAt: workOrder.heldAt, holdReason: workOrder.holdReason, heldSeconds: workOrder.heldSeconds };
    }, { maxWait: 15000, timeout: 30000 });
    return res.json({ success: true, data: result });
  } catch (error: any) { return res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message } }); }
});

/** An account holder says if the repair is good, or asks to open a closed problem again. Guests use /reports/track/answer. */
const answerRoute = (appeal: boolean) => async (req: AuthenticatedRequest, res: Response) => {
  if (req.user!.role !== UserRole.CITIZEN) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only people who reported it can answer.' } });
  const action = appeal ? 'APPEAL' : req.body.action === 'CONFIRM' || req.body.action === 'DISPUTE' ? req.body.action as 'CONFIRM' | 'DISPUTE' : null;
  if (!action || !uuid.test(req.params.id)) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Say if it is fixed or not.' } });
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  try {
    const incident = await saveAnswer({ who: { accountId: req.user!.id }, incidentId: req.params.id, kind: action, category: text(req.body.category) || null, words: text(appeal ? req.body.reason ?? req.body.notes : req.body.notes), photo: req.file, key: text(req.body.idempotencyKey) || (appeal ? `appeal:${randomUUID()}` : '') });
    live(incident);
    return res.json({ success: true, data: { incident: { id: incident.id, status: incident.status } } });
  } catch (error: any) { return res.status(answerStatus(error.code)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.code ? error.message : 'Your answer could not be saved. Try again.' } }); }
};
router.post('/:id/confirm-resolution', authenticateJWT, optionalPhoto, answerRoute(false));
router.post('/:id/appeal', authenticateJWT, optionalPhoto, answerRoute(true));

/** What an official needs to judge the newest repair: both photos, the checks and the AI's opinion. */
router.get('/:id/repair-check', authenticateJWT, requireRole(OFFICIALS), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const check = uuid.test(req.params.id) ? await repairCheck(await loadPolicyActor(prisma, req.user!.id), req.params.id) : null;
    return check ? res.json({ success: true, data: { check } }) : res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'No repair was found in your area.' } });
  } catch (error) { console.error('Failed to load the repair check:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load this repair.' } }); }
});

router.get('/:id/verification', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const incident = await prisma.incident.findFirst({ where: actor.role === UserRole.CITIZEN ? { id: req.params.id, reports: { some: { submitterRef: actor.id } } } : { id: req.params.id, ...incidentScope(actor) }, include: { reports: { select: { submitterRef: true } }, resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, take: 5, select: { id: true, workerId: true, notes: true, captureAt: true, verificationStatus: true, verificationResult: true, verifiedAt: true, submittedAt: true } } } });
    const citizenOwns = incident?.reports.some((report) => report.submitterRef === actor.id);
    if (!incident || (actor.role === UserRole.CITIZEN && !citizenOwns)) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Verification details were not found.' } });
    return res.json({ success: true, data: { incidentId: incident.id, status: incident.status, confirmationDeadline: incident.citizenConfirmationDeadline, submissions: incident.resolutionSubmissions } });
  } catch (error: any) { return res.status(500).json({ success: false, error: { code: 'VERIFICATION_READ_FAILED', message: error.message } }); }
});

router.post('/:id/verification-review', authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  const outcome = req.body.outcome === 'APPROVE' || req.body.outcome === 'REJECT' ? req.body.outcome : null;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!outcome || reason.length < 5) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'A review outcome and audit reason are required.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await loadPolicyActor(tx, req.user!.id);
      // Two officials, or an official and the AI, may decide at the same moment.
      if (uuid.test(req.params.id)) await tx.$queryRaw`SELECT id FROM incidents WHERE id=${req.params.id}::uuid FOR UPDATE`;
      const incident = await tx.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, include: { resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, take: 1 } } });
      if (!incident) throw Object.assign(new Error('Incident not found in your scope'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      if (incident.status !== IncidentStatus.AI_VERIFICATION) throw Object.assign(new Error('Incident is not awaiting verification review'), { code: 'INVALID_STATE' });
      const submission = incident.resolutionSubmissions[0];
      if (!submission) throw Object.assign(new Error('Resolution evidence is missing'), { code: 'INVALID_STATE' });
      const status = outcome === 'APPROVE' ? IncidentStatus.CITIZEN_CONFIRMATION : IncidentStatus.REOPENED;
      await tx.resolutionSubmission.update({ where: { id: submission.id }, data: { verificationStatus: outcome === 'APPROVE' ? 'VERIFIED_BY_OFFICIAL' : 'REJECTED_BY_OFFICIAL', verificationResult: { ...(submission.verificationResult as Prisma.JsonObject | null), manual: true, outcome, reason, reviewedBy: actor.id }, verifiedAt: new Date() } });
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { status, citizenConfirmationDeadline: outcome === 'APPROVE' ? new Date(Date.now() + 48 * 3600000) : null } });
      await logIncidentChange(tx, incident.id, outcome === 'APPROVE' ? 'RESOLUTION_OFFICIALLY_VERIFIED' : 'RESOLUTION_OFFICIALLY_REJECTED', actor.id, { submissionId: submission.id, reason, newStatus: status });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: outcome === 'APPROVE' ? 'AWAITING_CITIZEN_CONFIRMATION' : 'INCIDENT_REOPENED', state: status, actorId: actor.id, actorRole: actor.role, actorLabel: 'Authorized verification reviewer', metadata: { submissionId: submission.id, reason }, correlationId: 'official-verification:' + submission.id + ':' + outcome });
      return updated;
    });
    live(result);
    return res.json({ success: true, data: { incident: result } });
  } catch (error: any) { return res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'VERIFICATION_REVIEW_FAILED', message: error.message } }); }
});

router.post('/:id/administrative-close', authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 5) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'An administrative closure reason is required.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await loadPolicyActor(tx, req.user!.id);
      // Two officials, or an official and the AI, may decide at the same moment.
      if (uuid.test(req.params.id)) await tx.$queryRaw`SELECT id FROM incidents WHERE id=${req.params.id}::uuid FOR UPDATE`;
      const incident = await tx.incident.findFirst({ where: { id: req.params.id, ...incidentScope(actor) }, include: { resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, take: 1 } } });
      if (!incident) throw Object.assign(new Error('Incident not found in your scope'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      if (!canAdministrativeClose({ status: incident.status, confirmationDeadline: incident.citizenConfirmationDeadline, verificationStatus: incident.resolutionSubmissions[0]?.verificationStatus })) throw Object.assign(new Error('Citizen confirmation window is still open or verified evidence is missing'), { code: 'INVALID_STATE' });
      const updated = await tx.incident.update({ where: { id: incident.id }, data: { status: IncidentStatus.RESOLVED, resolvedAt: new Date(), citizenConfirmationDeadline: null } });
      await logIncidentChange(tx, incident.id, 'ADMINISTRATIVE_CLOSURE', actor.id, { reason, appealWindowDays: 7 });
      await emitLifecycle(tx, { incidentId: incident.id, eventType: 'CITIZEN_CONFIRMED', state: IncidentStatus.RESOLVED, actorId: actor.id, actorRole: actor.role, actorLabel: 'Authorized administrative closure', metadata: { reason, administrative: true }, correlationId: 'administrative-close:' + incident.id });
      return updated;
    });
    live(result);
    return res.json({ success: true, data: { incident: result } });
  } catch (error: any) { return res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'ADMINISTRATIVE_CLOSE_FAILED', message: error.message } }); }
});

// Idempotent command for the few administrative states without a dedicated endpoint.
// Field workers use /start and /resolution-submissions.
router.post('/:id/transition', authenticateJWT, requireRole([
  UserRole.WARD_OFFICER,
  UserRole.DEPARTMENT_HEAD,
  UserRole.ZONAL_OFFICER,
  UserRole.COMMISSIONER,
  UserRole.CITY_ADMIN,
  UserRole.SUPER_ADMIN,
]), async (req: AuthenticatedRequest, res: Response) => {
  const target = typeof req.body.to === 'string' ? req.body.to : '';
  const idempotencyKey = typeof req.body.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  if (!Object.values(IncidentStatus).includes(target as IncidentStatus) || !idempotencyKey || idempotencyKey.length > 160) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'A valid target state and idempotency key are required.' } });
  // The people who reported it read this reason.
  if (target === IncidentStatus.REJECTED && reason.length < 5) return res.status(400).json({ success: false, error: { code: 'REASON_REQUIRED', message: 'Write a reason of at least 5 characters. The person who reported it will read it.' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actor, incident] = await Promise.all([loadPolicyActor(tx, req.user!.id), scopedIncident(tx, req.params.id)]);
      if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
      assertTriageAccess(actor, incident);
      assertGenericTransitionAllowed(incident.status, target as IncidentStatus);
      return transitionIncident(tx, { incidentId: incident.id, to: target as IncidentStatus, actorId: actor.id, actorRole: actor.role, actorLabel: actor.id, idempotencyKey, metadata: { command: 'explicit_transition', ...(reason ? { reason } : {}) } });
    }, { maxWait: 15000, timeout: 30000 });
    live(result);
    return res.json({ success: true, data: { incident: result, idempotentReplay: Boolean((result as { idempotentReplay?: boolean }).idempotentReplay) } });
  } catch (error: any) {
    return res.status(errorStatus(error)).json({ success: false, error: { code: error.code || 'SERVER_ERROR', message: error.message || 'Lifecycle transition failed.' } });
  }
});

export default router;
