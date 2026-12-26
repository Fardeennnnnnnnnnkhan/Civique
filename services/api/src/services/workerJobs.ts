import { IncidentStatus, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { createSignedMediaUrl } from '../utils/supabase';
import { answerForStaff } from './citizenAnswer';

/** `stopped`: an official is changing the job, for example after its deadline passed. */
export type JobState = 'new' | 'started' | 'hold' | 'returned' | 'stopped';
const SENT_BACK = ['CITIZEN_DISPUTED', 'INCIDENT_REOPENED'];
/** A reason a person wrote. Rules and the AI store short codes or figures in the same place. */
const words = (metadata: unknown) => { const { notes, reason } = (metadata ?? {}) as { notes?: unknown; reason?: unknown }; const text = [notes, reason].find((value) => typeof value === 'string' && value.trim()) as string | undefined; return text && !/^[A-Z0-9_]+(:|$)/.test(text) ? text.trim() : null; };
/** A dispute or an appeal. An official's refusal has the official's role. */
const byCitizen = (event: { actorRole: UserRole | null }) => event.actorRole === UserRole.CITIZEN;
const photoLink = (path?: string | null) => (path ? createSignedMediaUrl(path).catch(() => null) : null);
const sentBack = { where: { eventType: { in: SENT_BACK } }, orderBy: { sequence: 'desc' as const }, select: { eventType: true, actorRole: true, metadata: true, createdAt: true } };
const place = { id: true, publicTrackingId: true, category: true, status: true, ward: { select: { name: true } } };
const firstReport = { orderBy: { createdAt: 'asc' as const }, take: 1, select: { title: true, description: true, landmark: true, photoUrl: true } };

/** Everything a field worker needs for the open jobs, in one answer, so a job can be opened without signal. No reporter is named. */
export async function openJobs(workerId: string) {
  const orders = await prisma.workOrder.findMany({
    where: { workerId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
    include: { incident: { select: { ...place, priority: true, latitude: true, longitude: true, reportCount: true, slaDeadline: true, deadlinePausedAt: true, assignedTo: true, reports: firstReport, assignmentHistory: { orderBy: { createdAt: 'desc' }, take: 1, select: { reason: true } }, timelineEvents: { ...sentBack, take: 1 } } } },
    orderBy: { assignedAt: 'desc' }, take: 100,
  });
  return Promise.all(orders.map(async ({ incident, ...order }) => {
    const { reports: [report], assignmentHistory: [plan], timelineEvents: [back], assignedTo, ...facts } = incident;
    const answer = back && byCitizen(back) ? await answerForStaff(incident.id) : null;
    const active = assignedTo === workerId && (incident.status === IncidentStatus.ASSIGNED || incident.status === IncidentStatus.IN_PROGRESS);
    const state: JobState = !active ? 'stopped' : order.heldAt ? 'hold' : order.status === 'IN_PROGRESS' ? 'started' : back ? 'returned' : 'new';
    return {
      ...facts, state, started: order.status === 'IN_PROGRESS', title: report?.title ?? null, description: report?.description ?? null, landmark: report?.landmark ?? null, photoUrl: await photoLink(report?.photoUrl),
      assignedAt: order.assignedAt, startedAt: order.startedAt, dueAt: order.dueAt, heldAt: order.heldAt, holdReason: order.holdReason, note: plan?.reason ?? null,
      back: back ? { byCitizen: byCitizen(back), reason: words(back.metadata), category: answer?.category ?? null, photoUrl: answer?.photoUrl ?? null } : null,
    };
  }));
}

export type JobResult = 'checking' | 'waiting' | 'fixed' | 'back';
/** Every repair this person sent and what happened next. It stays here after someone else gets the job. */
export async function sentRepairs(workerId: string) {
  const sent = await prisma.resolutionSubmission.findMany({
    where: { workerId }, orderBy: { submittedAt: 'desc' }, take: 100,
    select: { id: true, submittedAt: true, notes: true, evidencePath: true, incident: { select: { ...place, reports: firstReport, timelineEvents: { ...sentBack, orderBy: { sequence: 'asc' } } } } },
  });
  return Promise.all(sent.map(async ({ id, submittedAt, notes, evidencePath, incident: { reports: [report], timelineEvents, ...incident } }) => {
    // The first time it came back after this photo belongs to this photo.
    const back = timelineEvents.find((event) => event.createdAt > submittedAt);
    const result: JobResult = back ? 'back' : incident.status === IncidentStatus.RESOLVED ? 'fixed' : incident.status === IncidentStatus.CITIZEN_CONFIRMATION ? 'waiting' : 'checking';
    return { id, submittedAt, notes, photoUrl: await photoLink(evidencePath), result, reason: back ? words(back.metadata) : null, byCitizen: Boolean(back && byCitizen(back)), title: report?.title ?? null, incident };
  }));
}
