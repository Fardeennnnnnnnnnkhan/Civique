import { perPerson } from '../utils/limits';
import { Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requirePermission } from '../middleware/auth';
import { HISTORY_EXPORT_LIMIT, KINDS, checkHistory, historyCsv, listHistory } from '../services/history';
import { loadPolicyActor } from '../services/policies';
import { PERMISSIONS } from '../services/rbac';

/** Reading only. No route changes or removes an entry. */
const router = Router();
router.use(authenticateJWT, requirePermission(PERMISSIONS.AUDIT_READ));
const filter = { kind: z.enum(KINDS).or(z.literal('')).optional().transform((kind) => kind || null), search: z.string().trim().max(100).default('') };
const listQuery = z.object({ ...filter, page: z.coerce.number().int().min(1).max(100_000).default(1), limit: z.coerce.number().int().min(1).max(50).default(25) }), exportQuery = z.object(filter);
const heavy = rateLimit({ windowMs: 5 * 60_000, max: 20, keyGenerator: (req) => perPerson(req), standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Please wait a few minutes before you do this again.' } } });

const handle = (work: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) => async (req: AuthenticatedRequest, res: Response) => {
  try { await work(req, res); } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ success: false, error: { code: 'INVALID_FILTER', message: 'This filter does not exist.' } });
    console.error('History request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'The history could not be read.' } });
  }
};
router.get('/', handle(async (req, res) => { const query = listQuery.parse(req.query); res.json({ success: true, data: await listHistory(await loadPolicyActor(prisma, req.user!.id), query) }); }));
router.get('/export', heavy, handle(async (req, res) => {
  const csv = await historyCsv(await loadPolicyActor(prisma, req.user!.id), exportQuery.parse(req.query));
  if (csv === null) return res.status(422).json({ success: false, error: { code: 'EXPORT_TOO_LARGE', message: `A file holds up to ${HISTORY_EXPORT_LIMIT} entries. Narrow the list first.` } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="civique-history-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(csv);
}));
router.post('/check', heavy, handle(async (req, res) => res.json({ success: true, data: await checkHistory(await loadPolicyActor(prisma, req.user!.id)) })));
export default router;
