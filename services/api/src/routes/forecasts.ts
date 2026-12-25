import { Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { failingAssets, forecastFor, sayFeedback } from '../services/forecasts';
import { loadPolicyActor } from '../services/policies';
import { settingsCity } from '../services/settings';
import { siteOf } from '../services/site';

/** Officials only. A prediction assigns nothing, ranks nothing and closes nothing. */
const router = Router();
router.use(authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]));
const guard = (work: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) => async (req: AuthenticatedRequest, res: Response) => {
  try { await work(req, res); } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code === 'NOT_FOUND') return res.status(404).json({ success: false, error: { code, message } });
    console.error('Forecast failed:', error);
    return res.status(500).json({ success: false, error: { code: 'FORECAST_FAILED', message: 'The prediction could not be made.' } });
  }
};
router.get('/', guard(async (req, res) => {
  const actor = await loadPolicyActor(prisma, req.user!.id), city = await settingsCity(actor), { features } = await siteOf(city.id);
  const [forecast, assets] = await Promise.all([forecastFor(actor, city.id), features.assets ? failingAssets(actor, city.id) : null]);
  return res.json({ success: true, data: { ...forecast, assets } });
}));
router.post('/:id([0-9a-fA-F-]{36})/feedback', guard(async (req, res) => {
  const body = z.object({ feedback: z.enum(['USEFUL', 'NOT_USEFUL']), notes: z.string().trim().max(500).nullish() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Say whether it was useful.' } });
  const actor = await loadPolicyActor(prisma, req.user!.id);
  await sayFeedback(actor, (await settingsCity(actor)).id, req.params.id, body.data.feedback, body.data.notes || null);
  return res.status(201).json({ success: true, data: {} });
}));
export default router;
