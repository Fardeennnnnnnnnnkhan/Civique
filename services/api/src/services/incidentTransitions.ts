import crypto from 'crypto';
import { IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { logIncidentChange } from '../utils/audit';
import { emitLifecycle } from './workflowEvents';

const transitions: Record<IncidentStatus, readonly IncidentStatus[]> = {
  REPORTED: ['AI_REVIEW', 'OPEN', 'REJECTED', 'DUPLICATE'],
  AI_REVIEW: ['OPEN', 'REJECTED', 'DUPLICATE'],
  OPEN: ['ACKNOWLEDGED', 'ASSIGNED', 'REJECTED', 'DUPLICATE'],
  ACKNOWLEDGED: ['ASSIGNED', 'ESCALATED'],
  ASSIGNED: ['IN_PROGRESS', 'ESCALATED'],
  IN_PROGRESS: ['RESOLUTION_SUBMITTED', 'ESCALATED'],
  RESOLUTION_SUBMITTED: ['AI_VERIFICATION'],
  AI_VERIFICATION: ['CITIZEN_CONFIRMATION', 'REOPENED'],
  CITIZEN_CONFIRMATION: ['RESOLVED', 'DISPUTED'],
  RESOLVED: ['REOPENED'],
  DUPLICATE: [], REJECTED: [],
  ESCALATED: ['ASSIGNED'], DISPUTED: ['REOPENED'], REOPENED: ['OPEN'],
};
const workerTargets: IncidentStatus[] = [IncidentStatus.IN_PROGRESS, IncidentStatus.RESOLUTION_SUBMITTED];
const officials: UserRole[] = [UserRole.WARD_OFFICER, UserRole.DEPARTMENT_HEAD, UserRole.ZONAL_OFFICER, UserRole.COMMISSIONER, UserRole.CITY_ADMIN, UserRole.SUPER_ADMIN];

export function isValidIncidentTransition(from: IncidentStatus, to: IncidentStatus): boolean { return transitions[from]?.includes(to) ?? false; }

/**
 * States an official may reach through the generic /transition command. Everything else has a
 * dedicated command that enforces its own evidence, assignment, or citizen-decision rules.
 */
const genericTargets: readonly IncidentStatus[] = ['AI_REVIEW', 'OPEN', 'REJECTED', 'ESCALATED'];
export function assertGenericTransitionAllowed(from: IncidentStatus, to: IncidentStatus): void {
  // Opening an unclassified incident belongs to /confirm-classification, which needs a category and reason.
  const skipsClassification = to === 'OPEN' && (from === 'REPORTED' || from === 'AI_REVIEW');
  if (!genericTargets.includes(to) || skipsClassification) throw Object.assign(new Error(`${to} can only be reached through its dedicated lifecycle command`), { code: 'DEDICATED_COMMAND_REQUIRED' });
}

export async function transitionIncident(tx: Prisma.TransactionClient, input: { incidentId: string; to: IncidentStatus; actorId: string; actorRole: UserRole; actorLabel: string; idempotencyKey?: string; metadata?: Record<string, unknown> }) {
  const commandKey = input.idempotencyKey?.trim();
  if (commandKey) {
    const prior = await tx.outboxEvent.findUnique({ where: { idempotencyKey: `incident-transition:${commandKey}` } });
    if (prior) {
      const replay = await tx.incident.findUnique({ where: { id: input.incidentId } });
      if (replay) return { ...replay, idempotentReplay: true };
    }
  }
  const incident = await tx.incident.findUnique({ where: { id: input.incidentId } });
  if (!incident) throw Object.assign(new Error('Incident not found'), { code: 'NOT_FOUND' });
  if (!isValidIncidentTransition(incident.status, input.to)) throw Object.assign(new Error(`Invalid transition ${incident.status} -> ${input.to}`), { code: 'INVALID_STATE_TRANSITION' });
  if (input.actorRole === UserRole.FIELD_WORKER && !workerTargets.includes(input.to)) throw Object.assign(new Error('Field workers may only start or submit assigned work'), { code: 'FORBIDDEN' });
  if (!officials.includes(input.actorRole) && input.actorRole !== UserRole.FIELD_WORKER && input.actorRole !== UserRole.CITIZEN) throw Object.assign(new Error('Role cannot transition incidents'), { code: 'FORBIDDEN' });
  const data: Prisma.IncidentUpdateInput = { status: input.to };
  if (input.to === IncidentStatus.IN_PROGRESS) data.startedAt = incident.startedAt || new Date();
  if (input.to === IncidentStatus.RESOLVED) { data.resolvedAt = new Date(); data.completedAt = new Date(); }
  const updated = await tx.incident.update({ where: { id: input.incidentId }, data });
  await logIncidentChange(tx, input.incidentId, 'INCIDENT_STATUS_CHANGED', input.actorLabel, { previousStatus: incident.status, newStatus: input.to, ...(input.metadata || {}) });
  // The people who reported it must be able to see that it ended, and why.
  if (input.to === IncidentStatus.REJECTED) await emitLifecycle(tx, { incidentId: input.incidentId, eventType: 'REPORT_CLOSED', state: input.to, actorId: input.actorId, actorRole: input.actorRole, actorLabel: 'Official', metadata: { reason: typeof input.metadata?.reason === 'string' ? input.metadata.reason : null }, correlationId: `report-closed:${commandKey ?? crypto.randomUUID()}` });
  await tx.outboxEvent.create({ data: { topic: 'incident.status_changed', payload: { incidentId: input.incidentId, previousStatus: incident.status, status: input.to, actorId: input.actorId }, idempotencyKey: commandKey ? `incident-transition:${commandKey}` : `incident:${input.incidentId}:${incident.status}:${input.to}:${input.actorId}:${Date.now()}` } });
  return { ...updated, idempotentReplay: false };
}
