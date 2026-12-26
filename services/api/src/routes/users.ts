import { Router, Response } from 'express';
import { prisma } from '../db';
import { UserRole } from '@prisma/client';
import { AuthenticatedRequest, authenticateJWT, requirePermission, requireRole } from '../middleware/auth';
import { PERMISSIONS, permissionCatalog } from '../services/rbac';
import { userScope } from '../utils/scope';
import { z } from 'zod';
import { ACCESS, STAFF_ROLES, changeRole, createPerson, newTemporaryPassword, listPeople, onePerson, peopleStatus, resetTwoStep, setAccess, signOutEverywhere } from '../services/people';
import { readRoleRights, saveRoleRights } from '../services/roleRights';
import { loadPolicyActor } from '../services/policies';

const router = Router();

router.get('/permissions/catalog', authenticateJWT, requirePermission(PERMISSIONS.ROLES_READ), async (_req: AuthenticatedRequest, res: Response) => res.json({ success: true, data: { permissions: permissionCatalog() } }));

router.get('/roles', authenticateJWT, requirePermission(PERMISSIONS.ROLES_READ), async (req: AuthenticatedRequest, res: Response) => {
  const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { cityId: true, role: true } });
  if (!actor) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Active account required.' } });
  try {
    const roles = await prisma.$queryRaw<Array<{ id: string; name: string; key: string; cityId: string | null; protected: boolean; description: string | null }>>`SELECT id,name,key,city_id "cityId",protected,description FROM roles WHERE active=true AND (city_id IS NULL OR city_id=${actor.cityId}::uuid) ORDER BY protected DESC,name ASC`;
    if (roles.length) return res.json({ success: true, data: { roles } });
    const names: Record<string, string> = { SUPER_ADMIN: 'Super Administrator', CITY_ADMIN: 'City Administrator', COMMISSIONER: 'Commissioner', ZONAL_OFFICER: 'Zonal Officer', DEPARTMENT_HEAD: 'Department Head', WARD_OFFICER: 'Ward Officer', FIELD_WORKER: 'Field Worker', CITIZEN: 'Citizen' };
    return res.json({ success: true, data: { roles: Object.entries(names).map(([key, name]) => ({ id: `legacy-${key}`, name, key, cityId: null, protected: true, description: 'Protected system role. Apply migration 0021 to manage persistent assignments.', permissions: [] })) } });
  } catch {
    const names: Record<string, string> = { SUPER_ADMIN: 'Super Administrator', CITY_ADMIN: 'City Administrator', COMMISSIONER: 'Commissioner', ZONAL_OFFICER: 'Zonal Officer', DEPARTMENT_HEAD: 'Department Head', WARD_OFFICER: 'Ward Officer', FIELD_WORKER: 'Field Worker', CITIZEN: 'Citizen' };
    return res.json({ success: true, data: { roles: Object.entries(names).map(([key, name]) => ({ id: `legacy-${key}`, name, key, cityId: null, protected: true, description: 'Protected system role. Apply migration 0021 to manage persistent assignments.', permissions: [] })) } });
  }
});

router.post('/roles', authenticateJWT, requirePermission(PERMISSIONS.ROLES_MANAGE), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80), key: z.string().regex(/^[a-z][a-z0-9_.-]{2,60}$/), description: z.string().trim().max(500).optional(), cityId: z.string().uuid().nullable().optional(), permissionKeys: z.array(z.string()).max(50).default([]) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Role name, key, and valid permissions are required.' } });
  const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { cityId: true } });
  const cityId = parsed.data.cityId ?? actor?.cityId ?? null;
  if (!actor || (req.user!.role !== UserRole.SUPER_ADMIN && cityId !== actor.cityId)) return res.status(403).json({ success: false, error: { code: 'SCOPE_DENIED', message: 'Custom roles must remain within your city scope.' } });
  const permissions = await prisma.$queryRaw<Array<{ id: string; key: string; reserved: boolean }>>`SELECT id,key,reserved FROM permissions WHERE key = ANY(${parsed.data.permissionKeys}::text[])`;
  if (permissions.length !== parsed.data.permissionKeys.length || permissions.some((permission) => permission.reserved)) return res.status(403).json({ success: false, error: { code: 'RESERVED_PERMISSION', message: 'Custom roles cannot grant reserved permissions.' } });
  try {
    const roleRows = await prisma.$queryRaw<Array<{ id: string }>>`INSERT INTO roles (name,key,city_id,description) VALUES (${parsed.data.name},${parsed.data.key},${cityId}::uuid,${parsed.data.description ?? null}) RETURNING id`;
    const roleId = roleRows[0]?.id;
    if (!roleId) throw new Error('ROLE_CREATE_FAILED');
    for (const permission of permissions) await prisma.$executeRaw`INSERT INTO role_permissions (role_id,permission_id) VALUES (${roleId}::uuid,${permission.id}::uuid)`;
    return res.status(201).json({ success: true, data: { role: { id: roleId, name: parsed.data.name, key: parsed.data.key, cityId, permissions: permissions.map((permission) => permission.key) } } });
  } catch { return res.status(409).json({ success: false, error: { code: 'ROLE_EXISTS', message: 'A role with this key already exists in the selected scope.' } }); }
});

router.post('/:id([0-9a-fA-F-]{36})/role-assignments', authenticateJWT, requirePermission(PERMISSIONS.ROLES_MANAGE), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ roleId: z.string().uuid(), reason: z.string().trim().min(3).max(500), startsAt: z.coerce.date().optional(), expiresAt: z.coerce.date().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Role, reason, and valid assignment dates are required.' } });
  if (req.params.id === req.user!.id) return res.status(409).json({ success: false, error: { code: 'SEPARATION_OF_DUTIES', message: 'You cannot approve your own role elevation.' } });
  const [actor, target, role] = await Promise.all([
    prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } }),
    prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, cityId: true, role: true } }),
    prisma.$queryRaw<Array<{ id: string; cityId: string | null }>>`SELECT id,city_id "cityId" FROM roles WHERE id=${parsed.data.roleId}::uuid AND active=true`,
  ]);
  const roleRecord = role[0];
  if (!actor || !target || !roleRecord) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Target user or role was not found.' } });
  if (roleRecord.cityId && roleRecord.cityId !== target.cityId) return res.status(403).json({ success: false, error: { code: 'SCOPE_DENIED', message: 'Role is outside the target city scope.' } });
  const scopedTarget = await prisma.user.findFirst({ where: { id: target.id, ...userScope(actor) }, select: { id: true } });
  if (!scopedTarget) return res.status(403).json({ success: false, error: { code: 'SCOPE_DENIED', message: 'Target user is outside your assigned scope.' } });
  const assignments = await prisma.$queryRaw<Array<{ id: string; userId: string; roleId: string; status: string; startsAt: Date; expiresAt: Date | null }>>`INSERT INTO user_role_assignments (user_id,role_id,approved_by_id,reason,starts_at,expires_at) VALUES (${target.id}::uuid,${roleRecord.id}::uuid,${actor.id}::uuid,${parsed.data.reason},${parsed.data.startsAt ?? new Date()},${parsed.data.expiresAt ?? null}) RETURNING id,user_id "userId",role_id "roleId",status,starts_at "startsAt",expires_at "expiresAt"`;
  return res.status(201).json({ success: true, data: { assignment: assignments[0] } });
});

router.post('/:id([0-9a-fA-F-]{36})/scope-grants', authenticateJWT, requirePermission(PERMISSIONS.ROLES_MANAGE), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ scopeType: z.enum(['CITY', 'ZONE', 'WARD', 'DEPARTMENT', 'ASSET_TYPE']), scopeId: z.string().uuid(), reason: z.string().trim().min(3).max(500), startsAt: z.coerce.date().optional(), expiresAt: z.coerce.date().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Scope type, scope ID, reason, and valid dates are required.' } });
  if (req.params.id === req.user!.id) return res.status(409).json({ success: false, error: { code: 'SEPARATION_OF_DUTIES', message: 'You cannot grant yourself a new scope.' } });
  const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
  const target = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!actor || !target) return res.status(404).json({ success: false, error: { code: 'USER_NOT_FOUND', message: 'Target user was not found.' } });
  const scoped = await prisma.user.findFirst({ where: { id: target.id, ...userScope(actor) }, select: { id: true } });
  if (!scoped) return res.status(403).json({ success: false, error: { code: 'SCOPE_DENIED', message: 'Target user is outside your scope.' } });
  const rows = await prisma.$queryRaw<Array<{ id: string; scopeType: string; scopeId: string; expiresAt: Date | null }>>`INSERT INTO scope_grants (user_id,scope_type,scope_id,reason,starts_at,expires_at) VALUES (${target.id}::uuid,${parsed.data.scopeType},${parsed.data.scopeId}::uuid,${parsed.data.reason},${parsed.data.startsAt ?? new Date()},${parsed.data.expiresAt ?? null}) RETURNING id,scope_type "scopeType",scope_id "scopeId",expires_at "expiresAt"`;
  return res.status(201).json({ success: true, data: { grant: rows[0] } });
});

router.post('/:id([0-9a-fA-F-]{36})/delegations', authenticateJWT, requirePermission(PERMISSIONS.ROLES_MANAGE), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ delegateeId: z.string().uuid(), permission: z.string().min(3).max(100), scopeType: z.string().max(30).optional(), scopeId: z.string().uuid().optional(), startsAt: z.coerce.date(), expiresAt: z.coerce.date(), reason: z.string().trim().min(3).max(500) }).refine((value) => value.expiresAt > value.startsAt, { message: 'expiresAt must be after startsAt' }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Delegation dates, permission, delegatee, and reason are required.' } });
  if (parsed.data.delegateeId === req.user!.id) return res.status(409).json({ success: false, error: { code: 'SEPARATION_OF_DUTIES', message: 'You cannot delegate authority to yourself.' } });
  const rows = await prisma.$queryRaw<Array<{ id: string; expiresAt: Date }>>`INSERT INTO delegations (grantor_id,delegatee_id,permission,scope_type,scope_id,starts_at,expires_at,reason) VALUES (${req.user!.id}::uuid,${parsed.data.delegateeId}::uuid,${parsed.data.permission},${parsed.data.scopeType ?? null},${parsed.data.scopeId ?? null}::uuid,${parsed.data.startsAt},${parsed.data.expiresAt},${parsed.data.reason}) RETURNING id,expires_at "expiresAt"`;
  return res.status(201).json({ success: true, data: { delegation: rows[0] } });
});

router.get('/:id([0-9a-fA-F-]{36})/employment', authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_READ), async (req: AuthenticatedRequest, res: Response) => {
  const actor = await loadPolicyActor(prisma, req.user!.id);
  if (!await prisma.user.count({ where: { AND: [{ id: req.params.id }, userScope(actor)] } })) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This person is not in your area.' } });
  const profile = await prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT id,user_id "userId",employee_number "employeeNumber",designation,skills,shift,availability,supervisor_id "supervisorId",emergency_phone "emergencyPhone" FROM employment_profiles WHERE user_id=${req.params.id}::uuid`;
  return res.json({ success: true, data: { profile: profile[0] ?? null } });
});

router.put('/:id([0-9a-fA-F-]{36})/employment', authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ employeeNumber: z.string().trim().max(60).optional(), designation: z.string().trim().max(120).optional(), skills: z.array(z.string().trim().max(60)).max(30).optional(), shift: z.string().trim().max(80).optional(), availability: z.enum(['AVAILABLE', 'ON_LEAVE', 'OFF_DUTY', 'SUSPENDED']).optional(), supervisorId: z.string().uuid().nullable().optional(), emergencyPhone: z.string().trim().max(30).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Employee profile fields are invalid.' } });
  // A work profile belongs to someone in the reader's own area.
  const actor = await loadPolicyActor(prisma, req.user!.id);
  if (!await prisma.user.count({ where: { AND: [{ id: req.params.id }, userScope(actor)] } })) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This person is not in your area.' } });
  const p = parsed.data;
  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`INSERT INTO employment_profiles (user_id,employee_number,designation,skills,shift,availability,supervisor_id,emergency_phone) VALUES (${req.params.id}::uuid,${p.employeeNumber ?? null},${p.designation ?? null},${p.skills ?? []},${p.shift ?? null},${p.availability ?? 'AVAILABLE'},${p.supervisorId ?? null}::uuid,${p.emergencyPhone ?? null}) ON CONFLICT (user_id) DO UPDATE SET employee_number=EXCLUDED.employee_number,designation=EXCLUDED.designation,skills=EXCLUDED.skills,shift=EXCLUDED.shift,availability=EXCLUDED.availability,supervisor_id=EXCLUDED.supervisor_id,emergency_phone=EXCLUDED.emergency_phone,updated_at=NOW() RETURNING id,user_id "userId",employee_number "employeeNumber",designation,skills,shift,availability,supervisor_id "supervisorId",emergency_phone "emergencyPhone"`;
  return res.json({ success: true, data: { profile: rows[0] } });
});

/** Loads who is asking, checks the input and answers. Errors that people can act on keep their code. */
const handle = <S extends z.ZodTypeAny>(schema: S, work: (actor: Awaited<ReturnType<typeof loadPolicyActor>>, input: z.output<S>, id: string) => Promise<unknown>, status = 200) => async (req: AuthenticatedRequest, res: Response) => {
  const parsed = schema.safeParse(req.method === 'GET' ? req.query : req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Some of these details are not valid.', details: parsed.error.flatten().fieldErrors } });
  try {
    const data = await work(await loadPolicyActor(prisma, req.user!.id), parsed.data, req.params.id ?? req.params.role);
    if (!data) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'This person is not in your area.' } });
    return res.status(status).json({ success: true, data });
  } catch (error) {
    const { code, message, extra } = error as { code?: string; message: string; extra?: object };
    // Two invitations for one address at the same moment: the second one loses.
    if (code === 'USER_EXISTS' || code === 'P2002') return res.status(409).json({ success: false, error: { code: 'USER_EXISTS', message: 'This person already has an account.' } });
    if (peopleStatus(code) !== 500) return res.status(peopleStatus(code)).json({ success: false, error: { code, message, ...extra } });
    console.error('People request failed:', error);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'This did not work. Please try again.' } });
  }
};
const nothing = z.object({}).passthrough();
const reason = z.string().trim().min(5).max(500), nextUserId = z.string().uuid().nullish().transform((value) => value ?? null);
const place = { role: z.nativeEnum(UserRole), zoneId: z.string().uuid().nullish(), wardId: z.string().uuid().nullish(), departmentId: z.string().uuid().nullish() };
const newPersonSchema = z.object({ ...place, email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()), name: z.string().trim().min(1).max(120).nullish().transform((value) => value ?? null), cityId: z.string().uuid() });
/** GET /api/v1/users/directory — everyone who works on problems in the reader's area. */
router.get('/directory', authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_READ), handle(z.object({ search: z.string().trim().max(100).default(''), role: z.nativeEnum(UserRole).or(z.literal('')).optional(), access: z.enum(ACCESS).or(z.literal('')).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) }), (actor, { role, access, ...rest }) => listPeople(actor, { ...rest, role: role || null, access: access || null })));
router.post('/', authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_INVITE), handle(newPersonSchema, (actor, input) => createPerson(actor, input), 201));

/** What each role may do. Everyone who works here may read it; only the super admin changes it. */
router.get('/role-rights', authenticateJWT, requireRole([...STAFF_ROLES, UserRole.SUPER_ADMIN]), handle(nothing, () => readRoleRights()));
router.put('/role-rights/:role', authenticateJWT, requireRole([UserRole.SUPER_ADMIN]), handle(z.object({ changes: z.record(z.boolean()), reason }), (actor, input, role) => saveRoleRights(actor, role, input.changes, input.reason)));

const ID = '/:id([0-9a-fA-F-]{36})';
router.get(ID, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_READ), handle(nothing, (actor, _input, id) => onePerson(actor, id)));
router.post(`${ID}/temporary-password`, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), handle(nothing, (actor, _input, id) => newTemporaryPassword(actor, id), 201));
router.patch(`${ID}/status`, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), handle(z.object({ active: z.boolean(), reason, nextUserId }), (actor, input, id) => setAccess(actor, id, input.active, input.reason, input.nextUserId)));
router.post(`${ID}/role`, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), handle(z.object({ ...place, reason, nextUserId }), (actor, { reason: why, nextUserId: next, ...rest }, id) => changeRole(actor, id, rest, why, next)));
router.post(`${ID}/sign-out`, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), handle(nothing, (actor, _input, id) => signOutEverywhere(actor, id)));
router.post(`${ID}/reset-two-step`, authenticateJWT, requirePermission(PERMISSIONS.PEOPLE_STATUS), handle(z.object({ reason }), (actor, input, id) => resetTwoStep(actor, id, input.reason)));

/**
 * GET /api/v1/users/workers
 * Retrieves active field workers. Optionally filters by ward and department.
 * Restricted to official roles.
 */
router.get('/workers', authenticateJWT, requireRole([
  UserRole.WARD_OFFICER,
  UserRole.DEPARTMENT_HEAD,
  UserRole.ZONAL_OFFICER,
  UserRole.CITY_ADMIN,
  UserRole.COMMISSIONER,
  UserRole.SUPER_ADMIN
]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { wardId, departmentId, search } = req.query;
    const where: any = {
      role: UserRole.FIELD_WORKER,
      active: true,
    };

    if (wardId && typeof wardId === 'string' && wardId !== 'ALL' && wardId !== 'all') {
      where.wardId = wardId;
    }
    if (departmentId && typeof departmentId === 'string' && departmentId !== 'ALL' && departmentId !== 'all') {
      where.departmentId = departmentId;
    }
    if (search && typeof search === 'string' && search.trim()) {
      where.OR = [
        { email: { contains: search.trim(), mode: 'insensitive' } },
        { phoneNumber: { contains: search.trim(), mode: 'insensitive' } },
      ];
    }

    const workers = await prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        displayName: true,
        phoneNumber: true,
        role: true,
        wardId: true,
        ward: {
          select: {
            id: true,
            name: true,
          },
        },
        departmentId: true,
        _count: { select: { workOrders: { where: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } } } } },
      },
      orderBy: { email: 'asc' },
    });

    return res.json({
      success: true,
      data: { workers: workers.map(({ _count, ...worker }) => ({ ...worker, openJobs: _count.workOrders })) },
    });
  } catch (error: any) {
    console.error('Failed to query field workers:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while fetching field workers.',
      },
    });
  }
});

export default router;
