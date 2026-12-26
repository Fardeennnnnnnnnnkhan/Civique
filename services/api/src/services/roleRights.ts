import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import type { ScopedUser } from '../utils/scope';
import { recordAdminEvent } from './adminHistory';
import { STAFF_ROLES } from './people';
import { RIGHTS, RIGHT_KEYS, hasPermission, rightsOf } from './rbac';
import type { Right } from './rbac';

type Actor = ScopedUser;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const ROLES: UserRole[] = [...STAFF_ROLES, UserRole.SUPER_ADMIN];

/** Only the super admin decides what the other roles may do. Their own rights cannot be changed. */
const editableRoles = (actor: Actor): UserRole[] => (actor.role === UserRole.SUPER_ADMIN ? STAFF_ROLES : []);

export async function readRoleRights() {
  const held = await Promise.all(ROLES.map((role) => rightsOf(role)));
  return {
    roles: ROLES,
    rights: RIGHT_KEYS.map((key) => ({ key, group: RIGHTS[key].group, can: RIGHTS[key].can as UserRole[], usual: RIGHTS[key].usual as UserRole[] })),
    held: Object.fromEntries(ROLES.map((role, index) => [role, held[index]])) as Record<string, Right[]>,
  };
}

export async function saveRoleRights(actor: Actor, asked: string, changes: Record<string, boolean>, reason: string) {
  const role = STAFF_ROLES.find((item) => item === asked);
  if (!role) throw fail('VALIDATION_ERROR', 'This role cannot be changed.');
  if (!editableRoles(actor).includes(role)) throw fail('FORBIDDEN', 'You cannot change what this role may do.');
  const entries = Object.entries(changes).map(([key, allowed]) => {
    const right = RIGHT_KEYS.find((item) => item === key);
    if (!right || !(RIGHTS[right].can as UserRole[]).includes(role)) throw fail('VALIDATION_ERROR', 'This role can never have that right.');
    return [right, allowed] as const;
  });
  await prisma.$transaction(async (tx) => {
    const before = await rightsOf(role, tx);
    for (const [right, allowed] of entries) {
      const where = { role_rightKey: { role, rightKey: right } };
      if (allowed === hasPermission(role, right)) await tx.roleRight.deleteMany({ where: { role, rightKey: right } });
      else await tx.roleRight.upsert({ where, update: { allowed, updatedBy: actor.id, updatedAt: new Date() }, create: { role, rightKey: right, allowed, updatedBy: actor.id } });
    }
    const after = await rightsOf(role, tx);
    const added = after.filter((right) => !before.includes(right)), removed = before.filter((right) => !after.includes(right));
    if (!added.length && !removed.length) return;
    await recordAdminEvent(tx, { cityId: actor.cityId ?? null, area: 'people', action: 'RIGHTS_CHANGED', actorId: actor.id, actorRole: actor.role, reason, details: { role, allowed: added, stopped: removed } });
  });
  return readRoleRights();
}
