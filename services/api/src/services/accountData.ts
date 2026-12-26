import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { supabase } from '../utils/supabase';
import { citizenReports } from './citizenReport';

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const when = (date: Date | null) => date ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(date) : '';
const list = (rows: Array<[string, unknown]>) => `<dl>${rows.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`;

async function embedded(path: string): Promise<string> {
  const { data } = await supabase.storage.from('report-images').download(path);
  if (!data) return '<p>The photo could not be read.</p>';
  return `<img alt="Your photo" src="data:${escapeHtml(data.type || 'image/webp')};base64,${Buffer.from(await data.arrayBuffer()).toString('base64')}">`;
}

/** Everything we hold about a citizen as one page that opens anywhere, photos included. Written in pieces, so many photos do not fill the memory. */
export async function writeAccountCopy(userId: string, write: (part: string) => void) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { notificationPreferences: true, resolutionDecisions: true, sessions: { where: { revokedAt: null } } } });
  const reports = await prisma.report.findMany({ where: { submitterRef: userId }, orderBy: { createdAt: 'desc' } });
  const appeals = await prisma.$queryRaw<Array<{ reason: string; created_at: Date; photo_path: string | null }>>`SELECT reason,created_at,photo_path FROM resolution_appeals WHERE citizen_id=${userId}::uuid ORDER BY created_at`;
  const progress = new Map((await citizenReports(userId)).map((report) => [report.id, report]));
  write(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Your Civique data</title><style>body{font:16px/1.5 sans-serif;max-width:720px;margin:32px auto;padding:0 16px}dt{font-weight:700;margin-top:8px}dd{margin:0}img{max-width:100%;margin-top:12px}section{border-top:1px solid #ccc;padding:16px 0}</style><h1>Your Civique data</h1><p>Made on ${escapeHtml(when(new Date()))}. It contains private details, so keep it safe.</p>`);
  write(`<section><h2>Your details</h2>${list([['Name', user.displayName], ['Email', user.email], ['Phone', user.phoneNumber], ['Account made', when(user.createdAt)], ['Email confirmed', when(user.emailVerifiedAt)], ['Google sign-in', user.googleSubject ? 'Linked' : 'Not linked'], ['Emails when a report moves', user.notificationPreferences?.emailProgress === false ? 'Off' : 'On'], ['Emails when we need your answer', user.notificationPreferences?.emailAction === false ? 'Off' : 'On'], ['Signed-in devices', user.sessions.map((session) => session.device ?? 'Unknown device').join(', ')]])}</section>`);
  for (const report of reports) {
    const answers = Array.isArray(report.followUpAnswers) ? (report.followUpAnswers as Array<{ question?: string; answer?: string }>) : [];
    write(`<section><h2>Report ${escapeHtml(progress.get(report.id)?.trackingId)}</h2>${list([['Sent', when(report.createdAt)], ['Type', progress.get(report.id)?.category], ['Description', report.description], ['Ward', progress.get(report.id)?.ward], ['Exact place', `${report.latitude}, ${report.longitude}`], ['Landmark', report.landmark], ['Urgency', report.severity], ['Name given', report.citizenName], ['Phone given', report.citizenPhone], ...answers.map((item): [string, unknown] => [item.question ?? 'Question', item.answer]), ['Agreed to photo and location use', when(report.consentedAt)]])}${await embedded(report.photoUrl)}</section>`);
  }
  const decisions = [...user.resolutionDecisions.map((item) => [when(item.createdAt), `${item.action === 'CONFIRM' ? 'You confirmed a repair' : 'You said a repair was not good enough'}${item.notes ? `: ${item.notes}` : ''}`]), ...appeals.map((item) => [when(item.created_at), `You reopened a closed problem: ${item.reason}`])] as Array<[string, string]>;
  if (decisions.length) {
    write(`<section><h2>Your answers</h2>${list(decisions)}`);
    for (const path of [...user.resolutionDecisions.map((item) => item.photoPath), ...appeals.map((item) => item.photo_path)]) if (path) write(await embedded(path));
    write('</section>');
  }
  const [alias] = await prisma.$queryRaw<Array<{ alias: string }>>`SELECT alias FROM socio_aliases WHERE user_id=${userId}::uuid`;
  const posts = await prisma.$queryRaw<Array<{ text: string; at: Date }>>`SELECT redacted_text "text",created_at at FROM socio_posts WHERE author_id=${userId}::uuid ORDER BY created_at`, comments = await prisma.$queryRaw<Array<{ text: string; at: Date }>>`SELECT body "text",created_at at FROM socio_comments WHERE author_id=${userId}::uuid AND status<>'DELETED' ORDER BY created_at`;
  if (alias || posts.length || comments.length) write(`<section><h2>In the community</h2>${list([['Name that others see', alias?.alias], ...posts.map((item): [string, unknown] => [`Post, ${when(item.at)}`, item.text]), ...comments.map((item): [string, unknown] => [`Comment, ${when(item.at)}`, item.text])])}</section>`);
  write('</html>');
}

/**
 * Removes the person and keeps the problems. The account row stays without a name or any way to sign in, because
 * past decisions and the audit chain refer to its id.
 */
export async function deleteCitizenAccount(userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const [user] = await tx.$queryRaw<Array<{ email: string | null; role: string; deleted_at: Date | null }>>`SELECT email,role::text,deleted_at FROM users WHERE id=${userId}::uuid FOR UPDATE`;
    if (!user || user.role !== 'CITIZEN' || user.deleted_at) return false;
    const now = new Date();
    await tx.report.updateMany({ where: { submitterRef: userId }, data: { submitterRef: null, citizenName: null, citizenPhone: null } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.notificationPreference.deleteMany({ where: { userId } });
    await tx.authActionToken.deleteMany({ where: { userId } });
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.userSession.deleteMany({ where: { userId } });
    await tx.securityEvent.updateMany({ where: { userId }, data: { ipAddress: null, userAgent: null, metadata: Prisma.DbNull } });
    await tx.$executeRaw`DELETE FROM realtime_events WHERE audience_user_id=${userId}::uuid`;
    if (user.email) await tx.$executeRaw`DELETE FROM jobs WHERE type='ACCOUNT_EMAIL' AND status<>'RUNNING' AND lower(payload->>'to')=${user.email.toLowerCase()} AND payload->>'template'<>'VERIFY_EMAIL'`;
    // What was public goes: the name, the words, and the marks. Decisions of moderators stay without them.
    await tx.$executeRaw`UPDATE socio_posts SET alias='Deleted account',redacted_text='',revoked_at=COALESCE(revoked_at,${now}),visibility='WITHDRAWN' WHERE author_id=${userId}::uuid`;
    await tx.$executeRaw`UPDATE socio_comments SET alias='Deleted account',body='',status='DELETED' WHERE author_id=${userId}::uuid`;
    await tx.$executeRaw`UPDATE socio_moderation_cases SET before=before-'text' WHERE before ? 'text' AND (post_id IN (SELECT id FROM socio_posts WHERE author_id=${userId}::uuid) OR comment_id IN (SELECT id FROM socio_comments WHERE author_id=${userId}::uuid))`;
    await tx.$executeRaw`DELETE FROM socio_comment_revisions WHERE edited_by=${userId}::uuid`;
    for (const table of ['socio_reactions', 'socio_corroborations', 'socio_saves', 'socio_follows']) await tx.$executeRaw`DELETE FROM ${Prisma.raw(table)} WHERE user_id=${userId}::uuid`;
    await tx.$executeRaw`DELETE FROM socio_user_controls WHERE user_id=${userId}::uuid OR target_user_id=${userId}::uuid`;
    await tx.$executeRaw`DELETE FROM socio_aliases WHERE user_id=${userId}::uuid`;
    await tx.user.update({ where: { id: userId }, data: { email: null, phoneNumber: null, passwordHash: null, googleSubject: null, displayName: null, emailVerifiedAt: null, active: false, sessionsRevokedAt: now, deletedAt: now } });
    return true;
  }, { maxWait: 15_000, timeout: 30_000 });
}
