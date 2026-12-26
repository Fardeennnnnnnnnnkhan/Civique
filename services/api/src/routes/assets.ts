import { Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT, officialNeeds, requireRole } from '../middleware/auth';
import { ASSET_KINDS, CONDITIONS, WORK, addWork, applyImport, assetsFor, importsOf, linkAsset, listAssets, oneAsset, previewImport, publicAsset, retireAsset, saveAsset, undoImport, unlinkAsset } from '../services/assets';
import type { AssetKind } from '../services/assets';
import { loadPolicyActor } from '../services/policies';
import type { PolicyActor } from '../services/policies';
import { settingsCity } from '../services/settings';
import { featureGate } from '../services/site';

const router = Router();
const OFFICIALS = [UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];
const STATUS: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, CHANGED: 409, INVALID_STATE: 409, CODE_TAKEN: 409, VALIDATION_ERROR: 400, OUT_OF_SERVICE_AREA: 400, INVALID_FILE: 422 };
const handle = <S extends z.ZodTypeAny>(schema: S, work: (actor: PolicyActor, input: z.output<S>, req: AuthenticatedRequest) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.method === 'GET' ? req.query : req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.' } });
  try { return res.status(status).json({ success: true, data: await work(await loadPolicyActor(prisma, req.user!.id), parsed.data, req) ?? {} }); } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    if (code && STATUS[code]) return res.status(STATUS[code]).json({ success: false, error: { code, message } });
    console.error('Asset request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
const nothing = z.object({}).passthrough(), ID = '([0-9a-fA-F-]{36})', kind = z.enum(Object.keys(ASSET_KINDS) as [AssetKind, ...AssetKind[]]), condition = z.enum(CONDITIONS), reason = z.string().trim().min(5).max(500);
const day = z.string().refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()));
const asset = z.object({ kind, code: z.string().trim().min(1).max(60), name: z.string().trim().min(2).max(160), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), condition, departmentId: z.string().uuid().nullable(), installedAt: day.nullable() });

router.use('/assets', featureGate('assets'));
/** The code on a lamp post leads here. */
router.get(`/assets/public/:id${ID}`, async (req, res) => {
  try { const found = await publicAsset(req.params.id); return found ? res.json({ success: true, data: { asset: found } }) : res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This was not found.' } }); }
  catch (error) { console.error('Public asset failed:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } }); }
});
const officials = [authenticateJWT, requireRole(OFFICIALS)];
router.get('/assets', ...officials, handle(z.object({ search: z.string().trim().max(100).default(''), kind: kind.or(z.literal('')).optional(), condition: condition.or(z.literal('')).optional(), retired: z.enum(['true', 'false']).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) }), (actor, query) => listAssets(actor, { ...query, kind: query.kind || null, condition: query.condition || null, retired: query.retired === 'true' })));
router.post('/assets', ...officials, handle(asset, async (actor, input) => ({ id: await saveAsset(actor, (await settingsCity(actor)).id, null, input, null) }), 201));
router.get('/assets/imports', ...officials, handle(nothing, async (actor) => ({ imports: await importsOf((await settingsCity(actor)).id) })));
router.post('/assets/imports', ...officials, handle(z.object({ name: z.string().trim().min(1).max(200), text: z.string().min(1).max(5_000_000) }), async (actor, input) => previewImport(actor, (await settingsCity(actor)).id, input.name, input.text), 201));
router.post(`/assets/imports/:id${ID}/apply`, ...officials, handle(nothing, (actor, _input, req) => applyImport(actor, req.params.id)));
router.post(`/assets/imports/:id${ID}/rollback`, ...officials, handle(nothing, (actor, _input, req) => undoImport(actor, req.params.id)));
router.get(`/assets/:id${ID}`, ...officials, handle(nothing, (actor, _input, req) => oneAsset(actor, req.params.id)));
router.put(`/assets/:id${ID}`, ...officials, handle(asset.extend({ version: z.number().int() }), async (actor, { version, ...input }, req) => ({ id: await saveAsset(actor, (await settingsCity(actor)).id, req.params.id, input, version) })));
router.post(`/assets/:id${ID}/retire`, ...officials, handle(z.object({ retired: z.boolean(), reason }), (actor, input, req) => retireAsset(actor, req.params.id, input.retired, input.reason)));
router.post(`/assets/:id${ID}/maintenance-events`, ...officials, handle(z.object({ kind: z.enum(WORK), notes: z.string().trim().min(5).max(1000), condition: condition.nullable(), on: day.optional() }), (actor, { on, ...input }, req) => {
  // Work on a day counts from noon, or from now when the day is today.
  const at = on ? new Date(Math.min(Date.now(), new Date(`${on}T12:00:00+05:30`).getTime())) : new Date();
  return addWork(actor, req.params.id, { ...input, at });
}, 201));

const forIncidents = [featureGate('assets'), authenticateJWT, requireRole([UserRole.FIELD_WORKER, ...OFFICIALS])];
const changeLinks = [...forIncidents, officialNeeds('problems.decide')];
router.get(`/incidents/:id${ID}/assets`, ...forIncidents, handle(nothing, (actor, _input, req) => assetsFor(actor, req.params.id)));
router.post(`/incidents/:id${ID}/asset-links`, ...changeLinks, handle(z.object({ assetId: z.string().uuid() }), (actor, input, req) => linkAsset(actor, req.params.id, input.assetId), 201));
router.delete(`/incidents/:id${ID}/asset-links/:link${ID}`, ...changeLinks, handle(nothing, (actor, _input, req) => unlinkAsset(actor, req.params.id, req.params.link)));
export default router;
