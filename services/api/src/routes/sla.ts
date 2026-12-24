import { Router, Response } from 'express';
import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { DEADLINE_TABS, deadlineHistory, listDeadlines, runDeadlines } from '../services/deadlines';
import type { DeadlineTab } from '../services/deadlines';
import { loadPolicyActor } from '../services/policies';

const router = Router();
const officials = [UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];
const retired = (_req: AuthenticatedRequest, res: Response) => res.status(410).json({ success: false, error: { code: 'MOVED', message: 'Use /incidents/:id/deadline/pause or /resume.' } });
const pageOf = (query: Record<string, unknown>) => ({ page: Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 10_000), limit: Math.min(Math.max(Math.trunc(Number(query.limit)) || 25, 1), 100) });
const failed = (res: Response, error: unknown) => { console.error('Failed to load deadlines:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load the deadlines.' } }); };

/** Checks every clock now instead of at the next round. */
router.post('/evaluate', authenticateJWT, requireRole([UserRole.CITY_ADMIN, UserRole.COMMISSIONER, UserRole.SUPER_ADMIN]), async (_req, res) => { try { return res.json({ success: true, data: await runDeadlines() }); } catch (error) { return failed(res, error); } });

router.get('/deadlines', authenticateJWT, requireRole(officials), async (req: AuthenticatedRequest, res: Response) => {
  const tab = (req.query.tab ?? 'late') as DeadlineTab;
  if (!DEADLINE_TABS.includes(tab)) return res.status(400).json({ success: false, error: { code: 'INVALID_FILTER', message: 'Invalid tab.' } });
  const { page, limit } = pageOf(req.query);
  try { return res.json({ success: true, data: await listDeadlines(await loadPolicyActor(prisma, req.user!.id), tab, page, limit) }); } catch (error) { return failed(res, error); }
});
router.get('/deadlines/history', authenticateJWT, requireRole(officials), async (req: AuthenticatedRequest, res: Response) => {
  const { page, limit } = pageOf(req.query);
  try { return res.json({ success: true, data: await deadlineHistory(await loadPolicyActor(prisma, req.user!.id), page, limit) }); } catch (error) { return failed(res, error); }
});

// These did not check the area of the official. Their replacements do.
router.post('/:incidentId/pause', authenticateJWT, retired);
router.post('/:incidentId/resume', authenticateJWT, retired);

export default router;
