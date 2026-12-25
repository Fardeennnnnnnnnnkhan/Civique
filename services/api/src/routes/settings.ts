import express, { Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requireRole } from '../middleware/auth';
import { noteError } from '../services/errors';
import { loadPolicyActor } from '../services/policies';
import { addException, allSettings, previewErasing, removeException, retryMessages, saveAlerts, saveContact, saveDepartment, saveFeatures, saveRouting, saveRules, saveTypes, seeErrors, settingsCity, systemState } from '../services/settings';
import { checkWardMap, replaceWardMap, undoWardMap } from '../services/wardMap';

const router = Router();
const STATUS: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, CHANGED: 409, INVALID_STATE: 409, NAME_TAKEN: 409, VALIDATION_ERROR: 400, INVALID_FILE: 422 };
// Only the city admin changes how the city works. The commissioner reads the history of it.
router.use(authenticateJWT, requireRole([UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]));
// A ward map is larger than other requests, so this limit applies here only and after the sign-in check.
router.use('/wards', express.json({ limit: '12mb' }));
router.use(express.json({ limit: '1mb' }));

type Context = { actor: Awaited<ReturnType<typeof loadPolicyActor>>; city: { id: string; name: string } };
/** Signs in, finds the city, checks the input and answers. Errors that people can act on keep their code. */
const handle = <S extends z.ZodTypeAny>(schema: S, work: (context: Context, input: z.output<S>, req: AuthenticatedRequest) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.' } });
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    const city = await settingsCity(actor, typeof req.query.cityId === 'string' ? z.string().uuid().catch('').parse(req.query.cityId) || undefined : undefined);
    return res.status(status).json({ success: true, data: await work({ actor, city }, parsed.data, req) ?? {} });
  } catch (error) {
    const { code, message, details } = error as { code?: string; message: string; details?: string[] };
    if (code && STATUS[code]) return res.status(STATUS[code]).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
    console.error('Settings request failed:', error);
    void noteError('api', 'settings', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
const nothing = z.object({}).passthrough();
const id = z.string().uuid(), mark = z.string().regex(/^[0-9a-f]{16}$/), hours = z.number().int().min(1).max(720), name = z.string().trim().min(2).max(80);
const day = z.string().refine((value) => { const at = new Date(`${value}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value; });
const ways = z.object({ app: z.boolean(), email: z.boolean() });

router.get('/', handle(nothing, ({ city }) => allSettings(city)));
router.put('/types', handle(z.object({ mark, types: z.record(z.object({ active: z.boolean(), aiSuggests: z.boolean() })) }), ({ actor, city }, input) => saveTypes(actor, city.id, input.mark, input.types)));
router.put('/routing', handle(z.object({ mark, usual: z.record(id) }), ({ actor, city }, input) => saveRouting(actor, city.id, input.mark, input.usual)));
router.post('/routing/exceptions', handle(z.object({ type: z.string().max(40), wardId: id, departmentId: id }), ({ actor, city }, input) => addException(actor, city.id, input.type, input.wardId, input.departmentId), 201));
router.delete('/routing/exceptions/:id([0-9a-fA-F-]{36})', handle(nothing, ({ actor, city }, _input, req) => removeException(actor, city.id, req.params.id)));
router.put('/rules', handle(z.object({ mark, hours: z.record(id, hours), warningHours: z.union([z.literal(4), z.literal(8)]), zoneLateHours: hours, cityLateHours: hours, stopOnDaysOff: z.boolean(), holidays: z.array(day).max(100) }), ({ actor, city }, { mark: seen, ...rules }) => saveRules(actor, city.id, seen, rules as Parameters<typeof saveRules>[3])));
router.put('/alerts', handle(z.object({ mark, staff: z.record(ways), citizens: z.record(ways) }), ({ actor, city }, input) => saveAlerts(actor, city.id, input.mark, { staff: input.staff, citizens: input.citizens })));
router.put('/contact', handle(z.object({ mark, supportEmail: z.string().trim().email().max(254).nullable(), keepMonths: z.number().int().min(6).max(120).nullable() }), ({ actor, city }, { mark: seen, ...input }) => saveContact(actor, city.id, seen, input)));
router.post('/contact/preview', handle(z.object({ keepMonths: z.number().int().min(6).max(120) }), ({ city }, input) => previewErasing(city.id, input.keepMonths)));
router.put('/features', handle(z.object({ mark, features: z.record(z.boolean()) }), ({ actor, city }, input) => saveFeatures(actor, city.id, input.mark, input.features)));
router.post('/departments', handle(z.object({ name }), ({ actor, city }, input) => saveDepartment(actor, city.id, null, input.name), 201));
router.patch('/departments/:id([0-9a-fA-F-]{36})', handle(z.object({ name }), ({ actor, city }, input, req) => saveDepartment(actor, city.id, req.params.id, input.name)));

router.post('/wards/check', handle(z.object({ file: z.unknown() }), ({ city }, input) => checkWardMap(city.id, input.file)));
router.post('/wards/replace', handle(z.object({ file: z.unknown(), name: z.string().max(200), checksum: z.string().length(64) }), ({ actor, city }, input) => replaceWardMap(actor, city.id, input.file, input.name, input.checksum)));
router.post('/wards/undo', handle(nothing, ({ actor, city }) => undoWardMap(actor, city.id)));

router.get('/system', handle(nothing, () => systemState()));
router.post('/system/errors/seen', handle(z.object({ fingerprints: z.array(z.string().length(32)).max(50) }), ({ actor, city }, input) => seeErrors(actor, city.id, input.fingerprints)));
router.post('/system/retry', handle(nothing, ({ actor, city }) => retryMessages(actor, city.id)));

export default router;
