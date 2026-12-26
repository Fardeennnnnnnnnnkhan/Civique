import { IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { createSignedMediaUrl } from '../utils/supabase';
import { lastAnswer } from './citizenAnswer';
import { APPEAL_WINDOW_DAYS, isWithinAppealWindow } from './resolutionVerificationPolicy';

/**
 * What the people who reported a problem may know about it. Guests and account holders get their answer from this
 * file only, so both see the same progress, and no official's or field worker's identity can slip through.
 */
export type Stage = 'review' | 'accepted' | 'assigned' | 'repairing' | 'late' | 'lateEscalated' | 'escalated' | 'checking' | 'confirm' | 'fixed' | 'reopened' | 'rejected' | 'duplicate';
type Event = { eventType: string; actorRole: UserRole | null; reason: string | null; reportId: string | null; createdAt: Date };
export type StepKey = 'received' | 'checked' | 'assigned' | 'repair' | 'confirm';
type Step = { key: StepKey; state: 'done' | 'current' | 'next'; at: Date | null };

const REOPENING = ['INCIDENT_REOPENED', 'CITIZEN_DISPUTED'];
export const BY_OFFICIAL = ['CLASSIFICATION_ACCEPTED', 'INCIDENT_ACKNOWLEDGED', 'DEPARTMENT_ROUTED', 'WORKER_ASSIGNED', 'REPORT_CLOSED'];
/** The AI and the automatic routing write the same event names without an official's role. */
const byOfficial = (event: Event) => BY_OFFICIAL.includes(event.eventType) && event.actorRole !== null && event.actorRole !== UserRole.CITIZEN;

export function stageOf(incident: { status: IncidentStatus; slaBreached: boolean; slaDeadline: Date | null }, events: Event[], now = new Date()): Stage {
  const fixedStages: Partial<Record<IncidentStatus, Stage>> = {
    RESOLVED: 'fixed', REJECTED: 'rejected', DUPLICATE: 'duplicate', CITIZEN_CONFIRMATION: 'confirm', RESOLUTION_SUBMITTED: 'checking', AI_VERIFICATION: 'checking',
  };
  const fixed = fixedStages[incident.status];
  if (fixed) return fixed;
  const late = incident.slaBreached || Boolean(incident.slaDeadline && incident.slaDeadline < now);
  if (incident.status === 'ESCALATED') return late ? 'lateEscalated' : 'escalated';
  if (late) return 'late';
  if (incident.status === 'REOPENED' || incident.status === 'DISPUTED') return 'reopened';
  if (incident.status === 'IN_PROGRESS') return 'repairing';
  if (incident.status === 'ASSIGNED') return 'assigned';
  return incident.status === 'ACKNOWLEDGED' || events.some(byOfficial) ? 'accepted' : 'review';
}

export function stepsOf(stage: Stage, receivedAt: Date, events: Event[]): Step[] {
  const reopenedAt = events.filter((event) => REOPENING.includes(event.eventType)).at(-1)?.createdAt;
  // After a repair is sent back, the earlier assignment and repair no longer count.
  const latest = reopenedAt ? events.filter((event) => event.createdAt > reopenedAt) : events;
  const at = (...types: string[]) => latest.filter((event) => types.includes(event.eventType)).at(-1)?.createdAt ?? null;
  const assignedAt = at('WORKER_ASSIGNED'), startedAt = at('WORK_STARTED'), repairedAt = at('RESOLUTION_SUBMITTED');
  const waiting = assignedAt || startedAt ? 3 : reopenedAt || events.some(byOfficial) ? 2 : 1;
  const reached: Record<Stage, number> = { review: 1, rejected: 1, duplicate: 1, accepted: 2, reopened: 2, assigned: 3, repairing: 3, checking: 4, confirm: 4, fixed: 5, late: waiting, lateEscalated: waiting, escalated: waiting };
  const times: Array<[StepKey, Date | null]> = [
    ['received', receivedAt],
    ['checked', events.find(byOfficial)?.createdAt ?? null],
    ['assigned', assignedAt],
    ['repair', reached[stage] > 3 ? repairedAt : startedAt],
    ['confirm', at('CITIZEN_CONFIRMED')],
  ];
  const closedEarly = stage === 'rejected' || stage === 'duplicate';
  return times.slice(0, closedEarly ? 2 : 5).map(([key, time], index) => ({ key, at: time, state: index < reached[stage] || closedEarly ? 'done' : index === reached[stage] ? 'current' : 'next' }));
}

/** Internal steps, such as who owns the ward, are left out. */
const SHOWN = ['REPORT_RECEIVED', 'CLASSIFICATION_ACCEPTED', 'INCIDENT_ACKNOWLEDGED', 'DEPARTMENT_ROUTED', 'WORKER_ASSIGNED', 'WORK_STARTED', 'RESOLUTION_SUBMITTED', 'AWAITING_CITIZEN_CONFIRMATION', 'CITIZEN_CONFIRMED', 'CITIZEN_DISPUTED', 'INCIDENT_REOPENED', 'REPORT_CLOSED', 'REPORT_JOINED', 'REPORT_SEPARATED'];
/** These concern one report, not everyone who reported the problem. */
const OWN = ['REPORT_RECEIVED', 'REPORT_JOINED', 'REPORT_SEPARATED'];
function updatesOf(reportId: string, events: Event[]) {
  return events.filter((event) => SHOWN.includes(event.eventType) && (!OWN.includes(event.eventType) || event.reportId === reportId) && (event.eventType !== 'CLASSIFICATION_ACCEPTED' || byOfficial(event)))
    .map((event) => ({ type: event.eventType === 'CITIZEN_CONFIRMED' && event.actorRole !== UserRole.CITIZEN ? 'CLOSED_BY_OFFICIAL' : event.eventType, at: event.createdAt })).reverse();
}

async function eventsFor(incidentIds: string[]): Promise<Map<string, Event[]>> {
  const rows = incidentIds.length ? await prisma.$queryRaw<Array<Event & { incidentId: string }>>`
    SELECT incident_id "incidentId",event_type "eventType",actor_role "actorRole",metadata->>'reason' reason,report_id "reportId",created_at "createdAt"
    FROM incident_timeline_events WHERE incident_id=ANY(${incidentIds}::uuid[]) AND visibility='CITIZEN' ORDER BY sequence` : [];
  const grouped = new Map<string, Event[]>();
  for (const { incidentId, ...event } of rows) grouped.set(incidentId, [...(grouped.get(incidentId) ?? []), event]);
  return grouped;
}

const reportFields = {
  id: true, title: true, description: true, landmark: true, createdAt: true, photoUrl: true, categoryConfirmed: true, categorySuggested: true,
  access: { select: { trackingNumber: true, contactEmail: true } },
  incident: { select: { id: true, publicTrackingId: true, category: true, status: true, slaBreached: true, slaDeadline: true, departmentId: true, reportCount: true, citizenConfirmationDeadline: true, resolvedAt: true, deadlinePausedAt: true, slaState: { select: { resumeOn: true } }, ward: { select: { name: true } } } },
} satisfies Prisma.ReportSelect;
type ReportRow = Prisma.ReportGetPayload<{ select: typeof reportFields }>;

function summary(report: ReportRow, events: Event[]) {
  const { incident } = report;
  const stage: Stage = incident ? stageOf(incident, events) : 'review';
  const open = !['fixed', 'rejected', 'duplicate'].includes(stage);
  return {
    trackingId: report.access?.trackingNumber ?? incident?.publicTrackingId ?? null,
    title: report.title,
    category: incident?.category ?? report.categoryConfirmed ?? report.categorySuggested ?? 'OTHERS',
    ward: incident?.ward?.name ?? null,
    stage,
    sentAt: report.createdAt,
    updatedAt: events.at(-1)?.createdAt ?? report.createdAt,
    targetDate: open && !['checking', 'confirm'].includes(stage) ? incident?.slaDeadline ?? null : null,
    /** The repair has to wait until this day. Citizens learn that, not why. */
    pausedUntil: open && incident?.deadlinePausedAt ? incident.slaState?.resumeOn ?? null : null,
    answerBy: stage === 'confirm' ? incident?.citizenConfirmationDeadline ?? null : null,
  };
}

/** Every report this citizen sent, newest first. */
export async function citizenReports(userId: string) {
  const reports = await prisma.report.findMany({ where: { submitterRef: userId }, select: reportFields, orderBy: { createdAt: 'desc' } });
  const events = await eventsFor([...new Set(reports.flatMap((report) => report.incident?.id ?? []))]);
  return reports.map((report) => ({ id: report.id, incidentId: report.incident?.id ?? null, ...summary(report, events.get(report.incident?.id ?? '') ?? []) }));
}

/** One report. A guest gets no ids: the number and code open everything they may do. */
export async function citizenReport(where: Prisma.ReportWhereInput, accountId: string | null) {
  const report = await prisma.report.findFirst({ where, select: reportFields, orderBy: { createdAt: 'asc' } });
  if (!report) return null;
  const { incident } = report;
  const events = incident ? (await eventsFor([incident.id])).get(incident.id) ?? [] : [];
  const base = summary(report, events);
  const confirmation = base.stage === 'fixed' ? events.filter((event) => event.eventType === 'CITIZEN_CONFIRMED').at(-1) : undefined;
  const showRepair = Boolean(incident) && ['confirm', 'fixed'].includes(base.stage);
  const [photoUrl, department, repair, answer] = await Promise.all([
    createSignedMediaUrl(report.photoUrl).catch(() => null),
    incident?.departmentId ? prisma.department.findUnique({ where: { id: incident.departmentId }, select: { name: true } }) : null,
    showRepair ? prisma.resolutionSubmission.findFirst({ where: { incidentId: incident!.id }, orderBy: { submittedAt: 'desc' }, select: { evidencePath: true, notes: true, submittedAt: true } }) : null,
    incident && ['fixed', 'reopened', 'late', 'lateEscalated'].includes(base.stage) ? lastAnswer(incident.id) : null,
  ]);
  // Only the person's own words come back to them. Someone else's answer stays private.
  const own = answer && (accountId ? answer.citizenId === accountId : answer.reportId === report.id) ? answer : null;
  return {
    ...base,
    description: report.description,
    landmark: report.landmark,
    joinedTrackingId: incident && incident.publicTrackingId !== base.trackingId ? incident.publicTrackingId : null,
    department: department?.name ?? null,
    reportCount: incident?.reportCount ?? 1,
    steps: stepsOf(base.stage, report.createdAt, events),
    updates: updatesOf(report.id, events),
    closedReason: base.stage === 'rejected' ? events.filter((event) => event.eventType === 'REPORT_CLOSED').at(-1)?.reason ?? null : null,
    fixedBy: base.stage !== 'fixed' ? null : confirmation?.actorRole !== UserRole.CITIZEN ? 'official' as const : own?.kind === 'CONFIRM' ? 'you' as const : 'reporter' as const,
    photoUrl,
    repairPhotoUrl: repair ? await createSignedMediaUrl(repair.evidencePath).catch(() => null) : null,
    repairNote: repair?.notes ?? null,
    repairedAt: repair?.submittedAt ?? null,
    canAnswer: base.stage === 'confirm',
    canAppeal: base.stage === 'fixed' && isWithinAppealWindow(incident!.resolvedAt),
    appealUntil: base.stage === 'fixed' && incident!.resolvedAt ? new Date(incident!.resolvedAt.getTime() + APPEAL_WINDOW_DAYS * 86_400_000) : null,
    yourAnswer: own && own.kind !== 'CONFIRM' && base.stage !== 'fixed' ? { category: own.category, words: own.words } : null,
    ...(accountId ? {
      id: report.id,
      incidentId: incident?.id ?? null,
    } : { emailUpdates: Boolean(report.access?.contactEmail) }),
  };
}
