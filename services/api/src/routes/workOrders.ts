import { Router, Response } from 'express';
import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { createSignedMediaUrl } from '../utils/supabase';
import { openJobs, sentRepairs } from '../services/workerJobs';
import { withoutReporter } from '../utils/reporterPrivacy';

const router = Router();
const failed = (res: Response, error: unknown) => { console.error('Failed to load field jobs:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load your jobs.' } }); };
/** The open jobs of this field worker, complete enough to work without signal. */
router.get('/open', authenticateJWT, requireRole([UserRole.FIELD_WORKER]), async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json({ success: true, data: { jobs: await openJobs(req.user!.id) } }); } catch (error) { return failed(res, error); }
});
/** The repairs this field worker sent and what happened next. */
router.get('/sent', authenticateJWT, requireRole([UserRole.FIELD_WORKER]), async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json({ success: true, data: { repairs: await sentRepairs(req.user!.id) } }); } catch (error) { return failed(res, error); }
});
router.get('/', authenticateJWT, requireRole([UserRole.FIELD_WORKER]), async (req: AuthenticatedRequest, res: Response) => {
  const orders = await prisma.workOrder.findMany({ where: { workerId: req.user!.id }, include: { incident: { include: { ward: true, reports: { select: { title: true }, orderBy: { createdAt: 'asc' }, take: 1 } } } }, orderBy: { assignedAt: 'desc' } });
  res.json({ success: true, data: { workOrders: orders } });
});
router.get('/:id', authenticateJWT, requireRole([UserRole.FIELD_WORKER]), async (req: AuthenticatedRequest, res: Response) => {
  const order = await prisma.workOrder.findFirst({ where: { id: req.params.id, workerId: req.user!.id }, include: { incident: { include: { ward: true, reports: { orderBy: { createdAt: 'asc' }, take: 1 } } } } });
  if (!order) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Work order not found.' } });
  const report = order.incident.reports[0];
  res.json({ success: true, data: { workOrder: { ...order, incident: { ...order.incident, reports: report ? [{ ...withoutReporter(report), photoUrl: await createSignedMediaUrl(report.photoUrl).catch(() => null) }] : [] } } } });
});
export default router;

