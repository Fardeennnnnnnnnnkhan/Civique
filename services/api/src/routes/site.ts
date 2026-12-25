import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { noteError } from '../services/errors';
import { siteOf } from '../services/site';

const router = Router();
router.get('/', async (_req, res) => {
  try { const { cityId: _id, ...site } = await siteOf(); res.set('Cache-Control', 'no-cache'); return res.json({ success: true, data: site }); }
  catch (error) { console.error('Site details failed:', error); return res.status(503).json({ success: false, error: { code: 'SITE_UNAVAILABLE', message: 'This is not available right now.' } }); }
});
/** A page that broke tells what happened. It sends no words of the person, no address and no account. */
const problem = z.object({ place: z.string().max(200), message: z.string().max(500) });
router.post('/problems', rateLimit({ windowMs: 10 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false }), async (req, res) => {
  const body = problem.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'This could not be read.' } });
  await noteError('web', body.data.place.split(/[?#]/)[0], body.data.message);
  return res.status(204).end();
});
export default router;
