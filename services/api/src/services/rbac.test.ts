import assert from 'node:assert/strict';
import { UserRole } from '@prisma/client';
import { hasPermission, isActiveWindow, PERMISSIONS, permissionCatalog, RIGHTS, RIGHT_KEYS } from './rbac';
assert.equal(hasPermission(UserRole.CITIZEN, PERMISSIONS.PEOPLE_READ), false);
assert.equal(hasPermission(UserRole.CITY_ADMIN, PERMISSIONS.PEOPLE_STATUS), true);
assert.equal(hasPermission(UserRole.CITY_ADMIN, PERMISSIONS.ROLES_MANAGE), false);
assert.equal(hasPermission(UserRole.SUPER_ADMIN, PERMISSIONS.ROLES_MANAGE), true);
assert.equal(permissionCatalog().length, Object.keys(PERMISSIONS).length);
assert.equal(hasPermission(UserRole.COMMISSIONER, 'settings.manage'), false);
// Only the super admin adds officials until the super admin gives that to someone.
for (const role of Object.values(UserRole)) assert.equal(hasPermission(role, 'people.invite'), role === UserRole.SUPER_ADMIN, role);
assert.equal(hasPermission(UserRole.DEPARTMENT_HEAD, 'deadlines.pause'), true);
assert.equal(hasPermission(UserRole.WARD_OFFICER, 'deadlines.pause'), false);
// No role can be given a right the rest of the server has no way to serve.
for (const key of RIGHT_KEYS) { assert.ok(RIGHTS[key].usual.every((role) => (RIGHTS[key].can as UserRole[]).includes(role)), key); assert.ok(!(RIGHTS[key].can as UserRole[]).includes(UserRole.CITIZEN) && !(RIGHTS[key].can as UserRole[]).includes(UserRole.FIELD_WORKER), key); }
assert.equal(isActiveWindow(new Date('2026-01-01'), new Date('2027-01-01'), new Date('2026-06-01')), true);
assert.equal(isActiveWindow(new Date('2025-01-01'), new Date('2026-01-01'), new Date('2026-06-01')), false);
console.log('RBAC permission policy tests passed.');
