import { UserRole } from '@prisma/client';

/** The page a notice leads to. Each role works on its own page for the same problem. */
export function notificationLink(role: UserRole | string, type: string, incidentId?: string | null): string | null {
  if (!incidentId) return type === 'SECURITY_ALERT' ? '/profile' : type === 'WORK_HANDED_OVER' ? '/admin/incidents' : type.startsWith('CONNECTION_') ? '/admin/integrations' : type === 'COMMUNITY_CASE' ? '/admin/moderation' : type === 'COMMUNITY_POST' ? '/socio' : type.startsWith('COMMUNITY_') ? '/socio/mine' : type.startsWith('SYSTEM_') ? '/admin/settings/system' : null;
  if (role === UserRole.CITIZEN) return `/report/${incidentId}${type === 'AWAITING_CITIZEN_CONFIRMATION' ? '?answer' : ''}`;
  if (role === UserRole.FIELD_WORKER) return `/admin/worker?job=${incidentId}`;
  return `/admin/incidents/${incidentId}${type === 'RESOLUTION_SUBMITTED' ? '/repair' : ''}`;
}
