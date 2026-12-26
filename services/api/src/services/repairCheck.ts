import { can } from './rbac';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { incidentScope } from '../utils/scope';
import { createSignedMediaUrl } from '../utils/supabase';
import { answerForStaff } from './citizenAnswer';
import { NEAR_METERS } from './fieldJob';
import { canTriage } from './policies';
import type { PolicyActor } from './policies';

type Ai = { outcome?: unknown; confidence?: unknown; rationale?: unknown; authenticity?: { verdict?: unknown } };
export type Opinion = { state: 'waiting' | 'off' } | { state: 'repaired' | 'notRepaired' | 'unsure'; confidence: number | null; words: string | null };
/** What the AI said. A clear "no" stays one, also when it doubts the photo. Anything it did not clearly say is "unsure", and that has no percentage. */
export function opinionOf(result: Prisma.JsonValue | null, tried: boolean): Opinion {
  const ai = (result as { ai?: Ai } | null)?.ai;
  if (!ai) return { state: tried ? 'off' : 'waiting' };
  const confidence = typeof ai.confidence === 'number' && ai.confidence >= 0 && ai.confidence <= 1 ? ai.confidence : null;
  const state = ai.outcome === 'REJECTED' ? 'notRepaired' : ai.outcome === 'VERIFIED' && ai.authenticity?.verdict !== 'SUSPICIOUS' ? 'repaired' : 'unsure';
  return { state, confidence: state === 'unsure' ? null : confidence, words: typeof ai.rationale === 'string' && ai.rationale.trim() ? ai.rationale.trim() : null };
}

const link = (path?: string | null) => (path ? createSignedMediaUrl(path).catch(() => null) : null);
/** Everything an official needs to judge the newest repair. Null when it is outside the area or no repair was sent. */
export async function repairCheck(actor: PolicyActor, id: string) {
  const incident = await prisma.incident.findFirst({
    where: { id, ...incidentScope(actor) },
    include: {
      ward: { select: { name: true } }, workOrder: { select: { workerId: true, startedAt: true } }, reports: { orderBy: { createdAt: 'asc' }, take: 1, select: { title: true, photoUrl: true, createdAt: true } },
      resolutionSubmissions: { orderBy: { submittedAt: 'desc' }, include: { worker: { select: { email: true } } } },
    },
  });
  const [sent, ...earlier] = incident?.resolutionSubmissions ?? [];
  if (!incident || !sent) return null;
  const [report] = incident.reports;
  const [usedRepair, usedReport, job, before, after, answer] = await Promise.all([
    prisma.resolutionSubmission.count({ where: { evidenceSha256: sent.evidenceSha256, id: { not: sent.id } } }),
    prisma.mediaAsset.count({ where: { sha256: sent.evidenceSha256 } }),
    prisma.job.findUnique({ where: { idempotencyKey: `resolution-verification:${sent.id}` }, select: { attempts: true, status: true } }),
    link(report?.photoUrl), link(sent.evidencePath), answerForStaff(id),
  ]);
  return {
    id, trackingId: incident.publicTrackingId, title: report?.title ?? null, category: incident.category, ward: incident.ward?.name ?? null, status: incident.status,
    open: incident.status === 'AI_VERIFICATION', mayDecide: await can(actor.role, 'repairs.check') && canTriage(actor, incident),
    before: { photoUrl: before, at: report?.createdAt ?? null }, after: { photoUrl: after, at: sent.captureAt }, workerEmail: sent.worker.email, notes: sent.notes, siteSafe: sent.siteSafe, attempt: earlier.length + 1,
    checks: {
      place: { state: sent.placeCheck === 'NEAR' ? 'ok' as const : sent.placeCheck === 'FAR' ? 'bad' as const : 'ask' as const, meters: sent.distanceMeters, limit: NEAR_METERS },
      person: { state: incident.workOrder?.workerId === sent.workerId ? 'ok' as const : 'bad' as const },
      time: { state: !incident.workOrder?.startedAt ? 'ask' as const : sent.captureAt >= incident.workOrder.startedAt ? 'ok' as const : 'bad' as const },
      fresh: { state: usedRepair || usedReport ? 'bad' as const : 'ok' as const },
    },
    opinion: opinionOf(sent.verificationResult, Boolean(job && (job.attempts > 0 || !['QUEUED', 'RUNNING'].includes(job.status)))),
    answer: answer && answer.at < sent.submittedAt && answer.kind !== 'CONFIRM' ? answer : null,
  };
}
