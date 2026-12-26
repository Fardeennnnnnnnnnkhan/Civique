import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { Pool } from 'pg';
import { Job } from './queue';

type Template = 'VERIFY_EMAIL' | 'ACCOUNT_EXISTS' | 'PASSWORD_RESET' | 'INVITATION' | 'REPORT_UPDATE' | 'STAFF_NOTICE' | 'STAFF_DIGEST';
export type AccountEmailPayload = { template: Template; to: string; trackingNumber?: string; reportId?: string; line?: string; token?: string; expiresAt?: string; role?: string; area?: string; locale?: string; title?: string; incidentId?: string; open?: number; late?: number; today?: number };
export type Message = { to: string; subject: string; text: string; html: string };

const TEMPLATES: Template[] = ['VERIFY_EMAIL', 'ACCOUNT_EXISTS', 'PASSWORD_RESET', 'INVITATION', 'REPORT_UPDATE', 'STAFF_NOTICE', 'STAFF_DIGEST'];
const WITHOUT_TOKEN: Template[] = ['ACCOUNT_EXISTS', 'REPORT_UPDATE', 'STAFF_NOTICE', 'STAFF_DIGEST'];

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

const ROLES: Record<string, [string, string]> = { FIELD_WORKER: ['field worker', 'फ़ील्ड वर्कर'], WARD_OFFICER: ['ward officer', 'वार्ड अधिकारी'], DEPARTMENT_HEAD: ['department head', 'विभाग प्रमुख'], ZONAL_OFFICER: ['zonal officer', 'ज़ोनल अधिकारी'], COMMISSIONER: ['commissioner', 'आयुक्त'], CITY_ADMIN: ['city admin', 'नगर प्रशासक'], SUPER_ADMIN: ['super admin', 'सुपर प्रशासक'] };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

type Content = { subject: string; lines: string[]; action: string; url: string; after: string };
export function composeAccountEmail(payload: AccountEmailPayload, env: NodeJS.ProcessEnv = process.env): Message {
  const hindi = payload.locale === 'hi';
  /** English and Hindi side by side, so no text is changed in one language only. */
  const say = (english: string, hindiText: string) => (hindi ? hindiText : english);
  const when = (iso?: string) => iso ? new Intl.DateTimeFormat(hindi ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : say('in 3 days', '3 दिन में');
  const role = say(...(ROLES[payload.role ?? ''] ?? ['member', 'सदस्य']));
  const link = (page: string) => `${webBase(env)}/${page}${payload.token ? `?token=${encodeURIComponent(payload.token)}` : ''}`;
  const worker = payload.role === 'FIELD_WORKER';
  const choices = say(`You can choose which emails you get: ${webBase(env)}/notifications/choices`, `आप चुन सकते हैं कि कौन-से ईमेल मिलें: ${webBase(env)}/notifications/choices`);
  const content: Record<Template, () => Content> = {
    VERIFY_EMAIL: () => ({ subject: say('Confirm your email for Civique', 'Civique के लिए अपना ईमेल पक्का करें'), lines: [say('Open this link to finish your Civique account. It works for 24 hours.', 'अपना Civique खाता पूरा करने के लिए यह लिंक खोलें। यह 24 घंटे काम करेगा।')], action: say('Confirm my email', 'मेरा ईमेल पक्का करें'), url: link('verify-email'), after: say('If you did not just create this account, ignore this email and do not open the link.', 'अगर आपने अभी यह खाता नहीं बनाया, तो इस ईमेल को छोड़ दें और लिंक न खोलें।') }),
    ACCOUNT_EXISTS: () => ({ subject: say('You already have a Civique account', 'आपका Civique खाता पहले से है'), lines: [say('Someone tried to create a Civique account with this email. You already have one, so nothing changed.', 'किसी ने इस ईमेल से Civique खाता बनाने की कोशिश की। आपका खाता पहले से है, इसलिए कुछ नहीं बदला।')], action: say('Sign in', 'साइन इन करें'), url: link('signin'), after: say(`Forgot your password? Set a new one at ${webBase(env)}/forgot-password`, `पासवर्ड भूल गए? यहाँ नया बनाएँ: ${webBase(env)}/forgot-password`) }),
    PASSWORD_RESET: () => ({ subject: say('Set a new Civique password', 'नया Civique पासवर्ड बनाएँ'), lines: [say('Open this link to set a new password. It works once, for 30 minutes.', 'नया पासवर्ड बनाने के लिए यह लिंक खोलें। यह एक बार, 30 मिनट तक काम करेगा।')], action: say('Set a new password', 'नया पासवर्ड बनाएँ'), url: link('reset-password'), after: say('If you did not ask for this, ignore this email. Your password has not changed.', 'अगर आपने यह नहीं माँगा, तो इस ईमेल को छोड़ दें। आपका पासवर्ड नहीं बदला है।') }),
    INVITATION: () => ({ subject: say('You are invited to Civique', 'आपको Civique में बुलाया गया है'), lines: [say(`You have been invited to join Civique as a ${role}${payload.area ? ` for ${payload.area}` : ''}.`, `आपको Civique में ${role} के रूप में बुलाया गया है${payload.area ? ` (${payload.area})` : ''}।`), say(`The invitation ends on ${when(payload.expiresAt)}. You will choose a password and set up two-step sign-in, so keep your phone near you.`, `यह निमंत्रण ${when(payload.expiresAt)} तक है। आप पासवर्ड चुनेंगे और दो-चरणीय साइन इन लगाएँगे, इसलिए फ़ोन पास रखें।`)], action: say('Accept the invitation', 'निमंत्रण स्वीकार करें'), url: link('accept-invitation'), after: say('If you were not expecting this, ignore this email.', 'अगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को छोड़ दें।') }),
    REPORT_UPDATE: () => ({ subject: say(`Your report ${payload.trackingNumber}`, `आपकी शिकायत ${payload.trackingNumber}`), lines: [payload.line || say('Your report has moved.', 'आपकी शिकायत आगे बढ़ी है।'), say(`Tracking number: ${payload.trackingNumber}.`, `ट्रैकिंग नंबर: ${payload.trackingNumber}।`)], ...(payload.reportId
      ? { action: say('Open my report', 'मेरी शिकायत खोलें'), url: `${webBase(env)}/report/${payload.reportId}`, after: say(`You can choose which emails you get in your profile: ${webBase(env)}/profile#updates`, `आप प्रोफ़ाइल में चुन सकते हैं कि कौन-से ईमेल मिलें: ${webBase(env)}/profile#updates`) }
      : { action: say('Follow my report', 'मेरी शिकायत का हाल देखें'), url: `${webBase(env)}/track`, after: say('You get this because this address was given with the report. You can stop these emails on that page. Never share your secret code. Civique will not ask for it by email.', 'यह ईमेल इसलिए आया क्योंकि शिकायत के साथ यह पता दिया गया था। आप उस पन्ने पर ये ईमेल बंद कर सकते हैं। अपना गुप्त कोड किसी को न बताएँ। Civique ईमेल से इसे कभी नहीं माँगेगा।') }) }),
    STAFF_NOTICE: () => ({ subject: `${payload.title}: ${payload.trackingNumber}`, lines: [`${payload.title}.`, ...(payload.line ? [`“${payload.line}”`] : [])], action: say(worker ? 'Open the job' : 'Open the incident', worker ? 'काम खोलें' : 'घटना खोलें'), url: worker ? `${webBase(env)}/admin/worker?job=${payload.incidentId}` : `${webBase(env)}/admin/incidents/${payload.incidentId}`, after: choices }),
    STAFF_DIGEST: () => ({ subject: say(`Civique today: ${payload.open} waiting, ${payload.late} late`, `Civique आज: ${payload.open} बाकी, ${payload.late} में देरी`), lines: [worker ? say(`Open jobs: ${payload.open}.`, `खुले काम: ${payload.open}।`) : say(`Waiting for a decision: ${payload.open}.`, `फ़ैसले के इंतज़ार में: ${payload.open}।`), say(`Late: ${payload.late}. Due today: ${payload.today}.`, `देरी: ${payload.late}। आज की समय सीमा: ${payload.today}।`)], action: say('Open Civique', 'Civique खोलें'), url: `${webBase(env)}/${worker ? 'admin/worker' : 'admin'}`, after: choices }),
  };
  const { subject, lines, action, url, after } = content[payload.template]();
  const paragraph = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
  return {
    to: payload.to,
    subject,
    text: [...lines, `${action}: ${url}`, after, 'Civique'].join('\n\n'),
    html: `<div lang="${hindi ? 'hi' : 'en'}" style="font:16px/1.5 sans-serif;color:#192b21;max-width:480px">${lines.map(paragraph).join('')}<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#143527;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:700">${escapeHtml(action)}</a></p>${paragraph(after)}<p style="margin:0;color:#5b6b61">Civique</p></div>`,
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
  const payload = parseAccountEmail(job.payload);
  // Mail about an account is written in the language its owner last chose.
  if (!payload.locale) payload.locale = (await pool.query<{ locale: string }>(`SELECT locale FROM users WHERE LOWER(email)=LOWER($1)`, [payload.to])).rows[0]?.locale;
  await deliver(composeAccountEmail(payload), job.id);
  // The message has left; do not keep its secret, or a guest's address.
  await pool.query(`UPDATE jobs SET payload=payload - 'token' - CASE WHEN payload->>'template' IN ('REPORT_UPDATE','STAFF_NOTICE','STAFF_DIGEST') THEN 'to' ELSE 'token' END WHERE id=$1::uuid`, [job.id]);
}
