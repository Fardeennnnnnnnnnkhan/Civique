import crypto from 'crypto';
import { prisma } from '../db';

/** What went wrong, grouped, for the System page. No outside service gets it, and nothing about a person is kept. */
export type ErrorSource = 'api' | 'web' | 'worker';
/** Addresses, ids, numbers and long codes are taken out. That also groups the same error of two people. */
export const plainError = (value: unknown, length = 200) => String(value ?? '').split('\n')[0]
  .replace(/https?:\/\/[^\s"')]+/g, '<address>').replace(/[^\s"'<>@]+@[^\s"'<>@]+/g, '<email>').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '<id>').replace(/[A-Za-z0-9_-]{32,}/g, '<code>').replace(/\+?\d[\d ./-]{5,}\d/g, '<number>').replace(/\s+/g, ' ').trim().slice(0, length);
const MOST = 500;

export async function noteError(source: ErrorSource, place: string, error: unknown) {
  const where = plainError(place, 120).replace(/<id>/g, ':id') || 'unknown', message = plainError(error instanceof Error ? `${error.name}: ${error.message}` : error) || 'Unknown error';
  const fingerprint = crypto.createHash('sha256').update(`${source}|${where}|${message}`).digest('hex').slice(0, 32);
  try {
    const { count } = await prisma.appError.updateMany({ where: { fingerprint }, data: { count: { increment: 1 }, lastAt: new Date(), seenAt: null } });
    // A flood of different messages must not fill the database.
    if (count || await prisma.appError.count() >= MOST) return;
    await prisma.appError.createMany({ skipDuplicates: true, data: { fingerprint, source, place: where, message } });
  } catch { /* Noting an error never causes another one. */ }
}
const DAYS = 14;
export const recentErrors = () => prisma.appError.findMany({ where: { seenAt: null, lastAt: { gte: new Date(Date.now() - DAYS * 86_400_000) } }, orderBy: { lastAt: 'desc' }, take: 20, select: { fingerprint: true, source: true, place: true, message: true, count: true, firstAt: true, lastAt: true } });
export const markErrorsSeen = async (fingerprints: string[]) => (await prisma.appError.updateMany({ where: { fingerprint: { in: fingerprints }, seenAt: null }, data: { seenAt: new Date() } })).count;
export const forgetOldErrors = () => prisma.appError.deleteMany({ where: { lastAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } });
