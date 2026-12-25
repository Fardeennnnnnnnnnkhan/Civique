import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import { deviceLabel } from '../services/deviceLabel';

const REFRESH_DAYS = 7;
export function hashToken(token: string): string { return crypto.createHash('sha256').update(token).digest('hex'); }
export async function createSession(userId: string, device: string | null = null): Promise<string> {
  const token = crypto.randomBytes(48).toString('base64url');
  await prisma.userSession.create({ data: { userId, device, tokenHash: hashToken(token), familyId: crypto.randomUUID(), expiresAt: new Date(Date.now() + REFRESH_DAYS * 86400000) } });
  return token;
}
export async function rotateSession(token: string): Promise<{ userId: string; token: string } | null> {
  const session = await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session || session.expiresAt <= new Date()) return null;
  if (session.revokedAt) {
    // Reuse detection: invalidate the entire token family after replay.
    await prisma.userSession.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    return null;
  }
  const next = crypto.randomBytes(48).toString('base64url');
  try {
    const created = await prisma.$transaction(async (tx) => {
      const claimed = await tx.userSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date(), lastUsedAt: new Date() } });
      if (claimed.count !== 1) throw new Error('SESSION_ALREADY_ROTATED');
      const replacement = await tx.userSession.create({ data: { userId: session.userId, device: session.device, tokenHash: hashToken(next), familyId: session.familyId, expiresAt: new Date(Date.now() + REFRESH_DAYS * 86400000) } });
      await tx.userSession.update({ where: { id: session.id }, data: { replacedById: replacement.id } });
      return replacement;
    });
    return { userId: created.userId, token: next };
  } catch (error) {
    if (error instanceof Error && error.message === 'SESSION_ALREADY_ROTATED') {
      await prisma.userSession.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      return null;
    }
    throw error;
  }
}
export async function revokeSession(token: string): Promise<void> { await prisma.userSession.updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } }); }
export async function revokeAllSessions(userId: string, db: Pick<typeof prisma, 'userSession' | 'user'> = prisma): Promise<void> {
  const now = new Date();
  await db.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  await db.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });
}
type CookieResponse = { append(name: string, value: string | string[]): unknown; req?: { headers: { 'user-agent'?: string } } };

/** Set AUTH_COOKIE_DOMAIN when the web app and API use different subdomains, so the web app can read the CSRF cookie. */
function cookie(name: string, value: string, options: { path: string; maxAge: number; readable?: boolean }): string {
  const domain = process.env.AUTH_COOKIE_DOMAIN ? `; Domain=${process.env.AUTH_COOKIE_DOMAIN}` : '';
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${name}=${value}${options.readable ? '' : '; HttpOnly'}; Path=${options.path}; Max-Age=${options.maxAge}; SameSite=Lax${domain}${secure}`;
}
const ACCESS_SECONDS = 15 * 60;
const REFRESH_SECONDS = REFRESH_DAYS * 86400;
const newCsrf = () => crypto.randomBytes(24).toString('base64url');

export function setCsrfCookie(res: CookieResponse) {
  res.append('Set-Cookie', cookie('civique_csrf', newCsrf(), { path: '/', maxAge: ACCESS_SECONDS, readable: true }));
}
/** The CSRF cookie lives as long as the refresh cookie: refreshing needs both. */
export function setSessionCookies(res: CookieResponse, accessToken: string, refreshToken: string) {
  res.append('Set-Cookie', [
    cookie('civique_access', accessToken, { path: '/', maxAge: ACCESS_SECONDS }),
    cookie('civique_refresh', refreshToken, { path: '/api/v1/auth', maxAge: REFRESH_SECONDS }),
    cookie('civique_csrf', newCsrf(), { path: '/', maxAge: REFRESH_SECONDS, readable: true }),
  ]);
}
export const setCityCookie = (res: CookieResponse, cityId: string) => { res.append('Set-Cookie', cookie('civique_city', cityId, { path: '/', maxAge: 365 * 86400 })); };
export function clearSessionCookies(res: CookieResponse) {
  res.append('Set-Cookie', [
    cookie('civique_access', '', { path: '/', maxAge: 0 }),
    cookie('civique_refresh', '', { path: '/api/v1/auth', maxAge: 0 }),
    cookie('civique_csrf', '', { path: '/', maxAge: 0, readable: true }),
  ]);
}
const GOOGLE_PATH = '/api/v1/auth/google';
export const setGoogleCookie = (res: CookieResponse, value: string) => res.append('Set-Cookie', cookie('civique_google', value, { path: GOOGLE_PATH, maxAge: 600 }));
export const clearGoogleCookie = (res: CookieResponse) => res.append('Set-Cookie', cookie('civique_google', '', { path: GOOGLE_PATH, maxAge: 0 }));

/** Signs someone in. Tokens go into HttpOnly cookies and never into a response body. */
export async function startSession(res: CookieResponse, user: { id: string; email: string | null; role: UserRole }, refreshToken?: string) {
  if (!process.env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET is not configured');
  const accessToken = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: ACCESS_SECONDS });
  setSessionCookies(res, accessToken, refreshToken ?? await createSession(user.id, deviceLabel(res.req?.headers['user-agent'])));
}
