import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { IncidentStatus, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { normalizeImageBuffer, upload } from '../middleware/upload';
import { logIncidentChange } from '../utils/audit';
import { createSignedMediaUrl, supabase } from '../utils/supabase';
import { setClock } from './deadlines';
import { isWithinAppealWindow } from './resolutionVerificationPolicy';
import { emitLifecycle } from './workflowEvents';

/** What a person can say is wrong with a repair. */
export const NOT_FIXED = ['NOTHING_DONE', 'DONE_BADLY', 'CAME_BACK', 'WRONG_PLACE'] as const;
export const ANSWERS = ['CONFIRM', 'DISPUTE', 'APPEAL'] as const;
export type AnswerKind = (typeof ANSWERS)[number];
/** Someone who reported this problem: an account, or a guest who opened the report with its number and code. */
export type Reporter = { accountId: string; reportId?: undefined } | { reportId: string; accountId?: undefined };
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const BUCKET = 'report-images';

/** An answer may carry one photo. A broken upload is the sender's problem, not a server error. */
export const optionalPhoto = (req: Request, res: Response, next: NextFunction) => upload.single('photo')(req, res, (error: unknown) => (error ? res.status(400).json({ success: false, error: { code: 'INVALID_IMAGE_CONTENT', message: 'We could not open this photo. Choose another one, up to 5 MB.' } }) : next()));

async function storePhoto(incidentId: string, file: Express.Multer.File) {
  let image: Awaited<ReturnType<typeof normalizeImageBuffer>>;
  try { image = await normalizeImageBuffer(file.buffer, file.mimetype); } catch { throw fail('INVALID_IMAGE_CONTENT', 'We could not open this photo. Please choose another one.'); }
  const path = `answers/${incidentId}/${crypto.randomBytes(24).toString('hex')}.webp`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, image.buffer, { contentType: image.mimeType, upsert: false });
  if (error) throw new Error(`STORAGE_UPLOAD_FAILED: ${error.message}`);
  return path;
}

/** Saves the answer of a person who reported the problem. The first answer decides for everyone who reported it. */
export async function saveAnswer({ who, incidentId, kind, category, words, photo, key }: { who: Reporter; incidentId: string; kind: AnswerKind; category: string | null; words: string; photo?: Express.Multer.File; key: string }) {
  if (!key || key.length > 160) throw fail('VALIDATION_ERROR', 'Reload the page and answer again.');
  if (kind !== 'CONFIRM' && words.length < (kind === 'APPEAL' ? 10 : 5)) throw fail('VALIDATION_ERROR', `Write what is wrong, in at least ${kind === 'APPEAL' ? 10 : 5} characters.`);
  if (words.length > 1000) throw fail('VALIDATION_ERROR', 'Write at most 1000 characters.');
  if (category && !(NOT_FIXED as readonly string[]).includes(category)) throw fail('VALIDATION_ERROR', 'Choose what is wrong from the list.');
  const { accountId = null, reportId = null } = who;
  const owns = { id: incidentId, reports: { some: accountId ? { submitterRef: accountId } : { id: reportId! } } };
  if (!await prisma.incident.count({ where: owns })) throw fail('NOT_FOUND', 'Report was not found.');
  const photoPath = kind !== 'CONFIRM' && photo ? await storePhoto(incidentId, photo) : null;
  let used = false;
  try {
    return await prisma.$transaction(async (tx) => {
      // Two people may answer at the same moment. The second one waits here and then sees the first answer.
      await tx.$queryRaw`SELECT id FROM incidents WHERE id=${incidentId}::uuid FOR UPDATE`;
      const incident = await tx.incident.findFirstOrThrow({ where: owns });
      const priors = await tx.$queryRaw<Array<{ incident_id: string; citizen_id: string | null; report_id: string | null }>>`
        SELECT incident_id,citizen_id,report_id FROM resolution_decisions WHERE idempotency_key=${key} UNION ALL SELECT incident_id,citizen_id,report_id FROM resolution_appeals WHERE idempotency_key=${key}`;
      if (priors[0]) {
        const same = priors[0].incident_id === incidentId && (accountId ? priors[0].citizen_id === accountId : priors[0].report_id === reportId);
        if (!same) throw fail('FORBIDDEN', 'This answer belongs to someone else.');
        return incident;
      }
      const change = (status: IncidentStatus) => tx.incident.update({ where: { id: incidentId }, data: { status, resolvedAt: status === 'RESOLVED' ? new Date() : null, citizenConfirmationDeadline: null } });
      // Without an account there is no person to name. The audit entry points to the report.
      const actor = accountId ?? `report:${reportId}`;
      if (kind === 'APPEAL') {
        if (incident.status !== IncidentStatus.RESOLVED) throw fail('INVALID_STATE', 'This report is not closed, so there is nothing to open again.');
        if (!isWithinAppealWindow(incident.resolvedAt)) throw fail('APPEAL_WINDOW_EXPIRED', 'The 7 days to open it again are over. Please send a new report.');
        const [appeal] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO resolution_appeals (incident_id,citizen_id,report_id,reason,category,photo_path,idempotency_key) VALUES (${incidentId}::uuid,${accountId}::uuid,${reportId}::uuid,${words},${category},${photoPath},${key}) RETURNING id`;
        const saved = await change(IncidentStatus.REOPENED), { status } = saved;
        await setClock(tx, saved, { start: new Date(), newRound: true });
        await logIncidentChange(tx, incidentId, 'RESOLUTION_APPEALED', actor, { reason: words, category, appealId: appeal.id, newStatus: status });
        await emitLifecycle(tx, { incidentId, eventType: 'INCIDENT_REOPENED', state: status, actorRole: UserRole.CITIZEN, actorLabel: 'Citizen appeal', metadata: { notes: words, category, appealId: appeal.id }, correlationId: `appeal:${appeal.id}` });
        used = true;
        return saved;
      }
      if (incident.status !== IncidentStatus.CITIZEN_CONFIRMATION) throw fail('INVALID_STATE', 'Someone has already answered, or the repair is not ready to be answered.');
      await tx.$executeRaw`INSERT INTO resolution_decisions (incident_id,citizen_id,report_id,action,notes,category,photo_path,idempotency_key) VALUES (${incidentId}::uuid,${accountId}::uuid,${reportId}::uuid,${kind}::"ResolutionDecisionAction",${words || null},${category},${photoPath},${key})`;
      const saved = await change(kind === 'CONFIRM' ? IncidentStatus.RESOLVED : IncidentStatus.REOPENED), { status } = saved;
      // The earlier deadline belonged to the earlier repair.
      if (kind === 'DISPUTE') await setClock(tx, saved, { start: new Date(), newRound: true });
      const eventType = kind === 'CONFIRM' ? 'CITIZEN_CONFIRMED' : 'CITIZEN_DISPUTED';
      await logIncidentChange(tx, incidentId, eventType, actor, { notes: words, category, newStatus: status });
      await emitLifecycle(tx, { incidentId, eventType, state: status, actorRole: UserRole.CITIZEN, actorLabel: 'Citizen', metadata: { notes: words, category }, correlationId: `citizen-decision:${key}` });
      used = true;
      return saved;
    }, { maxWait: 15_000, timeout: 30_000 });
  } finally {
    // A photo of an answer that was not saved must not stay behind.
    if (photoPath && !used) await supabase.storage.from(BUCKET).remove([photoPath]).catch(() => undefined);
  }
}

type SavedAnswer = { kind: AnswerKind; category: string | null; words: string | null; photoPath: string | null; citizenId: string | null; reportId: string | null; at: Date };
/** The newest answer about a problem, from anyone who reported it. */
export async function lastAnswer(incidentId: string): Promise<SavedAnswer | null> {
  const [row] = await prisma.$queryRaw<SavedAnswer[]>`
    SELECT * FROM (
      SELECT action::text "kind",category,notes "words",photo_path "photoPath",citizen_id "citizenId",report_id "reportId",created_at "at" FROM resolution_decisions WHERE incident_id=${incidentId}::uuid
      UNION ALL SELECT 'APPEAL',category,reason,photo_path,citizen_id,report_id,created_at FROM resolution_appeals WHERE incident_id=${incidentId}::uuid
    ) answers ORDER BY "at" DESC LIMIT 1`;
  return row ?? null;
}
/** The same for officials and field workers: what was said, never who said it. */
export async function answerForStaff(incidentId: string) {
  const answer = await lastAnswer(incidentId);
  if (!answer) return null;
  return { kind: answer.kind, category: answer.category, words: answer.words, at: answer.at, photoUrl: answer.photoPath ? await createSignedMediaUrl(answer.photoPath).catch(() => null) : null };
}
/** Status codes for the errors above. */
export const answerStatus = (code?: string) => ({ NOT_FOUND: 404, FORBIDDEN: 403, INVALID_STATE: 409, APPEAL_WINDOW_EXPIRED: 409, VALIDATION_ERROR: 400, INVALID_IMAGE_CONTENT: 400 } as Record<string, number>)[code ?? ''] ?? 500;
