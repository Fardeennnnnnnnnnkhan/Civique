import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { Pool } from 'pg';
import { Job } from './queue';

type Template = 'VERIFY_EMAIL' | 'ACCOUNT_EXISTS' | 'PASSWORD_RESET' | 'INVITATION' | 'REPORT_UPDATE';
export type AccountEmailPayload = { template: Template; to: string; trackingNumber?: string; reportId?: string; line?: string; token?: string; expiresAt?: string; role?: string; area?: string };
export type Message = { to: string; subject: string; text: string; html: string };

const TEMPLATES: Template[] = ['VERIFY_EMAIL', 'ACCOUNT_EXISTS', 'PASSWORD_RESET', 'INVITATION', 'REPORT_UPDATE'];
const WITHOUT_TOKEN: Template[] = ['ACCOUNT_EXISTS', 'REPORT_UPDATE'];

export function parseAccountEmail(payload: unknown): AccountEmailPayload {
  const value = (payload || {}) as Partial<AccountEmailPayload>;
  if (!value.template || !TEMPLATES.includes(value.template) || typeof value.to !== 'string' || !value.to.includes('@')) throw new Error('INVALID_ACCOUNT_EMAIL_PAYLOAD');
  if (!WITHOUT_TOKEN.includes(value.template) && !value.token) throw new Error('ACCOUNT_EMAIL_TOKEN_MISSING');
  return value as AccountEmailPayload;
}

function webBase(env: NodeJS.ProcessEnv): string {
  const base = env.WEB_APP_URL || env.CORS_ORIGINS?.split(',')[0]?.trim();
  if (!base) throw new Error('WEB_APP_URL_NOT_CONFIGURED');
  return base.replace(/\/$/, '');
}

const roleName = (role = '') => role.replaceAll('_', ' ').toLowerCase();
const when = (iso?: string) => iso ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : 'in 3 days';
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

export function composeAccountEmail(payload: AccountEmailPayload, env: NodeJS.ProcessEnv = process.env): Message {
  const link = (page: string) => `${webBase(env)}/${page}${payload.token ? `?token=${encodeURIComponent(payload.token)}` : ''}`;
  const content: Record<Template, () => { subject: string; lines: string[]; action: string; url: string; after: string }> = {
    VERIFY_EMAIL: () => ({ subject: 'Confirm your email for Civique', lines: ['Open this link to finish your Civique account. It works for 24 hours.'], action: 'Confirm my email', url: link('verify-email'), after: 'If you did not just create this account, ignore this email and do not open the link.' }),
    ACCOUNT_EXISTS: () => ({ subject: 'You already have a Civique account', lines: ['Someone tried to create a Civique account with this email. You already have one, so nothing changed.'], action: 'Sign in', url: link('signin'), after: `Forgot your password? Set a new one at ${webBase(env)}/forgot-password` }),
    PASSWORD_RESET: () => ({ subject: 'Set a new Civique password', lines: ['Open this link to set a new password. It works once, for 30 minutes.'], action: 'Set a new password', url: link('reset-password'), after: 'If you did not ask for this, ignore this email. Your password has not changed.' }),
    INVITATION: () => ({ subject: 'You are invited to Civique', lines: [`You have been invited to join Civique as a ${roleName(payload.role)}${payload.area ? ` for ${payload.area}` : ''}.`, `The invitation ends on ${when(payload.expiresAt)}. You will choose a password and set up two-step sign-in, so keep your phone near you.`], action: 'Accept the invitation', url: link('accept-invitation'), after: 'If you were not expecting this, ignore this email.' }),
    REPORT_UPDATE: () => ({ subject: `Your report ${payload.trackingNumber}`, lines: [payload.line || 'Your report has moved.', `Tracking number: ${payload.trackingNumber}.`], ...(payload.reportId
      ? { action: 'Open my report', url: `${webBase(env)}/report/${payload.reportId}`, after: `You can choose which emails you get in your profile: ${webBase(env)}/profile#updates` }
      : { action: 'Follow my report', url: `${webBase(env)}/track`, after: 'You get this because this address was given with the report. You can stop these emails on that page. Never share your secret code. Civique will not ask for it by email.' }) }),
  };
  const { subject, lines, action, url, after } = content[payload.template]();
  const paragraph = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
  return {
    to: payload.to,
    subject,
    text: [...lines, `${action}: ${url}`, after, 'Civique'].join('\n\n'),
    html: `<div style="font:16px/1.5 sans-serif;color:#192b21;max-width:480px">${lines.map(paragraph).join('')}<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#143527;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700">${escapeHtml(action)}</a></p>${paragraph(after)}<p style="margin:0;color:#5b6b61">Civique</p></div>`,
  };
}

/** Where local mail is written when no mail service is set up. */
export const localMailFolder = (env: NodeJS.ProcessEnv = process.env) => env.LOCAL_MAIL_DIR || path.join(os.tmpdir(), 'civique-mail');

/**
 * `resend` sends real email. `local` writes each message to a folder for development and tests.
 * Production never falls back to `local`: the job fails and is retried, so missing setup stays visible.
 */
export function accountMailTransport(env: NodeJS.ProcessEnv = process.env): 'resend' | 'local' {
  if (env.ACCOUNT_EMAIL_TRANSPORT === 'resend') {
    if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) throw new Error('RESEND_NOT_CONFIGURED');
    return 'resend';
  }
  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') return 'local';
  throw new Error('ACCOUNT_EMAIL_NOT_CONFIGURED');
}

async function deliver(message: Message, idempotencyKey: string): Promise<void> {
  if (accountMailTransport() === 'local') {
    const folder = localMailFolder();
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(folder, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.json`), JSON.stringify({ ...message, at: new Date().toISOString() }), { mode: 0o600 });
    return;
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`RESEND_${response.status}`);
}

export async function processAccountEmail(pool: Pool, job: Job): Promise<void> {
  await deliver(composeAccountEmail(parseAccountEmail(job.payload)), job.id);
  // The message has left; do not keep its secret, or a guest's address.
  await pool.query(`UPDATE jobs SET payload=payload - 'token' - CASE WHEN payload->>'template'='REPORT_UPDATE' THEN 'to' ELSE 'token' END WHERE id=$1::uuid`, [job.id]);
}
