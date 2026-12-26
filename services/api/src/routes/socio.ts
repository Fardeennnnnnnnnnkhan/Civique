import { NextFunction, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, identifyUser, requirePermission, requireRole } from '../middleware/auth';
import { appeal, cases, cityUpdate, claims, comment, complain, decide, editComment, feed, follow, hidePerson, mark, myPage, onePost, publish, reviewAppeal, reviewClaim, setAlias, showPerson, withdraw } from '../services/community';
import type { Reader } from '../services/community';
import { loadPolicyActor } from '../services/policies';
import { cityOf } from '../services/site';
import { perPerson } from '../utils/limits';
import { ACTIONS, REASONS } from '../services/socioPolicy';

const router = Router();
const STATUS: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, PAUSED: 403, EMAIL_NOT_VERIFIED: 403, SAME_PERSON: 403, TOO_MANY: 429, LOCKED: 409, INVALID_STATE: 409, PUBLISHED: 409, HIDDEN: 409, ALIAS_TAKEN: 409, OWN_POST: 409, CONTACT: 422, LINK: 422, SHORT: 422, LONG: 422, ALIAS: 422, ALIAS_OFFICIAL: 422, CONSENT: 422 };
const handle = <S extends z.ZodTypeAny>(schema: S, work: (req: AuthenticatedRequest, input: z.output<S>) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.method === 'GET' ? req.query : req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.' } });
  try { return res.status(status).json({ success: true, data: await work(req, parsed.data) ?? {} }); } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code && STATUS[code]) return res.status(STATUS[code]).json({ success: false, error: { code, message } });
    console.error('Community request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
/** Everyone may read. Someone who is signed in also sees the own marks. */
const maybe = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => { try { await identifyUser(req); next(); } catch (error) { next(error); } };
const reader = (req: AuthenticatedRequest): Reader => (req.user ? { id: req.user.id, role: req.user.role as UserRole } : null);
// Counted per person: many phones share one internet address.
const citizen = [authenticateJWT, requireRole([UserRole.CITIZEN]), rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => perPerson(req), standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'TOO_MANY', message: 'Please wait a minute.' } } })];
const official = [authenticateJWT, requireRole([UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN]), requirePermission('moderation.manage')];
const ID = '([0-9a-fA-F-]{36})', nothing = z.object({}).passthrough(), uuid = z.string().uuid(), reason = z.string().trim().min(5).max(500), flag = z.enum(['true', 'false']).optional();
const target = z.object({ postId: uuid.nullish().transform((value) => value ?? null), commentId: uuid.nullish().transform((value) => value ?? null) });
const one = (value: { postId: string | null; commentId: string | null }) => { if (Boolean(value.postId) === Boolean(value.commentId)) throw Object.assign(new Error('This is gone already.'), { code: 'NOT_FOUND' }); return value; };

router.get('/', maybe, handle(z.object({ sort: z.enum(['new', 'support']).default('new'), category: z.string().max(40).optional(), wardId: uuid.or(z.literal('')).optional(), state: z.enum(['open', 'fixed', '']).optional(), saved: flag, following: flag, search: z.string().trim().max(100).default(''), cursor: z.string().max(200).optional() }), async (req, query) => {
  return feed((await cityOf(req))!, reader(req), { ...query, category: query.category || null, wardId: query.wardId || null, state: query.state || null, saved: query.saved === 'true', following: query.following === 'true', cursor: query.cursor || null });
}));
router.get('/me', ...citizen, handle(nothing, (req) => myPage(req.user!.id)));
router.put('/me/alias', ...citizen, handle(z.object({ alias: z.string().trim().max(60) }), (req, { alias }) => setAlias(req.user!.id, alias)));
router.get(`/posts/:id${ID}`, maybe, handle(nothing, (req) => onePost(req.params.id, reader(req))));
router.post('/publish', ...citizen, handle(z.object({ reportId: uuid, text: z.string().max(2000), consent: z.string().max(60) }), async (req, input) => ({ id: await publish(req.user!.id, input.reportId, input.text, input.consent) }), 201));
router.post(`/posts/:id${ID}/revoke`, ...citizen, handle(nothing, (req) => withdraw(req.user!.id, req.params.id)));
for (const [path, kind] of [['reactions', 'support'], ['corroborations', 'affected'], ['save', 'saved']] as const) {
  router.post(`/posts/:id${ID}/${path}`, ...citizen, handle(nothing, (req) => mark(reader(req)!, req.params.id, kind, true), 201));
  router.delete(`/posts/:id${ID}/${path}`, ...citizen, handle(nothing, (req) => mark(reader(req)!, req.params.id, kind, false)));
}
router.post(`/posts/:id${ID}/comments`, ...citizen, handle(z.object({ body: z.string().max(2000), parentId: uuid.nullish() }), async (req, input) => ({ id: await comment(reader(req)!, req.params.id, input.body, input.parentId ?? null) }), 201));
router.patch(`/comments/:id${ID}`, ...citizen, handle(z.object({ body: z.string().max(2000) }), (req, input) => editComment(req.user!.id, req.params.id, input.body)));
router.delete(`/comments/:id${ID}`, ...citizen, handle(nothing, (req) => editComment(req.user!.id, req.params.id, null)));
const scope = z.object({ scopeType: z.enum(['WARD', 'CATEGORY', 'STATUS']), scopeKey: z.string().trim().min(1).max(60) });
router.post('/follows', ...citizen, handle(scope, (req, input) => follow(req.user!.id, input.scopeType, input.scopeKey, true), 201));
router.delete('/follows/:scopeType(WARD|CATEGORY|STATUS)/:scopeKey', ...citizen, handle(nothing, (req) => follow(req.user!.id, req.params.scopeType as 'WARD', req.params.scopeKey, false)));
router.post('/content-reports', ...citizen, handle(target.extend({ reason: z.enum(REASONS), note: z.string().trim().max(300).nullish() }), (req, input) => complain(reader(req)!, one(input), input.reason, input.note ?? null), 201));
router.post('/controls', ...citizen, handle(target, (req, input) => hidePerson(reader(req)!, one(input)), 201));
router.post('/controls/remove', ...citizen, handle(z.object({ alias: z.string().max(60) }), (req, input) => showPerson(req.user!.id, input.alias)));
router.post(`/cases/:id${ID}/appeal`, ...citizen, handle(z.object({ reason }), (req, input) => appeal(req.user!.id, req.params.id, input.reason), 201));

router.post(`/posts/:id${ID}/updates`, ...official, handle(z.object({ message: z.string().trim().min(5).max(500) }), async (req, input) => cityUpdate(await loadPolicyActor(prisma, req.user!.id), req.params.id, input.message), 201));
router.get('/moderation', ...official, handle(z.object({ state: z.enum(['open', 'appeals', 'done']).default('open') }), async (req, { state }) => {
  const actor = await loadPolicyActor(prisma, req.user!.id), [shown, open, appeals, affected] = await Promise.all([cases(actor, state), cases(actor, 'open'), cases(actor, 'appeals'), claims(actor)]);
  return { cases: shown, claims: affected, counts: { open: open.length, appeals: appeals.length, affected: affected.length } };
}));
router.post(`/moderation/:id${ID}/decision`, ...official, handle(z.object({ action: z.enum(ACTIONS), reason, text: z.string().max(2000).nullish() }), async (req, input) => decide(await loadPolicyActor(prisma, req.user!.id), req.params.id, input.action, input.reason, input.text ?? null)));
router.post(`/moderation/:id${ID}/appeal`, ...official, handle(z.object({ restore: z.boolean(), reason }), async (req, input) => reviewAppeal(await loadPolicyActor(prisma, req.user!.id), req.params.id, input.restore, input.reason)));
router.post(`/moderation/affected/:id${ID}`, ...official, handle(z.object({ ref: z.string().regex(/^[0-9a-f]{32}$/), confirmed: z.boolean() }), async (req, input) => reviewClaim(await loadPolicyActor(prisma, req.user!.id), req.params.id, input.ref, input.confirmed)));
export default router;
