import { perPerson } from '../utils/limits';
import { NextFunction, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT } from '../middleware/auth';
import { deleteCitizenAccount, writeAccountCopy } from '../services/accountData';
import { recordSecurityEvent } from '../services/securityEvents';
import { clearSessionCookies } from '../utils/sessions';

const router = Router();
const fail = (res: Response, status: number, code: string, message: string) => res.status(status).json({ success: false, error: { code, message } });
const copyLimiter = rateLimit({ windowMs: 60 * 60_000, max: 5, keyGenerator: (req) => perPerson(req), standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'You have asked for several copies. Try again in an hour.' } } });
const citizensOnly = (req: AuthenticatedRequest, res: Response, next: NextFunction) => req.user!.role === UserRole.CITIZEN ? next() : fail(res, 403, 'CITIZEN_REQUIRED', 'An administrator manages official accounts.');

async function settings(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, displayName: true, role: true, departmentId: true, ward: { select: { name: true } }, mfaEnabled: true, notificationPreferences: { select: { emailProgress: true, emailAction: true } }, _count: { select: { recoveryCodes: { where: { usedAt: null } } } } } });
  return { email: user.email, displayName: user.displayName, role: user.role, department: user.departmentId ? (await prisma.department.findUnique({ where: { id: user.departmentId }, select: { name: true } }))?.name ?? null : null, ward: user.ward?.name ?? null, twoStep: user.mfaEnabled, recoveryCodesLeft: user._count.recoveryCodes, emailProgress: user.notificationPreferences?.emailProgress ?? true, emailAction: user.notificationPreferences?.emailAction ?? true };
}

router.get('/', authenticateJWT, async (req: AuthenticatedRequest, res, next) => {
  try { return res.json({ success: true, data: { account: await settings(req.user!.id) } }); } catch (error) { return next(error); }
});

router.patch('/', authenticateJWT, async (req: AuthenticatedRequest, res, next) => {
  const parsed = z.object({ displayName: z.string().trim().max(120).optional(), emailProgress: z.boolean().optional(), emailAction: z.boolean().optional(), locale: z.enum(['en', 'hi']).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Check the details and try again.');
  try {
    const userId = req.user!.id;
    const { displayName, locale, ...mail } = parsed.data;
    // The language of emails and notices follows the last choice in the app.
    if (locale) await prisma.user.update({ where: { id: userId }, data: { locale } });
    if (displayName !== undefined) await prisma.user.update({ where: { id: userId }, data: { displayName: displayName || null } });
    if (Object.keys(mail).length) await prisma.notificationPreference.upsert({ where: { userId }, update: mail, create: { userId, ...mail } });
    return res.json({ success: true, data: { account: await settings(userId) } });
  } catch (error) { return next(error); }
});

router.get('/copy', authenticateJWT, citizensOnly, copyLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="civique-my-data.html"', 'Cache-Control': 'no-store' });
    await writeAccountCopy(req.user!.id, (part) => { res.write(part); });
    await recordSecurityEvent(prisma, { type: 'DATA_EXPORTED', userId: req.user!.id, success: true, req });
    return res.end();
  } catch (error) {
    if (!res.headersSent) { res.removeHeader('Content-Disposition'); return next(error); }
    // Half a file must not look complete, so the download fails in the browser instead.
    return res.destroy(error as Error);
  }
});

router.post('/delete', authenticateJWT, citizensOnly, async (req: AuthenticatedRequest, res, next) => {
  if (req.body?.confirm !== 'DELETE') return fail(res, 400, 'CONFIRMATION_REQUIRED', 'Type DELETE to confirm.');
  try {
    if (!await deleteCitizenAccount(req.user!.id)) return fail(res, 409, 'ACCOUNT_NOT_DELETED', 'This account could not be deleted.');
    // Without the request, so no address or browser is stored again for someone who asked to be forgotten.
    await recordSecurityEvent(prisma, { type: 'ACCOUNT_DELETED', userId: req.user!.id, success: true });
    clearSessionCookies(res);
    return res.json({ success: true, data: { deleted: true } });
  } catch (error) { return next(error); }
});

export default router;
