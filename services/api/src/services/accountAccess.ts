import jwt from 'jsonwebtoken';
import { User, UserRole } from '@prisma/client';
import { prisma } from '../db';

export const isOfficialRole = (role: UserRole): boolean => role !== UserRole.CITIZEN;

const DEMO_EMAIL = /^demo\.[a-z]+@civique\.local$/;

/**
 * Officials may not open anything until two-step sign-in is on.
 * The seeded demo accounts can skip it on a developer's machine only: it takes an explicit flag, and
 * validateEnvironment refuses to start with that flag outside development.
 */
export function needsTwoStepSetup(user: Pick<User, 'role' | 'mfaEnabled' | 'email'>, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isOfficialRole(user.role) || user.mfaEnabled) return false;
  const demoSkip = env.NODE_ENV === 'development' && env.DEMO_ACCOUNTS_SKIP_TWO_STEP === 'true';
  return !(demoSkip && DEMO_EMAIL.test(user.email || ''));
}

/** A sign-out on every device also ends access tokens that were already handed out. */
export function issuedBeforeSignOut(issuedAt: number | undefined, sessionsRevokedAt: Date | null): boolean {
  if (!sessionsRevokedAt) return false;
  return !issuedAt || issuedAt < Math.floor(sessionsRevokedAt.getTime() / 1000);
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  return (header || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
}

/** The one place an access token becomes a user. Throws jsonwebtoken's errors; null means the account may not act. */
export async function userForAccessToken(token: string): Promise<User | null> {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not configured');
  const claims = jwt.verify(token, secret) as { id?: unknown; iat?: number };
  if (typeof claims.id !== 'string') throw new jwt.JsonWebTokenError('not an access token');
  const user = await prisma.user.findUnique({ where: { id: claims.id } });
  if (!user?.active) return null;
  if (issuedBeforeSignOut(claims.iat, user.sessionsRevokedAt)) throw new jwt.TokenExpiredError('signed out', user.sessionsRevokedAt!);
  return user;
}
