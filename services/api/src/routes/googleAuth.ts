import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { User, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { isOfficialRole, readCookie } from '../services/accountAccess';
import { GoogleIdentity, beginGoogleSignIn, finishGoogleSignIn, googleConfigured } from '../services/googleSignIn';
import { recordSecurityEvent } from '../services/securityEvents';
import { clearGoogleCookie, revokeAllSessions, setGoogleCookie, startSession } from '../utils/sessions';
import { webUrl } from '../utils/env';

const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, handler: (_req, res) => res.redirect(webUrl('/signin?notice=google-failed')) });

/** Finds or makes the citizen for a Google identity. Officials always use their password and second step. */
export async function citizenForGoogle(identity: GoogleIdentity): Promise<User | 'OFFICIAL' | 'SUSPENDED'> {
  const user = await prisma.user.findUnique({ where: { googleSubject: identity.subject } }) ?? await prisma.user.findUnique({ where: { email: identity.email } });
  if (!user) return prisma.user.create({ data: { email: identity.email, googleSubject: identity.subject, emailVerifiedAt: new Date(), role: UserRole.CITIZEN } });
  if (isOfficialRole(user.role)) return 'OFFICIAL';
  if (!user.active) return 'SUSPENDED';
  if (user.googleSubject === identity.subject) return user;
  if (user.googleSubject) throw new Error('GOOGLE_ACCOUNT_MISMATCH');
  // Whoever typed a password for an address they never confirmed must not keep a way in.
  const unproven = !user.emailVerifiedAt;
  if (unproven) await revokeAllSessions(user.id);
  return prisma.user.update({ where: { id: user.id }, data: { googleSubject: identity.subject, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), ...(unproven ? { passwordHash: null } : {}) } });
}

router.get('/start', limiter, (_req: Request, res: Response) => {
  if (!googleConfigured()) return res.redirect(webUrl('/signin?notice=google-unavailable'));
  const { url, cookie } = beginGoogleSignIn();
  setGoogleCookie(res, cookie);
  res.redirect(url);
});

router.get('/callback', limiter, async (req: Request, res: Response) => {
  const cookie = readCookie(req.headers.cookie, 'civique_google');
  const { code, state, error } = req.query;
  clearGoogleCookie(res);
  if (!googleConfigured()) return res.redirect(webUrl('/signin?notice=google-unavailable'));
  if (error === 'access_denied') return res.redirect(webUrl('/signin?notice=google-cancelled'));
  try {
    if (typeof code !== 'string' || typeof state !== 'string' || !cookie) throw new Error('GOOGLE_CALLBACK_INVALID');
    const user = await citizenForGoogle(await finishGoogleSignIn({ code, state, cookie }));
    if (user === 'OFFICIAL') return res.redirect(webUrl('/signin?notice=google-official'));
    if (user === 'SUSPENDED') return res.redirect(webUrl('/signin?notice=suspended'));
    await startSession(res, user);
    await recordSecurityEvent(prisma, { type: 'LOGIN_SUCCESS', userId: user.id, success: true, req, metadata: { method: 'GOOGLE' } });
    return res.redirect(webUrl('/'));
  } catch (failure) {
    console.error(JSON.stringify({ module: 'auth', operation: 'google.callback', status: 'ERROR', reason: failure instanceof Error ? failure.message.slice(0, 80) : 'UNKNOWN' }));
    await recordSecurityEvent(prisma, { type: 'LOGIN_FAILURE', success: false, req, metadata: { reason: 'GOOGLE_SIGN_IN_FAILED' } }).catch(() => undefined);
    return res.redirect(webUrl('/signin?notice=google-failed'));
  }
});

export default router;
