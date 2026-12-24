import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db';
import { ANSWERS, answerStatus, optionalPhoto, saveAnswer } from '../services/citizenAnswer';
import { citizenReport } from '../services/citizenReport';
import { broadcastIncident } from '../utils/socket';
import { matchesSecretCode } from '../services/reportAccess';

const router = Router();
const limited = (code: string, message: string) => ({ success: false, error: { code, message } });
const tooMany = limited('TOO_MANY_TRIES', 'Too many tries. Wait 15 minutes and try again.');
/** Only wrong answers count, so someone who has the right code can look as often as they like. */
const wrongAnswers = rateLimit({ windowMs: 15 * 60_000, max: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: tooMany });
const wrongAnswersForOneReport = rateLimit({
  windowMs: 15 * 60_000, max: 30, skipSuccessfulRequests: true, standardHeaders: false, legacyHeaders: false, message: tooMany,
  keyGenerator: (req) => `report:${String(req.body?.trackingNumber ?? '').trim().toUpperCase().slice(0, 40)}`,
});
const emailChanges = rateLimit({ windowMs: 60 * 60_000, max: 20, standardHeaders: true, legacyHeaders: false, message: limited('RATE_LIMIT_EXCEEDED', 'Too many changes. Try again in an hour.') });

const keys = z.object({ trackingNumber: z.string().trim().toUpperCase().min(5).max(40), secretCode: z.string().trim().min(8).max(20) });

/** The report id when both match. The same answer for an unknown number, a wrong code and a report from an account. */
async function openWithCode(body: unknown): Promise<string | null> {
  const parsed = keys.safeParse(body);
  if (!parsed.success) return null;
  const { trackingNumber, secretCode } = parsed.data;
  const access = await prisma.reportAccess.findUnique({ where: { trackingNumber }, select: { reportId: true, codeHash: true } });
  return matchesSecretCode(trackingNumber, secretCode, access?.codeHash ?? null) ? access!.reportId : null;
}
const notFound = limited('REPORT_NOT_FOUND', 'The number and the code do not match.');

// POST, so the secret code never appears in an address or a log.
router.post('/', wrongAnswers, wrongAnswersForOneReport, async (req, res, next) => {
  try {
    const id = await openWithCode(req.body);
    const report = id && await citizenReport({ id }, null);
    return report ? res.set('Cache-Control', 'no-store').json({ success: true, data: { report } }) : res.status(404).json(notFound);
  } catch (error) { return next(error); }
});

/** Adds, changes or (with an empty address) stops email updates for a guest's report. */
router.post('/email', emailChanges, wrongAnswers, wrongAnswersForOneReport, async (req, res, next) => {
  try {
    const email = z.union([z.literal(''), z.string().trim().toLowerCase().email().max(254)]).safeParse(req.body?.email);
    if (!email.success) return res.status(400).json(limited('INVALID_EMAIL', 'Check the email address.'));
    const id = await openWithCode(req.body);
    if (!id) return res.status(404).json(notFound);
    await prisma.reportAccess.update({ where: { reportId: id }, data: { contactEmail: email.data || null } });
    return res.json({ success: true, data: { emailUpdates: Boolean(email.data) } });
  } catch (error) { return next(error); }
});

/** A guest says if the repair is good, or asks to open a closed problem again. */
router.post('/answer', optionalPhoto, wrongAnswers, wrongAnswersForOneReport, async (req, res, next) => {
  try {
    const answer = z.object({ action: z.enum(ANSWERS), category: z.string().trim().optional(), notes: z.string().trim().max(1000).optional(), idempotencyKey: z.string().uuid() }).safeParse(req.body);
    if (!answer.success) return res.status(400).json(limited('VALIDATION_ERROR', 'Reload the page and answer again.'));
    const id = await openWithCode(req.body);
    const report = id ? await prisma.report.findUnique({ where: { id }, select: { incidentId: true } }) : null;
    if (!id || !report?.incidentId) return res.status(404).json(notFound);
    const { action, category, notes, idempotencyKey } = answer.data;
    const incident = await saveAnswer({ who: { reportId: id }, incidentId: report.incidentId, kind: action, category: category || null, words: notes ?? '', photo: req.file, key: idempotencyKey });
    void broadcastIncident('incident:updated', incident);
    return res.json({ success: true, data: { saved: true } });
  } catch (error: any) { return error.code && answerStatus(error.code) < 500 ? res.status(answerStatus(error.code)).json(limited(error.code, error.message)) : next(error); }
});

export default router;
