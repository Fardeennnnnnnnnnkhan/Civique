import { Prisma, UserRole } from '@prisma/client';

export type ScopedUser = { id: string; role: UserRole; cityId: string | null; zoneId: string | null; wardId: string | null; departmentId: string | null };

/** Matches no row. A made-up id would be an error: the column only takes UUIDs. */
const NOTHING = { id: { in: [] as string[] } };

/** Return an empty predicate when a scoped official has no assigned scope. */
export function incidentScope(user: ScopedUser): Prisma.IncidentWhereInput {
  switch (user.role) {
    case UserRole.SUPER_ADMIN: return {};
    case UserRole.FIELD_WORKER: return { assignedTo: user.id };
    case UserRole.WARD_OFFICER: return user.wardId ? { wardId: user.wardId } : NOTHING;
    case UserRole.ZONAL_OFFICER: return user.zoneId ? { zoneId: user.zoneId } : NOTHING;
    case UserRole.DEPARTMENT_HEAD: return user.departmentId ? { departmentId: user.departmentId } : NOTHING;
    case UserRole.CITY_ADMIN:
    case UserRole.COMMISSIONER: return user.cityId ? { cityId: user.cityId } : NOTHING;
    default: return NOTHING;
  }
}

/** The same rule as `incidentScope` for hand-written SQL, on the incidents table named `alias`. */
export function incidentScopeSql(user: ScopedUser, alias: 's' | 't'): Prisma.Sql {
  const column = (name: string) => Prisma.raw(`${alias}.${name}`);
  const inside = (name: string, id: string | null) => (id ? Prisma.sql`${column(name)}=${id}::uuid` : Prisma.sql`false`);
  switch (user.role) {
    case UserRole.SUPER_ADMIN: return Prisma.sql`true`;
    case UserRole.FIELD_WORKER: return inside('assigned_to', user.id);
    case UserRole.WARD_OFFICER: return inside('ward_id', user.wardId);
    case UserRole.ZONAL_OFFICER: return inside('zone_id', user.zoneId);
    case UserRole.DEPARTMENT_HEAD: return inside('department_id', user.departmentId);
    case UserRole.CITY_ADMIN:
    case UserRole.COMMISSIONER: return inside('city_id', user.cityId);
    default: return Prisma.sql`false`;
  }
}

/** The one area whose live updates a role may follow: exactly the area whose incidents it may read. */
export function areaRoom(user: ScopedUser): string | null {
  switch (user.role) {
    case UserRole.WARD_OFFICER: return user.wardId && `ward:${user.wardId}`;
    case UserRole.ZONAL_OFFICER: return user.zoneId && `zone:${user.zoneId}`;
    case UserRole.DEPARTMENT_HEAD: return user.departmentId && `department:${user.departmentId}`;
    case UserRole.CITY_ADMIN:
    case UserRole.COMMISSIONER: return user.cityId && `city:${user.cityId}`;
    default: return null;
  }
}

export function userScope(user: ScopedUser): Prisma.UserWhereInput {
  switch (user.role) {
    case UserRole.SUPER_ADMIN: return {};
    case UserRole.FIELD_WORKER: return { id: user.id };
    case UserRole.WARD_OFFICER: return user.wardId ? { wardId: user.wardId } : NOTHING;
    case UserRole.ZONAL_OFFICER: return user.zoneId ? { zoneId: user.zoneId } : NOTHING;
    case UserRole.DEPARTMENT_HEAD: return user.departmentId ? { departmentId: user.departmentId } : NOTHING;
    case UserRole.CITY_ADMIN:
    case UserRole.COMMISSIONER: return user.cityId ? { cityId: user.cityId } : NOTHING;
    default: return NOTHING;
  }
}

export function scopeLabel(user: ScopedUser) {
  if (user.role === UserRole.SUPER_ADMIN) return { type: 'platform', id: null };
  if (user.role === UserRole.FIELD_WORKER) return { type: 'worker', id: user.id };
  if (user.wardId) return { type: 'ward', id: user.wardId };
  if (user.zoneId) return { type: 'zone', id: user.zoneId };
  if (user.departmentId) return { type: 'department', id: user.departmentId };
  if (user.cityId) return { type: 'city', id: user.cityId };
  return { type: 'none', id: null };
}
