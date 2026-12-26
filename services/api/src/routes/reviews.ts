import { Router, Response } from 'express';
import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requirePermission, requireRole } from '../middleware/auth';
import { loadPolicyActor } from '../services/policies';
import { TASK_TYPES, decideDuplicate, duplicateReview, reviewTasks, undoJoin } from '../services/reviews';
import { broadcastIncident } from '../utils/socket';
import type { TaskType } from '../services/reviews';

const router = Router();
/** The live map shows how many people reported a problem. It never waits for this, and a missed update is only a late one. */
const tellMap = (id: string) => prisma.incident.findUnique({ where: { id }, include: { ward: true } }).then((incident) => incident && broadcastIncident('incident:updated', incident)).catch(() => undefined);
router.use(authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]));

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STATUS: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, INVALID_STATE: 409 };
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const invalid = (res: Response, message: string) => res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message } });
function refuse(res: Response, error: unknown, operation: string) {
  const known = error as { code?: string; message?: string };
  if (known.code && STATUS[known.code]) return res.status(STATUS[known.code]).json({ success: false, error: { code: known.code, message: known.message } });
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), service: 'api', module: 'reviews', operation, status: 'ERROR', errorType: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : undefined }));
  return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
}

/** GET /api/v1/reviews: the questions that wait for a person, closest deadline first. */
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const type = text(req.query.type);
  if (type && !TASK_TYPES.includes(type as TaskType)) return invalid(res, 'Unknown kind of review task.');
  const whole = (value: unknown, fallback: number, max: number) => Math.min(Math.max(Math.trunc(Number(value)) || fallback, 1), max);
  const page = whole(req.query.page, 1, 100_000), limit = whole(req.query.limit, 25, 100);
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const { tasks, counts, total } = await reviewTasks(actor, { type: (type || undefined) as TaskType | undefined, mine: req.query.mine === 'true', page, limit });
    return res.json({ success: true, data: { tasks, counts, pagination: { page, limit, total } } });
  } catch (error) { return refuse(res, error, 'list'); }
});

/** GET /api/v1/reviews/duplicates/:reference: an incident id, a report id or a tracking number. */
router.get('/duplicates/:reference', async (req: AuthenticatedRequest, res: Response) => {
  const reference = text(req.params.reference);
  if (!reference || reference.length > 60) return invalid(res, 'Enter a tracking number.');
  try { return res.json({ success: true, data: await duplicateReview(await loadPolicyActor(prisma, req.user!.id), reference) }); }
  catch (error) { return refuse(res, error, 'duplicates.read'); }
});

router.post('/duplicates/:id/decision', requirePermission('problems.decide'), async (req: AuthenticatedRequest, res: Response) => {
  const decision = text(req.body.decision), targetId = text(req.body.targetId), reason = text(req.body.reason).slice(0, 500);
  if (!UUID.test(req.params.id) || !UUID.test(targetId) || !['JOIN', 'DIFFERENT'].includes(decision)) return invalid(res, 'Choose the other problem and a decision.');
  if (reason.length < 5) return invalid(res, 'Write a reason of at least 5 characters.');
  try {
    const result = await prisma.$transaction(async (tx) => decideDuplicate(tx, await loadPolicyActor(tx, req.user!.id), { sourceId: req.params.id, targetId, same: decision === 'JOIN', reason }), { maxWait: 15000, timeout: 30000 });
    if (result.decision === 'JOIN') void tellMap(result.incidentId);
    return res.json({ success: true, data: result });
  } catch (error) { return refuse(res, error, 'duplicates.decide'); }
});

router.post('/duplicates/:id/undo', requirePermission('problems.decide'), async (req: AuthenticatedRequest, res: Response) => {
  const reason = text(req.body.reason).slice(0, 500);
  if (!UUID.test(req.params.id)) return invalid(res, 'Choose the joined problem.');
  if (reason.length < 5) return invalid(res, 'Write a reason of at least 5 characters.');
  try {
    const result = await prisma.$transaction(async (tx) => undoJoin(tx, await loadPolicyActor(tx, req.user!.id), { sourceId: req.params.id, reason }), { maxWait: 15000, timeout: 30000 });
    void tellMap(result.incidentId);
    return res.json({ success: true, data: result });
  } catch (error) { return refuse(res, error, 'duplicates.undo'); }
});

export default router;
