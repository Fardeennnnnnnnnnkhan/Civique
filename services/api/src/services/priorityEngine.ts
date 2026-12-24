import { UserRole } from '@prisma/client';
import type { IncidentStatus, Prisma, PrismaClient } from '@prisma/client';
import { logIncidentChange } from '../utils/audit';
import { appendTimeline } from './workflowEvents';

export type PriorityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type PrioritySignal = { key: string; points: number; explanation: string };
export type PriorityEvaluation = { policyVersion: string; score: number; level: PriorityLevel; signals: PrioritySignal[] };

const POLICY_VERSION = 'm15-v2';
const CATEGORY_WEIGHTS: Record<string, number> = { WATER_LEAK: 18, SEWAGE: 22, STORM_DRAIN: 20, POTHOLE: 12, TRAFFIC_SIGN: 14, STREETLIGHT: 10, GARBAGE: 10, TREE_FALL: 22, ILLEGAL_PARKING: 8, OTHER: 5, OTHERS: 5 };

export function calculatePriority(input: { category: string; severity?: string | null; hazard?: boolean; hazardUnchecked?: boolean; sensitiveLocation?: boolean; reportCount?: number; corroboratedReports?: number; ageHours?: number; slaHoursRemaining?: number | null; aiConfidence?: number | null; }): PriorityEvaluation {
  const signals: PrioritySignal[] = [];
  const categoryPoints = CATEGORY_WEIGHTS[input.category.toUpperCase()] ?? 5;
  signals.push({ key: 'CATEGORY_RISK', points: categoryPoints, explanation: `${input.category} has a configured civic-risk weight` });
  const severityPoints = ({ LOW: 0, MEDIUM: 8, HIGH: 16, CRITICAL: 25 } as Record<string, number>)[String(input.severity || 'MEDIUM').toUpperCase()] ?? 8;
  signals.push({ key: 'OBSERVED_SEVERITY', points: severityPoints, explanation: input.severity ? `Severity contributes ${severityPoints} points` : 'Same starting points for every report. The urgency a citizen chooses is shown to officials but not counted' });
  if (input.hazard) signals.push({ key: 'PUBLIC_HAZARD', points: 20, explanation: 'The report mentions a danger, and an official has read it' });
  else if (input.hazardUnchecked) signals.push({ key: 'PUBLIC_HAZARD', points: 0, explanation: 'The report mentions a danger. It counts after an official has checked the report' });
  if (input.sensitiveLocation) signals.push({ key: 'SENSITIVE_LOCATION', points: 12, explanation: 'The location is covered by an elevated-protection policy' });
  const corroboration = Math.min(15, Math.max(0, (input.corroboratedReports ?? Math.max(0, (input.reportCount ?? 1) - 1)) * 3));
  if (corroboration > 0) signals.push({ key: 'CORROBORATION', points: corroboration, explanation: `${Math.max(0, input.corroboratedReports ?? 0)} corroborating report(s), bounded at 15 points` });
  const age = Math.min(10, Math.max(0, Math.floor((input.ageHours ?? 0) / 24) * 2));
  if (age > 0) signals.push({ key: 'AGE', points: age, explanation: 'Unresolved age increases urgency gradually' });
  if (input.slaHoursRemaining != null && input.slaHoursRemaining <= 4) signals.push({ key: 'SLA_PROXIMITY', points: input.slaHoursRemaining <= 0 ? 18 : 10, explanation: input.slaHoursRemaining <= 0 ? 'SLA deadline has passed' : 'SLA deadline is within four hours' });
  const aiPoints = input.aiConfidence != null && input.aiConfidence >= 0.8 ? 5 : 0;
  if (aiPoints) signals.push({ key: 'AI_CONFIDENCE_BONUS', points: aiPoints, explanation: 'High-confidence AI evidence is a bounded input, not an authority' });
  const score = Math.min(100, signals.reduce((total, signal) => total + signal.points, 0));
  const level: PriorityLevel = score >= 75 ? 'CRITICAL' : score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW';
  return { policyVersion: POLICY_VERSION, score, level, signals };
}

export function priorityPolicyVersion() { return POLICY_VERSION; }

type PriorityIncidentSource = { category: string; reportCount: number; createdAt: Date; slaDeadline: Date | null };
type PriorityReportSource = { description?: string | null } | undefined;

/**
 * Single source of truth for turning an incident and its latest report into policy inputs.
 * The urgency a citizen chose is left out on purpose: officials see it and decide. For the same reason, and because
 * the AI may have written the words, a danger in the description counts only after an official has checked the report.
 */
export function evaluateIncidentPriority(incident: PriorityIncidentSource, latest: PriorityReportSource, checked: boolean, now = Date.now()): PriorityEvaluation {
  const hazard = latest?.description ? /danger|hazard|blocked|accident|injury/i.test(latest.description) : false;
  const slaHoursRemaining = incident.slaDeadline ? (incident.slaDeadline.getTime() - now) / 3600000 : null;
  return calculatePriority({
    category: incident.category,
    reportCount: incident.reportCount,
    ageHours: (now - incident.createdAt.getTime()) / 3600000,
    slaHoursRemaining,
    corroboratedReports: Math.max(0, incident.reportCount - 1),
    hazard: hazard && checked,
    hazardUnchecked: hazard && !checked,
  });
}

const UNCHECKED: IncidentStatus[] = ['REPORTED', 'AI_REVIEW', 'OPEN'];
/** True once an official confirmed the type or accepted the problem. The AI confirming a type does not count. */
export async function checkedByOfficial(db: Prisma.TransactionClient, incident: { id: string; status: IncidentStatus }): Promise<boolean> {
  if (!UNCHECKED.includes(incident.status)) return true;
  return Boolean(await db.incidentTimelineEvent.findFirst({ where: { incidentId: incident.id, eventType: 'CLASSIFICATION_ACCEPTED', actorRole: { not: UserRole.CITIZEN } }, select: { id: true } }));
}

/** Overrides end on their date: the calculated priority returns and the change is audited. */
export async function endExpiredOverrides(db: PrismaClient): Promise<number> {
  const ended = await db.$queryRaw<Array<{ id: string; incidentId: string; level: string }>>`SELECT id,incident_id "incidentId",override_level "level" FROM priority_overrides WHERE revoked_at IS NULL AND expires_at<=NOW() ORDER BY expires_at LIMIT 100`;
  let count = 0;
  for (const override of ended) await db.$transaction(async (tx) => {
    // Two servers may run this at once. Only the one that ends the override goes on.
    if (!await tx.$executeRaw`UPDATE priority_overrides SET revoked_at=NOW() WHERE id=${override.id}::uuid AND revoked_at IS NULL`) return;
    const evaluation = await persistIncidentPriority(tx, override.incidentId);
    await logIncidentChange(tx, override.incidentId, 'PRIORITY_OVERRIDE_EXPIRED', 'PRIORITY_POLICY', { overrideId: override.id, previousLevel: override.level, level: evaluation?.level ?? null, policyVersion: POLICY_VERSION });
    await appendTimeline(tx, { incidentId: override.incidentId, eventType: 'PRIORITY_RETURNED', visibility: 'OFFICIAL', metadata: { level: evaluation?.level ?? null }, correlationId: `priority-expired:${override.id}` });
    count += 1;
  });
  return count;
}

/**
 * Persists the deterministic policy result on the incident. An active, unrevoked manual
 * override always wins, so this never clobbers an official's decision.
 */
export async function persistIncidentPriority(tx: Prisma.TransactionClient, incidentId: string): Promise<PriorityEvaluation | null> {
  const incident = await tx.incident.findUnique({ where: { id: incidentId }, include: { reports: { orderBy: { createdAt: 'desc' }, take: 1 } } });
  if (!incident) return null;
  const overrides = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM priority_overrides WHERE incident_id=${incidentId}::uuid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>NOW()) LIMIT 1`;
  if (overrides.length) return null;
  const evaluation = evaluateIncidentPriority(incident, incident.reports[0], await checkedByOfficial(tx, incident));
  await tx.incident.update({ where: { id: incidentId }, data: { priority: evaluation.level, priorityScore: evaluation.score } });
  return evaluation;
}
