import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../db';
import { User, UserRole } from '@prisma/client';
import { clearSessionCookies, hashToken, rotateSession, revokeSession, revokeAllSessions, setCsrfCookie, startSession } from '../utils/sessions';
import rateLimit from 'express-rate-limit';
import { AuthenticatedRequest, authenticateBeforeNewPassword, authenticateBeforeTwoStep, authenticateJWT, requireCookieCsrf } from '../middleware/auth';
import { z } from 'zod';
import { AuthTokenPurpose, consumeAuthActionTokenWithDb, inspectAuthActionToken } from '../services/authTokens';
import { isOfficialRole, needsTwoStepSetup, readCookie } from '../services/accountAccess';
import { officialArea, sendAccountExistsEmail, sendPasswordResetEmail, sendVerificationEmail } from '../services/accountEmails';
import googleAuthRouter from './googleAuth';
import { createMfaEnrollment, createRecoveryCodes, decryptMfaSecret, encryptMfaSecret, hashRecoveryCode, recoveryCodePattern, verifyTotpCode } from '../services/mfa';
import { recordSecurityEvent } from '../services/securityEvents';
import { rightsOf } from '../services/rbac';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts' } } });
// Refreshing is routine, so it must not use up someone's sign-in attempts.
const refreshLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } } });
const linkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } } });
const renewLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many attempts' } } });
const recoveryLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many recovery attempts' } } });

router.use('/google', googleAuthRouter);

const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());
const passwordSchema = z.string().min(8).max(128).regex(/[a-z]/, 'Password must include a lowercase letter').regex(/[A-Z]/, 'Password must include an uppercase letter').regex(/[0-9]/, 'Password must include a number');
const passwordRequirementsMessage = 'Password must be 8–128 characters and include at least one lowercase letter, one uppercase letter, and one number.';

const getAccessTokenSecret = () => { if (!process.env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET is not configured'); return process.env.JWT_ACCESS_SECRET; };
const linkToken = z.string().min(32).max(256);
const secondStepSchema = z.union([z.string().regex(/^\d{6}$/), z.string().regex(recoveryCodePattern)]);
// Compared when an address has no password, so both answers take the same time.
const NO_PASSWORD_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);

const refuse = (res: Response, status: number, code: string, message: string, extra: object = {}) => res.status(status).json({ success: false, error: { code, message, ...extra } });

function generateMfaChallenge(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'MFA_CHALLENGE' }, getAccessTokenSecret(), { expiresIn: '5m' });
}

/** What a page may know about whoever just signed in. Tokens are in HttpOnly cookies only. */
const signedIn = (user: User) => ({ user: { id: user.id, email: user.email, role: user.role }, nextStep: user.mustChangePassword ? 'PASSWORD_CHANGE' : needsTwoStepSetup(user) ? 'TWO_STEP_SETUP' : null });
const temporaryPasswordOver = (user: User) => user.mustChangePassword && (!user.temporaryPasswordExpiresAt || user.temporaryPasswordExpiresAt <= new Date());

/** Accepts the code from the app, or a recovery code that has not been used yet. */
async function passesSecondStep(user: User, code: string, req: Request): Promise<boolean> {
  if (/^\d{6}$/.test(code)) {
    try { return Boolean(user.mfaSecretEncrypted && verifyTotpCode(decryptMfaSecret(user.mfaSecretEncrypted), code)); } catch { return false; }
  }
  const used = await prisma.recoveryCode.updateMany({ where: { userId: user.id, codeHash: hashRecoveryCode(user.id, code), usedAt: null }, data: { usedAt: new Date() } });
  if (used.count === 1) await recordSecurityEvent(prisma, { type: 'RECOVERY_CODE_USED', userId: user.id, success: true, req });
  return used.count === 1;
}

// POST /api/v1/auth/register
// The answer is the same whether or not the address has an account; only the email differs.
router.post('/register', authLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ email: emailSchema, password: passwordSchema, name: z.string().trim().max(120).optional() }).safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'VALIDATION_ERROR', 'Enter a valid email and a password with at least 8 characters, upper/lowercase letters, and a number', { details: parsed.error.flatten().fieldErrors });
  const { email, password, name } = parsed.data;
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && (existing.emailVerifiedAt || !existing.active || isOfficialRole(existing.role))) {
      if (existing.active) await sendAccountExistsEmail(prisma, { id: existing.id, email });
    } else {
      const details = { passwordHash, displayName: name || null };
      const user = existing
        ? await prisma.user.update({ where: { id: existing.id }, data: details })
        : await prisma.user.create({ data: { email, role: UserRole.CITIZEN, ...details } });
      await sendVerificationEmail(prisma, { id: user.id, email });
      await recordSecurityEvent(prisma, { type: 'ACCOUNT_REGISTERED', userId: user.id, success: true, req });
    }
    return res.status(202).json({ success: true, data: { message: 'Check your email. We sent a link to finish your account.' } });
  } catch (err) {
    console.error('Registration failed:', err);
    return refuse(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong during registration');
  }
});

// POST /api/v1/auth/email-verification/resend — by address, or by an old link so the page never needs the address.
router.post('/email-verification/resend', recoveryLimiter, async (req: Request, res: Response) => {
  const parsed = z.union([z.object({ email: emailSchema }), z.object({ token: linkToken })]).safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'VALIDATION_ERROR', 'Enter a valid email address');
  const user = 'email' in parsed.data
    ? await prisma.user.findUnique({ where: { email: parsed.data.email } })
    : (await inspectAuthActionToken(prisma, parsed.data.token, AuthTokenPurpose.EMAIL_VERIFICATION)).record?.user;
  if (user?.active && user.email && !user.emailVerifiedAt && !isOfficialRole(user.role)) await sendVerificationEmail(prisma, { id: user.id, email: user.email });
  return res.status(202).json({ success: true, data: { message: 'If that address is waiting to be confirmed, a new link is on its way.' } });
});

router.post('/email-verification/confirm', linkLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ token: linkToken }).safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'INVALID_OR_EXPIRED_TOKEN', 'This link does not work.');
  const confirmed = await consumeAuthActionTokenWithDb(prisma, parsed.data.token, AuthTokenPurpose.EMAIL_VERIFICATION, async (tx, userId) => {
    await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await recordSecurityEvent(tx, { type: 'EMAIL_VERIFIED', userId, success: true, req });
    return userId;
  });
  if (!confirmed) {
    // Opening the same link twice is not a problem.
    const { state, record } = await inspectAuthActionToken(prisma, parsed.data.token, AuthTokenPurpose.EMAIL_VERIFICATION);
    if (!record?.user.emailVerifiedAt) return refuse(res, 400, 'INVALID_OR_EXPIRED_TOKEN', 'This link has expired.', { state });
  }
  return res.json({ success: true, data: { verified: true } });
});

// POST /api/v1/auth/login
router.post('/login', authLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ email: emailSchema, password: z.string().min(1).max(128), mfaCode: secondStepSchema.optional() }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Email and password are required'
      }
    });
  }
  const { email, password, mfaCode } = parsed.data;

  try {
    const user = await prisma.user.findUnique({
      where: { email }
    });

    const isMatch = await bcrypt.compare(password, user?.passwordHash ?? NO_PASSWORD_HASH);
    const failed = (reason: string) => void recordSecurityEvent(prisma, { type: 'LOGIN_FAILURE', userId: user?.id, success: false, req, metadata: { reason } }).catch(() => undefined);
    if (!user?.passwordHash || !isMatch) {
      failed('INVALID_CREDENTIALS');
      return refuse(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.active) {
      failed('ACCOUNT_SUSPENDED');
      return refuse(res, 403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Contact a Civique administrator.');
    }
    if (!user.emailVerifiedAt && !isOfficialRole(user.role)) {
      failed('EMAIL_NOT_VERIFIED');
      await sendVerificationEmail(prisma, { id: user.id, email });
      return refuse(res, 403, 'EMAIL_NOT_VERIFIED', 'Confirm your email first. We sent a link to your inbox.');
    }
    if (temporaryPasswordOver(user)) {
      failed('TEMPORARY_PASSWORD_EXPIRED');
      return refuse(res, 403, 'TEMPORARY_PASSWORD_EXPIRED', 'This temporary password is too old. Ask your administrator for a new one.');
    }
    if (user.mfaEnabled) {
      if (!mfaCode) {
        failed('MFA_REQUIRED');
        setCsrfCookie(res);
        return refuse(res, 401, 'MFA_REQUIRED', 'Multi-factor verification is required', { challengeToken: generateMfaChallenge(user.id) });
      }
      if (!await passesSecondStep(user, mfaCode, req)) {
        void recordSecurityEvent(prisma, { type: 'MFA_FAILURE', userId: user.id, success: false, req, metadata: { reason: 'INVALID_MFA_CODE' } }).catch(() => undefined);
        return refuse(res, 401, 'MFA_INVALID', 'The multi-factor code is invalid or expired');
      }
    }

    await startSession(res, user);
    void recordSecurityEvent(prisma, { type: user.mfaEnabled ? 'MFA_SUCCESS' : 'LOGIN_SUCCESS', userId: user.id, success: true, req }).catch(() => undefined);
    return res.status(200).json({ success: true, data: signedIn(user) });
  } catch (err) {
    console.error('Login failed:', err);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Something went wrong during login'
      }
    });
  }
});

// POST /api/v1/auth/refresh
router.post('/refresh', refreshLimiter, requireCookieCsrf, async (req: Request, res: Response) => {
  const refreshToken = req.body.refreshToken || (req.headers.cookie || '').match(/(?:^|;\s*)civique_refresh=([^;]+)/)?.[1];

  if (!refreshToken) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'REFRESH_TOKEN_REQUIRED',
        message: 'Refresh token is required'
      }
    });
  }

  try {
    const rotated = await rotateSession(refreshToken);
    const user = rotated ? await prisma.user.findUnique({ where: { id: rotated.userId } }) : null;

    if (!user || !user.active) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'User is suspended or does not exist'
        }
      });
    }

    await startSession(res, user, rotated!.token);
    return res.status(200).json({ success: true, data: { refreshed: true } });
  } catch (err) {
    void recordSecurityEvent(prisma, { type: 'REFRESH_REPLAY', success: false, req, metadata: { reason: 'INVALID_OR_REPLAYED_REFRESH' } }).catch(() => undefined);
    return res.status(403).json({
      success: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Invalid or expired refresh token'
      }
    });
  }
});

// POST /api/v1/auth/logout
router.post('/logout', requireCookieCsrf, async (req: Request, res: Response) => {
  const token = req.body.refreshToken || (req.headers.cookie || '').match(/(?:^|;\s*)civique_refresh=([^;]+)/)?.[1];
  const session = token ? await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) }, select: { userId: true } }) : null;
  if (token) await revokeSession(token);
  await recordSecurityEvent(prisma, { type: 'LOGOUT', userId: session?.userId, success: true, req });
  clearSessionCookies(res);
  res.status(200).json({
    success: true,
    message: 'Logged out successfully'
  });
});

router.post('/logout-all', requireCookieCsrf, async (req: Request, res: Response) => {
  const token = req.body.refreshToken || (req.headers.cookie || '').match(/(?:^|;\s*)civique_refresh=([^;]+)/)?.[1];
  const session = token ? await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) }, select: { userId: true } }) : null;
  if (session) await revokeAllSessions(session.userId);
  await recordSecurityEvent(prisma, { type: 'LOGOUT', userId: session?.userId, success: true, req, metadata: { allSessions: true } });
  clearSessionCookies(res);
  res.status(200).json({ success: true, message: 'All sessions revoked' });
});

router.post('/mfa/enroll', authenticateBeforeTwoStep, async (req: AuthenticatedRequest, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, email: true, role: true, mfaEnabled: true } });
  if (!user || !isOfficialRole(user.role)) return res.status(403).json({ success: false, error: { code: 'OFFICIAL_MFA_REQUIRED', message: 'MFA enrollment is available only to official accounts.' } });
  if (user.mfaEnabled) return res.status(409).json({ success: false, error: { code: 'MFA_ALREADY_ENABLED', message: 'Multi-factor authentication is already enabled.' } });
  const enrollment = createMfaEnrollment(user.email || user.id);
  await prisma.user.update({ where: { id: user.id }, data: { mfaSecretEncrypted: encryptMfaSecret(enrollment.secret) } });
  await recordSecurityEvent(prisma, { type: 'MFA_ENROLLMENT_STARTED', userId: user.id, success: true, req });
  return res.status(201).json({ success: true, data: { secret: enrollment.secret, otpauthUrl: enrollment.otpauthUrl } });
});

router.post('/mfa/confirm', authenticateBeforeTwoStep, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter the six-digit authenticator code.' } });
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, mfaEnabled: true, mfaSecretEncrypted: true } });
  if (!user || !isOfficialRole(user.role)) return res.status(403).json({ success: false, error: { code: 'OFFICIAL_MFA_REQUIRED', message: 'MFA enrollment is available only to official accounts.' } });
  if (user.mfaEnabled) return res.status(409).json({ success: false, error: { code: 'MFA_ALREADY_ENABLED', message: 'Multi-factor authentication is already enabled.' } });
  let valid = false;
  try { valid = Boolean(user.mfaSecretEncrypted && verifyTotpCode(decryptMfaSecret(user.mfaSecretEncrypted), parsed.data.code)); } catch { valid = false; }
  if (!valid) {
    await recordSecurityEvent(prisma, { type: 'MFA_FAILURE', userId: user.id, success: false, req, metadata: { reason: 'ENROLLMENT_CODE_INVALID' } });
    return res.status(401).json({ success: false, error: { code: 'MFA_INVALID', message: 'The authenticator code is invalid or expired.' } });
  }
  const recoveryCodes = createRecoveryCodes();
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaEnrolledAt: new Date() } }),
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.recoveryCode.createMany({ data: recoveryCodes.map((code) => ({ userId: user.id, codeHash: hashRecoveryCode(user.id, code) })) }),
  ]);
  await recordSecurityEvent(prisma, { type: 'MFA_ENROLLMENT_COMPLETED', userId: user.id, success: true, req });
  // The only time these codes exist outside their owner's notes.
  return res.json({ success: true, data: { enabled: true, recoveryCodes } });
});

/** New recovery codes for someone who still has their phone. The old ones stop working. */
router.post('/mfa/recovery-codes', renewLimiter, authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'VALIDATION_ERROR', 'Enter the six-digit authenticator code.');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!user.mfaEnabled || !await passesSecondStep(user, parsed.data.code, req)) {
    await recordSecurityEvent(prisma, { type: 'MFA_FAILURE', userId: user.id, success: false, req, metadata: { reason: 'RECOVERY_CODES_CODE_INVALID' } });
    return refuse(res, 400, 'MFA_INVALID', 'The authenticator code is invalid or expired.');
  }
  const recoveryCodes = createRecoveryCodes();
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.recoveryCode.createMany({ data: recoveryCodes.map((code) => ({ userId: user.id, codeHash: hashRecoveryCode(user.id, code) })) }),
  ]);
  await recordSecurityEvent(prisma, { type: 'RECOVERY_CODES_REPLACED', userId: user.id, success: true, req });
  return res.json({ success: true, data: { recoveryCodes } });
});

router.post('/mfa/verify', authLimiter, requireCookieCsrf, async (req: Request, res: Response) => {
  const parsed = z.object({ challengeToken: z.string().min(20).max(2048), code: secondStepSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter the six-digit code, or one of your recovery codes.' } });
  let userId: string;
  try {
    const challenge = jwt.verify(parsed.data.challengeToken, getAccessTokenSecret()) as { sub?: string; purpose?: string };
    if (challenge.purpose !== 'MFA_CHALLENGE' || !challenge.sub) throw new Error('INVALID_MFA_CHALLENGE');
    userId = challenge.sub;
  } catch {
    return res.status(401).json({ success: false, error: { code: 'MFA_CHALLENGE_INVALID', message: 'The MFA challenge is invalid or expired.' } });
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const valid = Boolean(user?.active && user.mfaEnabled && await passesSecondStep(user, parsed.data.code, req));
  if (!user || !valid) {
    await recordSecurityEvent(prisma, { type: 'MFA_FAILURE', userId: user?.id, success: false, req, metadata: { reason: 'CHALLENGE_CODE_INVALID' } });
    return res.status(401).json({ success: false, error: { code: 'MFA_INVALID', message: 'The multi-factor code is invalid or expired.' } });
  }
  await startSession(res, user);
  await recordSecurityEvent(prisma, { type: 'MFA_SUCCESS', userId: user.id, success: true, req });
  return res.json({ success: true, data: signedIn(user) });
});

router.post('/password-recovery/request', recoveryLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ email: emailSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter a valid email address' } });

  let developmentToken: string | undefined;
  try {
    const user = await prisma.user.findUnique({ where: { email: parsed.data.email }, select: { id: true, email: true, active: true } });
    if (user?.active && user.email) developmentToken = await sendPasswordResetEmail(prisma, { id: user.id, email: user.email });
  } catch (error) {
    console.error('Password recovery request failed:', error);
    return refuse(res, 503, 'EMAIL_NOT_QUEUED', 'The email did not send. Please try again.');
  }

  return res.status(202).json({
    success: true,
    data: {
      message: 'If an active account exists for that address, a password reset link has been queued.',
      ...(process.env.NODE_ENV !== 'production' && developmentToken ? { developmentToken } : {}),
    },
  });
});

/** Lets the page say who the link is for, or that it no longer works, before anyone types a password. */
router.post('/password-recovery/check', linkLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ token: linkToken }).safeParse(req.body);
  const { state, record } = parsed.success ? await inspectAuthActionToken(prisma, parsed.data.token, AuthTokenPurpose.PASSWORD_RESET) : { state: 'UNKNOWN', record: null };
  return res.json({ success: true, data: { state, email: state === 'VALID' ? record!.user.email : null } });
});

router.post('/password-recovery/reset', recoveryLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ token: z.string().min(32).max(256), password: passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'The token or new password is invalid', details: parsed.error.flatten().fieldErrors } });
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const reset = await consumeAuthActionTokenWithDb(prisma, parsed.data.token, AuthTokenPurpose.PASSWORD_RESET, async (tx, userId) => {
    const { emailVerifiedAt } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerifiedAt: true } });
    // Using the emailed link also proves the address.
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null, emailVerifiedAt: emailVerifiedAt ?? new Date() } });
    await revokeAllSessions(userId, tx);
    return userId;
  });
  if (!reset) return res.status(400).json({ success: false, error: { code: 'INVALID_OR_EXPIRED_TOKEN', message: 'This password reset link is invalid or expired' } });
  void recordSecurityEvent(prisma, { type: 'PASSWORD_RESET', userId: reset, success: true, req }).catch(() => undefined);
  clearSessionCookies(res);
  return res.json({ success: true, data: { message: 'Password updated. Sign in again on every device.' } });
});

/** The role and area behind an invitation, so a mistake is caught before the account exists. */
router.post('/invitations/check', linkLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ token: linkToken }).safeParse(req.body);
  const { state, record } = parsed.success ? await inspectAuthActionToken(prisma, parsed.data.token, AuthTokenPurpose.INVITATION) : { state: 'UNKNOWN', record: null };
  const invitation = record && state !== 'USED' ? {
    role: record.user.role,
    email: state === 'VALID' ? record.user.email : null,
    area: state === 'VALID' ? await officialArea(prisma, record.user) : null,
    invitedBy: record.createdBy ? { role: record.createdBy.role, city: record.createdBy.city?.name ?? null } : null,
    endsAt: record.revokedAt && record.revokedAt < record.expiresAt ? record.revokedAt : record.expiresAt,
  } : null;
  return res.json({ success: true, data: { state, invitation } });
});

router.post('/invitations/:token/accept', authLimiter, async (req: Request, res: Response) => {
  const parsed = z.object({ password: passwordSchema, phoneNumber: z.string().trim().min(7).max(30).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: passwordRequirementsMessage, details: parsed.error.flatten().fieldErrors } });
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const accepted = await consumeAuthActionTokenWithDb(prisma, req.params.token, AuthTokenPurpose.INVITATION, async (tx, userId) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { active: true } });
    if (!user || user.active) throw new Error('INVITATION_ACCOUNT_NOT_PENDING');
    return tx.user.update({ where: { id: userId }, data: { passwordHash, phoneNumber: parsed.data.phoneNumber, active: true, emailVerifiedAt: new Date() } });
  }).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'INVITATION_ACCOUNT_NOT_PENDING') return null;
    throw error;
  });
  if (!accepted) return res.status(400).json({ success: false, error: { code: 'INVALID_OR_EXPIRED_TOKEN', message: 'This invitation is invalid, expired, or already accepted' } });
  await recordSecurityEvent(prisma, { type: 'INVITATION_ACCEPTED', userId: accepted.id, success: true, req });
  // Signed in, but only far enough to set up two-step sign-in.
  await startSession(res, accepted);
  return res.json({ success: true, data: { message: 'Account created. Set up two-step sign-in to finish.', ...signedIn(accepted) } });
});

/** The first thing someone does with a temporary password: replace it. Every other sign-in ends. */
router.post('/password/first', renewLimiter, authenticateBeforeNewPassword, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z.object({ password: passwordSchema }).safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'VALIDATION_ERROR', passwordRequirementsMessage);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!user.mustChangePassword) return refuse(res, 409, 'INVALID_STATE', 'This account already has its own password.');
  if (temporaryPasswordOver(user)) return refuse(res, 403, 'TEMPORARY_PASSWORD_EXPIRED', 'This temporary password is too old. Ask your administrator for a new one.');
  if (user.passwordHash && await bcrypt.compare(parsed.data.password, user.passwordHash)) return refuse(res, 400, 'SAME_PASSWORD', 'Choose a password that is different from the temporary one.');
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const changed = await prisma.$transaction(async (tx) => {
    await revokeAllSessions(user.id, tx);
    await recordSecurityEvent(tx, { type: 'PASSWORD_RESET', userId: user.id, success: true, req, metadata: { reason: 'TEMPORARY_PASSWORD_REPLACED' } });
    return tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null } });
  });
  await startSession(res, changed);
  return res.json({ success: true, data: signedIn(changed) });
});

router.get('/me', authenticateBeforeNewPassword, async (req: AuthenticatedRequest, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, email: true, phoneNumber: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true, active: true, mfaEnabled: true, displayName: true, emailVerifiedAt: true, mustChangePassword: true } });
  if (!user) return res.status(404).json({ success: false, error: { code: 'USER_NOT_FOUND', message: 'User not found' } });
  res.json({ success: true, data: { user: { ...user, twoStepSetupRequired: needsTwoStepSetup(user), permissions: await rightsOf(user.role) } } });
});

router.get('/sessions', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const sessions = await prisma.userSession.findMany({ where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, device: true, createdAt: true, lastUsedAt: true, expiresAt: true, tokenHash: true }, orderBy: { createdAt: 'desc' } });
  const token = readCookie(req.headers.cookie, 'civique_refresh');
  const here = token && hashToken(token);
  // A session is replaced each time it is used, so its start is when that device was last here.
  res.json({ success: true, data: { sessions: sessions.map(({ tokenHash, ...session }) => ({ ...session, current: tokenHash === here })) } });
});

router.delete('/sessions/:id', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const sessionId = z.string().uuid().safeParse(req.params.id);
  if (!sessionId.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Session id is invalid.' } });
  const revoked = await prisma.userSession.updateMany({ where: { id: sessionId.data, userId: req.user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (revoked.count !== 1) return res.status(404).json({ success: false, error: { code: 'SESSION_NOT_FOUND', message: 'The session was not found or is already revoked.' } });
  await recordSecurityEvent(prisma, { type: 'LOGOUT', userId: req.user!.id, success: true, req, metadata: { sessionId: sessionId.data, device: 'session-management' } });
  return res.json({ success: true, data: { revoked: true } });
});

export default router;
