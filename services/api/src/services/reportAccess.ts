import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { RECOVERY_ALPHABET, keyedDigest } from './mfa';

/**
 * The code comes from the submission key that only the reporter's phone holds. A retry after a lost reply can
 * therefore show the same code again, while the database keeps nothing that reveals it.
 */
export function secretCodeFor(submissionKey: string): string {
  const letters = [...keyedDigest(`report-code:${submissionKey}`).subarray(0, 8)].map((byte) => RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

export function hashSecretCode(trackingNumber: string, code: string): string {
  return keyedDigest(`report-access:${trackingNumber}:${code.replace(/[\s-]/g, '').toUpperCase()}`).toString('hex');
}

/** What the database stores for a guest's submission key. The key itself would be enough to recover the code. */
export const storedGuestKey = (submissionKey: string) => `guest:${crypto.createHash('sha256').update(submissionKey).digest('hex')}`;

export async function nextTrackingNumber(tx: Prisma.TransactionClient, cityName: string): Promise<string> {
  const [row] = await tx.$queryRaw<Array<{ value: string }>>`SELECT nextval('report_tracking_seq')::text AS value`;
  return `CIV-${cityName.slice(0, 3).toUpperCase()}-${row.value}`;
}

/** Takes the same time whether or not the report exists. */
export function matchesSecretCode(trackingNumber: string, code: string, storedHash: string | null): boolean {
  const given = Buffer.from(hashSecretCode(trackingNumber, code), 'hex');
  const stored = storedHash ? Buffer.from(storedHash, 'hex') : Buffer.alloc(given.length);
  return stored.length === given.length && crypto.timingSafeEqual(given, stored) && Boolean(storedHash);
}
