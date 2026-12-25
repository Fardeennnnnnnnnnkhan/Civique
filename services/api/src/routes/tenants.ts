import { Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { addCity, listCities, openCity, renameCity, workIn } from '../services/cities';
import { loadPolicyActor } from '../services/policies';
import type { PolicyActor } from '../services/policies';
import { settingsCity } from '../services/settings';
import { cityBySlug, siteOf } from '../services/site';

const router = Router();
const STATUS: Record<string, number> = { NOT_FOUND: 404, NAME_TAKEN: 409, SLUG_TAKEN: 409, NOT_READY: 409, LAST_CITY: 409 };
const handle = <S extends z.ZodTypeAny>(schema: S, work: (actor: PolicyActor, input: z.output<S>, req: AuthenticatedRequest) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.method === 'GET' ? req.query : req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.' } });
  try { return res.status(status).json({ success: true, data: await work(await loadPolicyActor(prisma, req.user!.id), parsed.data, req) ?? {} }); } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code && STATUS[code]) return res.status(STATUS[code]).json({ success: false, error: { code, message } });
    console.error('City request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
const ID = '([0-9a-fA-F-]{36})', nothing = z.object({}).passthrough(), only = [authenticateJWT, requireRole([UserRole.SUPER_ADMIN])];
const names = z.object({ name: z.string().trim().min(2).max(80), nameHi: z.string().trim().max(80).nullish().transform((value) => value || null), slug: z.string().trim().toLowerCase().max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) });

/** For a link or poster of one city. */
router.get('/public/:slug', async (req, res) => {
  try {
    const cityId = await cityBySlug(req.params.slug);
    if (!cityId) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This city was not found.' } });
    const { city, features } = await siteOf(cityId);
    return res.json({ success: true, data: { city, slug: req.params.slug, features } });
  } catch (error) { console.error('Public city failed:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } }); }
});
router.get('/', ...only, handle(nothing, async (actor) => ({ cities: await listCities((await settingsCity(actor)).id) })));
router.post('/', ...only, handle(names.extend({ copyFrom: z.string().uuid().nullish() }), async (actor, input) => ({ id: await addCity(actor, { ...input, copyFrom: input.copyFrom ?? null }) }), 201));
router.put('/working', ...only, handle(z.object({ cityId: z.string().uuid() }), (actor, { cityId }) => workIn(actor, cityId)));
router.patch(`/:id${ID}`, ...only, handle(names, (actor, input, req) => renameCity(actor, req.params.id, input)));
router.patch(`/:id${ID}/lifecycle`, ...only, handle(z.object({ active: z.boolean(), reason: z.string().trim().min(5).max(500) }), (actor, { active, reason }, req) => openCity(actor, req.params.id, active, reason)));
export default router;
