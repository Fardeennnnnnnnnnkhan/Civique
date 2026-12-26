import { PrismaClient, UserRole } from '@prisma/client';
import { prisma } from '../db';

const { FIELD_WORKER: _FIELD, WARD_OFFICER: W, DEPARTMENT_HEAD: D, ZONAL_OFFICER: Z, COMMISSIONER: M, CITY_ADMIN: A } = UserRole;
const OFFICIALS = [W, D, Z, M, A], SENIOR = [M, A];

/**
 * Every right an admin can switch. `can` lists the roles that could ever hold it (the rest of the code has no way to
 * serve anyone else), `usual` the roles that hold it until someone decides otherwise. How far a role reaches (ward,
 * zone, department, city) never changes here. The super admin always holds everything, and is the only one who switches them.
 */
export const RIGHTS = {
  'problems.decide': { group: 'problems', can: OFFICIALS, usual: OFFICIALS },
  'problems.assign': { group: 'problems', can: OFFICIALS, usual: OFFICIALS },
  'problems.priority': { group: 'problems', can: OFFICIALS, usual: OFFICIALS },
  'repairs.check': { group: 'problems', can: OFFICIALS, usual: OFFICIALS },
  'deadlines.pause': { group: 'problems', can: OFFICIALS, usual: [D, Z, M, A] },
  'moderation.manage': { group: 'city', can: OFFICIALS, usual: OFFICIALS },
  'assets.manage': { group: 'city', can: [D, Z, M, A], usual: SENIOR },
  'analytics.read': { group: 'figures', can: OFFICIALS, usual: OFFICIALS },
  'audit.read': { group: 'figures', can: SENIOR, usual: SENIOR },
  'people.read': { group: 'people', can: OFFICIALS, usual: OFFICIALS },
  'people.invite': { group: 'people', can: SENIOR, usual: [] },
  'people.status': { group: 'people', can: SENIOR, usual: SENIOR },
  'settings.manage': { group: 'people', can: SENIOR, usual: [A] },
} satisfies Record<string, { group: string; can: UserRole[]; usual: UserRole[] }>;
export type Right = keyof typeof RIGHTS;
export const RIGHT_KEYS = Object.keys(RIGHTS) as Right[];
/** A right that is no use without another one. */
export const NEEDS: Partial<Record<Right, Right>> = { 'people.invite': 'people.read', 'people.status': 'people.read' };

export const PERMISSIONS = { PEOPLE_READ: 'people.read', PEOPLE_INVITE: 'people.invite', PEOPLE_STATUS: 'people.status', ROLES_READ: 'roles.read', ROLES_MANAGE: 'roles.manage', AUDIT_READ: 'audit.read' } as const;
export type Permission = typeof PERMISSIONS[keyof typeof PERMISSIONS] | Right;
const isRight = (permission: string): permission is Right => permission in RIGHTS;

/** The usual answer, before anything an admin switched. */
export function hasPermission(role: UserRole, permission: Permission): boolean {
  if (role === UserRole.SUPER_ADMIN) return true;
  if (isRight(permission)) return (RIGHTS[permission].usual as UserRole[]).includes(role);
  return permission === 'roles.read' && SENIOR.includes(role as typeof M);
}

type Db = Pick<PrismaClient, 'roleRight'>;
/** Every right this role holds now. Read from the database each time, so a switch works at once. */
export async function rightsOf(role: UserRole, db: Db = prisma): Promise<Right[]> {
  if (role === UserRole.SUPER_ADMIN) return [...RIGHT_KEYS];
  const switched = new Map((await db.roleRight.findMany({ where: { role } })).map((row) => [row.rightKey, row.allowed]));
  const held = RIGHT_KEYS.filter((key) => (RIGHTS[key].can as UserRole[]).includes(role) && (switched.get(key) ?? hasPermission(role, key)));
  return held.filter((key) => !NEEDS[key] || held.includes(NEEDS[key]!));
}

/** Whether this role may do this now. */
export async function can(role: UserRole, permission: Permission, db: Db = prisma): Promise<boolean> {
  return isRight(permission) ? (await rightsOf(role, db)).includes(permission) : hasPermission(role, permission);
}

export function isActiveWindow(startsAt: Date, expiresAt: Date | null, now = new Date()): boolean { return startsAt <= now && (!expiresAt || expiresAt > now); }
export function permissionCatalog() { return Object.values(PERMISSIONS).map((key) => ({ key, reserved: key === PERMISSIONS.ROLES_MANAGE || key === PERMISSIONS.AUDIT_READ, description: key.replace('.', ' — ') })); }
