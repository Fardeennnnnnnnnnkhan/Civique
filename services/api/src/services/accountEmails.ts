import { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { enqueueJob } from '../jobs/queue';
import { AuthTokenPurpose, issueAuthActionToken } from './authTokens';

type Db = PrismaClient | Prisma.TransactionClient;
export type AccountEmailTemplate = 'VERIFY_EMAIL' | 'ACCOUNT_EXISTS' | 'PASSWORD_RESET' | 'INVITATION';

const HOUR = 60 * 60 * 1000;
export const LINK_LIFETIME_MS = { VERIFY_EMAIL: 24 * HOUR, PASSWORD_RESET: HOUR / 2, INVITATION: 72 * HOUR } as const;
/** A second request this soon keeps the link already on its way instead of cancelling it. */
const RESEND_GAP_MS = 20 * 1000;

/** The worker sends it and then removes the link's secret from the job. Ten tries cover about nine minutes of mail trouble. */
function queueEmail(db: Db, key: string, payload: { template: AccountEmailTemplate; to: string; token?: string; expiresAt?: string; role?: UserRole; area?: string }) {
  return enqueueJob(db, { type: 'ACCOUNT_EMAIL', payload, idempotencyKey: key, maxAttempts: 10 });
}

export async function sendVerificationEmail(db: PrismaClient, user: { id: string; email: string }) {
  const recent = await db.authActionToken.findFirst({ where: { userId: user.id, purpose: 'EMAIL_VERIFICATION', revokedAt: null, usedAt: null, createdAt: { gt: new Date(Date.now() - RESEND_GAP_MS) } }, select: { id: true } });
  if (recent) return;
  await db.$transaction(async (tx) => {
    const { record, token } = await issueAuthActionToken(tx, { userId: user.id, purpose: AuthTokenPurpose.EMAIL_VERIFICATION, expiresInMs: LINK_LIFETIME_MS.VERIFY_EMAIL });
    await queueEmail(tx, `verify-email:${record.id}`, { template: 'VERIFY_EMAIL', to: user.email, token });
  });
}

/** Tells the owner of an address that someone tried to sign up with it again. At most once an hour. */
export function sendAccountExistsEmail(db: Db, user: { id: string; email: string }) {
  return queueEmail(db, `account-exists:${user.id}:${Math.floor(Date.now() / HOUR)}`, { template: 'ACCOUNT_EXISTS', to: user.email });
}

export async function sendPasswordResetEmail(db: PrismaClient, user: { id: string; email: string }): Promise<string> {
  return db.$transaction(async (tx) => {
    const { record, token } = await issueAuthActionToken(tx, { userId: user.id, purpose: AuthTokenPurpose.PASSWORD_RESET, expiresInMs: LINK_LIFETIME_MS.PASSWORD_RESET });
    await queueEmail(tx, `password-reset:${record.id}`, { template: 'PASSWORD_RESET', to: user.email, token });
    return token;
  });
}

export async function sendInvitationEmail(tx: Prisma.TransactionClient, user: { id: string; email: string; role: UserRole }, area: string, createdById: string) {
  const { record, token } = await issueAuthActionToken(tx, { userId: user.id, purpose: AuthTokenPurpose.INVITATION, expiresInMs: LINK_LIFETIME_MS.INVITATION, createdById });
  await queueEmail(tx, `invitation:${record.id}`, { template: 'INVITATION', to: user.email, token, role: user.role, area, expiresAt: record.expiresAt.toISOString() });
  return { token, expiresAt: record.expiresAt };
}

/** Plain name of the place or team an official looks after. */
export async function officialArea(db: Db, user: { cityId?: string | null; zoneId?: string | null; wardId?: string | null; departmentId?: string | null }): Promise<string> {
  const [city, zone, ward, department] = await Promise.all([
    user.cityId ? db.city.findUnique({ where: { id: user.cityId }, select: { name: true } }) : null,
    user.zoneId ? db.zone.findUnique({ where: { id: user.zoneId }, select: { name: true } }) : null,
    user.wardId ? db.ward.findUnique({ where: { id: user.wardId }, select: { name: true } }) : null,
    user.departmentId ? db.department.findUnique({ where: { id: user.departmentId }, select: { name: true } }) : null,
  ]);
  return [department?.name, ward?.name ?? zone?.name, city?.name].filter(Boolean).join(', ');
}

/** Without a mail service, production sends nothing. The settings and the choices page say so instead of pretending. */
export const mailIsReady = (env: NodeJS.ProcessEnv = process.env) => (env.ACCOUNT_EMAIL_TRANSPORT === 'resend' ? Boolean(env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) : env.NODE_ENV !== 'production');
