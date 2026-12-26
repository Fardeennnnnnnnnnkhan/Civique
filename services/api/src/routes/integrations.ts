import { can } from '../services/rbac';
import express, { Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, requirePermission, requireRole } from '../middleware/auth';
import { SAYS, linkReference, listConnections, listReferences, messages, numbersOf, openConflicts, receive, retryDelivery, saveConnection, sendTest, setStatus, settleConflict, trusted, unlinkReference } from '../services/integrations';
import { loadPolicyActor } from '../services/policies';
import type { PolicyActor } from '../services/policies';
import { settingsCity } from '../services/settings';
import { featureGate } from '../services/site';

/** Other systems write here. The signature covers the exact bytes, so they are kept as they came. */
export const webhookRouter = Router();
const incoming = z.object({ externalId: z.string().trim().min(1).max(100), trackingId: z.string().trim().max(60).nullish().transform((value) => value?.toUpperCase() || null), status: z.enum(SAYS).nullish().transform((value) => value ?? null), note: z.string().trim().max(500).nullish().transform((value) => value || null) });
const ANSWER = { ACCEPTED: 202, REPEATED: 200, OLD: 409, ID_REUSED: 409, UNKNOWN_PROBLEM: 422 } as const;
webhookRouter.post('/:provider', rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false }), express.raw({ type: () => true, limit: '100kb' }), async (req: Request, res: Response) => {
  const say = (status: number, code: string, message: string) => res.status(status).json({ success: false, error: { code, message } });
  try {
    const head = (name: string) => String(req.headers[`x-civique-${name}`] ?? '').trim(), body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const headers = { id: head('event-id').slice(0, 200), timestamp: head('timestamp'), sequence: head('sequence'), signature: head('signature') };
    const adapter = /^[a-z0-9-]{2,40}$/.test(req.params.provider) && /^\d{0,18}$/.test(headers.sequence) ? await trusted(req.params.provider, headers, body) : null;
    if (!adapter) return say(401, 'WEBHOOK_SIGNATURE_INVALID', 'This message is not signed correctly.');
    let json: unknown;
    try { json = JSON.parse(body); } catch { return say(400, 'VALIDATION_ERROR', 'This message is not valid JSON.'); }
    const parsed = incoming.safeParse(json);
    if (!parsed.success) return say(400, 'VALIDATION_ERROR', 'This message needs externalId, and a status of RECEIVED, IN_PROGRESS, DONE or REJECTED.');
    const { result } = await receive(adapter, headers, body, parsed.data);
    return ANSWER[result] < 300 ? res.status(ANSWER[result]).json({ success: true, data: { accepted: true, duplicate: result === 'REPEATED' } }) : say(ANSWER[result], result, { OLD: 'A newer message was accepted already.', ID_REUSED: 'This event ID was used for another message.', UNKNOWN_PROBLEM: 'No problem fits this message.' }[result as 'OLD']);
  } catch (error) { console.error('Webhook failed:', error); return say(503, 'WEBHOOK_RETRY', 'Please send this again with the same event ID.'); }
});

const router = Router();
const STATUS: Record<string, number> = { NOT_FOUND: 404, NO_PROBLEM: 404, FORBIDDEN: 403, APPROVAL_REQUIRED: 403, INVALID_STATE: 409, NAME_TAKEN: 409, NUMBER_TAKEN: 409, NO_KEY: 409, BAD_URL: 422 };
const handle = <S extends z.ZodTypeAny>(schema: S, work: (actor: PolicyActor, cityId: string, input: z.output<S>, req: AuthenticatedRequest) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.method === 'GET' ? req.query : req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.' } });
  try {
    const actor = await loadPolicyActor(prisma, req.user!.id);
    return res.status(status).json({ success: true, data: await work(actor, (await settingsCity(actor)).id, parsed.data, req) ?? {} });
  } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code && STATUS[code]) return res.status(STATUS[code]).json({ success: false, error: { code, message } });
    console.error('Connection request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
const ID = '([0-9a-fA-F-]{36})', nothing = z.object({}).passthrough();
const read = [authenticateJWT, requireRole([UserRole.CITY_ADMIN, UserRole.COMMISSIONER, UserRole.SUPER_ADMIN])], change = [authenticateJWT, requirePermission('settings.manage')];
const everyone = [authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN])];
const connection = z.object({ name: z.string().trim().min(2).max(80), url: z.string().trim().max(500).nullish().transform((value) => value || null) });
router.use(featureGate('integrations'));
router.get('/adapters', ...read, handle(nothing, async (actor, cityId) => ({ adapters: await listConnections(cityId), mayStart: actor.role === UserRole.SUPER_ADMIN, mayChange: await can(actor.role, 'settings.manage') })));
router.post('/adapters', ...change, handle(connection.extend({ provider: z.string().trim().toLowerCase().regex(/^[a-z0-9](-?[a-z0-9]){1,39}$/) }), async (actor, cityId, input) => ({ id: await saveConnection(actor, cityId, null, input) }), 201));
router.put(`/adapters/:id${ID}`, ...change, handle(connection, async (actor, cityId, input, req) => ({ id: await saveConnection(actor, cityId, req.params.id, { ...input, provider: '' }) })));
router.patch(`/adapters/:id${ID}/status`, ...change, handle(z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'DISABLED']), approvalReference: z.string().trim().max(200).nullish() }), (actor, cityId, input, req) => setStatus(actor, cityId, req.params.id, input.status, input.approvalReference ?? null)));
router.post(`/adapters/:id${ID}/test`, ...change, handle(nothing, (actor, cityId, _input, req) => sendTest(actor, cityId, req.params.id), 202));
router.get('/messages', ...read, handle(nothing, (_actor, cityId) => messages(cityId)));
router.post(`/deliveries/:id${ID}/retry`, ...change, handle(nothing, (_actor, cityId, _input, req) => retryDelivery(cityId, req.params.id)));
router.get('/conflicts', ...read, handle(nothing, async (_actor, cityId) => ({ conflicts: await openConflicts(cityId) })));
router.post(`/conflicts/:id${ID}/resolve`, ...read, handle(z.object({ resolution: z.string().trim().min(5).max(500) }), (actor, cityId, input, req) => settleConflict(actor, cityId, req.params.id, input.resolution)));
router.get('/references', ...read, handle(z.object({ search: z.string().trim().max(100).default('') }), async (_actor, cityId, { search }) => ({ references: await listReferences(cityId, search) })));
router.post('/references', ...change, handle(z.object({ adapterId: z.string().uuid(), externalId: z.string().trim().min(1).max(100), trackingId: z.string().trim().min(3).max(60) }), (actor, cityId, input) => linkReference(actor, cityId, input), 201));
router.delete(`/references/:id${ID}`, ...change, handle(nothing, (actor, cityId, _input, req) => unlinkReference(actor, cityId, req.params.id)));
router.get(`/incidents/:id${ID}`, ...everyone, async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json({ success: true, data: { numbers: await numbersOf(await loadPolicyActor(prisma, req.user!.id), req.params.id) } }); }
  catch (error) { const missing = (error as { code?: string }).code === 'NOT_FOUND'; if (!missing) console.error('Numbers failed:', error); return res.status(missing ? 404 : 500).json({ success: false, error: { code: missing ? 'NOT_FOUND' : 'SERVER_ERROR', message: missing ? 'This was not found.' : 'This did not work. Please try again.' } }); }
});
export default router;
