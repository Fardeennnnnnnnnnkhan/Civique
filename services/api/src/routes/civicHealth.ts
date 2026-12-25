import { Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { healthOf, policyOf, saveWeights, wardHealth } from '../services/civicHealth';
import { HEALTH_PARTS } from '../services/civicHealthPolicy';
import type { HealthWeights } from '../services/civicHealthPolicy';
import { loadPolicyActor } from '../services/policies';
import { settingsCity } from '../services/settings';
import { cityOf, siteOf } from '../services/site';

const router = Router();
const fail = (res: Response, status: number, code: string, message: string) => res.status(status).json({ success: false, error: { code, message } });
const guard = (work: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) => async (req: AuthenticatedRequest, res: Response) => {
  try { await work(req, res); } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code === 'VALIDATION_ERROR') return fail(res, 400, code, message);
    if (code === 'CHANGED') return fail(res, 409, code, message);
    if (code === 'NOT_FOUND') return fail(res, 404, code, message);
    console.error('Civic health failed:', error);
    return fail(res, 500, 'CIVIC_HEALTH_FAILED', 'The scores could not be counted.');
  }
};
router.get('/wards', guard(async (req, res) => { const { cityId, city } = await siteOf(await cityOf(req)); return cityId ? res.json({ success: true, data: { name: city, ...await healthOf(cityId) } }) : fail(res, 404, 'CITY_NOT_FOUND', 'No city is set up.'); }));
router.get('/wards/:id([0-9a-fA-F-]{36})', guard(async (req, res) => { const cityId = await cityOf(req), found = cityId && await wardHealth(cityId, req.params.id); return found ? res.json({ success: true, data: found }) : fail(res, 404, 'WARD_NOT_FOUND', 'This ward was not found.'); }));

/* How much each part counts. The people who set up the city decide, and see the effect first. */
const admins = [authenticateJWT, requireRole([UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN])];
const weights = z.object(Object.fromEntries(HEALTH_PARTS.map((part) => [part, z.number().min(0).max(1)])) as Record<(typeof HEALTH_PARTS)[number], z.ZodNumber>).strict();
const asked = async (req: AuthenticatedRequest) => { const actor = await loadPolicyActor(prisma, req.user!.id); return { actor, city: await settingsCity(actor) }; };
router.get('/weights', ...admins, guard(async (req, res) => { const { city } = await asked(req), { weights: used } = await healthOf(city.id); return res.json({ success: true, data: { policy: (await policyOf(prisma, city.id))?.id ?? null, weights: used } }); }));
router.post('/weights/preview', ...admins, guard(async (req, res) => {
  const body = z.object({ weights }).safeParse(req.body);
  if (!body.success) return fail(res, 400, 'VALIDATION_ERROR', 'Every part needs a number from 0 to 100.');
  const { city } = await asked(req), [now, then] = await Promise.all([healthOf(city.id), healthOf(city.id, new Date(), body.data.weights as HealthWeights)]), before = new Map(now.wards.map((ward) => [ward.id, ward.score]));
  return res.json({ success: true, data: { city: { before: now.city.score, after: then.city.score }, wards: then.wards.filter((ward) => ward.score !== null).map((ward) => ({ id: ward.id, name: ward.name, before: before.get(ward.id) ?? null, after: ward.score })) } });
}));
router.put('/weights', ...admins, guard(async (req, res) => {
  const body = z.object({ policy: z.string().uuid().nullable(), weights }).safeParse(req.body);
  if (!body.success) return fail(res, 400, 'VALIDATION_ERROR', 'Every part needs a number from 0 to 100.');
  const { actor, city } = await asked(req);
  await saveWeights(actor, city.id, body.data.policy, body.data.weights as HealthWeights);
  return res.json({ success: true, data: {} });
}));
export default router;
