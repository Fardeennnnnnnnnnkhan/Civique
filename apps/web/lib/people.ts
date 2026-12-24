import { useMemo } from 'react';
import { useLoaded } from './incidents';

export const STAFF_ROLES = ['FIELD_WORKER', 'WARD_OFFICER', 'DEPARTMENT_HEAD', 'ZONAL_OFFICER', 'COMMISSIONER', 'CITY_ADMIN'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const ACCESS = ['active', 'invited', 'expired', 'off'] as const;
export type Access = (typeof ACCESS)[number];
export type Person = {
  id: string; email: string | null; name: string | null; phoneNumber: string | null; role: StaffRole | 'SUPER_ADMIN'; access: Access;
  cityId: string | null; zoneId: string | null; wardId: string | null; departmentId: string | null; city: string | null; zone: string | null; ward: string | null; department: string | null;
  lastSeenAt: string | null; invitationEndsAt: string | null;
};
export type Work = { id: string; publicTrackingId: string; category: string; status: string; slaDeadline: string | null; deadlinePausedAt: string | null; title: string | null; ward: string | null };
export type PersonPage = {
  person: Person & { createdAt: string; twoStep: boolean; sessions: number }; mayManage: boolean;
  counts: { openJobs: number; repairs: number; fixed: number; owned: number; late: number };
  department: { id: string; name: string; defaultSlaHours: number; types: string[] } | null;
  jobs: Array<{ id: string; status: string; assignedAt: string; startedAt: string | null; completedAt: string | null; dueAt: string | null; incident: Work }>;
  repairs: Array<{ id: string; submittedAt: string; notes: string | null; verificationStatus: string; incident: Work }>;
  assignments: Array<{ id: string; action: string; reason: string | null; createdAt: string; incident: Work }>;
  owned: Work[];
  history: Array<{ id: string; kind: 'admin' | 'security'; action: string; actorId: string | null; actorRole: Person['role'] | null; reason: string | null; details: { device?: string | null; ip?: string | null; after?: { role?: StaffRole }; jobs?: number; problems?: number; devices?: number }; createdAt: string }>;
};

/** The name someone was invited with. Older accounts have none, so the first part of the address stands in. */
export const nameOf = (person: { name: string | null; email: string | null }) => person.name || person.email?.split('@')[0] || '';
export const placeOf = (person: Pick<Person, 'ward' | 'zone' | 'city'>) => person.ward ?? person.zone ?? person.city;

/** Same order as the server. Nobody gives a role at or above their own. */
const RANK = ['CITIZEN', ...STAFF_ROLES, 'SUPER_ADMIN'];
export const rolesBelow = (role: string) => STAFF_ROLES.filter((item) => RANK.indexOf(item) < RANK.indexOf(role));

type Cities = { cities: Array<{ id: string; name: string; zones: Array<{ id: string; name: string; wards: Array<{ id: string; name: string }> }> }> };
/** Every place and department someone can be given. */
export function usePlaces(cityId: string | null) {
  const cities = useLoaded<Cities>('/geography/cities'), departments = useLoaded<{ departments: Array<{ id: string; name: string; cityId: string | null }> }>('/geography/departments');
  const city = cities.data?.cities.find((item) => item.id === cityId) ?? cities.data?.cities[0];
  const places = useMemo(() => city && departments.data && {
    cityId: city.id,
    zones: city.zones.map(({ id, name }) => ({ value: id, label: name })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    wards: city.zones.flatMap((zone) => zone.wards.map((ward) => ({ value: ward.id, label: ward.name, hint: zone.name }))).sort((a, b) => a.label.localeCompare(b.label)),
    departments: departments.data.departments.filter((item) => item.cityId === city.id).map(({ id, name }) => ({ value: id, label: name })),
  }, [city, departments.data]);
  const failed = [cities, departments].find((item) => item.state === 'error' || item.state === 'denied');
  return { places, state: places ? 'ready' as const : failed ? 'error' as const : 'loading' as const, reload: () => { void cities.reload(); void departments.reload(); } };
}
