import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { noteError } from '../services/errors';
import { cityBySlug, cityOf, openCities, siteOf } from '../services/site';
import { setCityCookie } from '../utils/sessions';

const router = Router();
router.get('/', async (req, res) => {
  try { const [site, cities] = await Promise.all([cityOf(req).then(siteOf), openCities()]); res.set('Cache-Control', 'private, no-cache'); return res.json({ success: true, data: { ...site, cities } }); }
  catch (error) { console.error('Site details failed:', error); return res.status(503).json({ success: false, error: { code: 'SITE_UNAVAILABLE', message: 'This is not available right now.' } }); }
});
/** Kept in a cookie for a year. It says nothing about the person. */
router.post('/city', async (req, res) => {
  const body = z.object({ cityId: z.string().uuid() }).or(z.object({ slug: z.string().max(63) })).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Choose a city.' } });
  try {
    const wanted = 'slug' in body.data ? await cityBySlug(body.data.slug) : body.data.cityId, city = (await openCities()).find((item) => item.id === wanted);
    if (!city) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This city was not found.' } });
    setCityCookie(res, city.id);
    return res.json({ success: true, data: { city: city.name } });
  } catch (error) { console.error('Choosing a city failed:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } }); }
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
