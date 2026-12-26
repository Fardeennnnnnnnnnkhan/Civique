import assert from 'assert';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AddressInfo } from 'net';
import { UserRole } from '@prisma/client';
import app from '../app';
import { prisma } from '../db';
import { getCurrentTotpCode } from '../services/mfa';
import { sendInvitationEmail } from '../services/accountEmails';

/** A browser as far as sessions go: it keeps cookies and echoes the CSRF cookie. */
class Browser {
  cookies = new Map<string, string>();
  constructor(private base: string) {}
  async call(method: string, path: string, body?: object, { csrf = true } = {}) {
    const response = await fetch(`${this.base}${path}`, {
      method, redirect: 'manual',
      headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36', cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '), ...(body ? { 'content-type': 'application/json' } : {}), ...(csrf && this.cookies.has('civique_csrf') ? { 'x-csrf-token': this.cookies.get('civique_csrf')! } : {}) },
      body: body && JSON.stringify(body),
    });
    const set = response.headers.getSetCookie();
    for (const line of set) {
      const [pair] = line.split(';'); const at = pair.indexOf('=');
      if (/Max-Age=0/.test(line)) this.cookies.delete(pair.slice(0, at)); else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
      if (/^civique_(access|refresh|google)=/.test(line)) assert.match(line, /HttpOnly/, 'Tokens must be unreadable to page scripts');
    }
    const text = await response.text();
    assert.ok(!text.includes('accessToken'), `${path} must not return a token in its body`);
    let parsed: any = {}; try { parsed = JSON.parse(text); } catch { /* redirects have no JSON */ }
    return { status: response.status, data: parsed.data, error: parsed.error, location: response.headers.get('location') || '' };
  }
}

async function run() {
  if (!/\/civique_test(_[a-z0-9]+)?(\?|$)/.test(process.env.DATABASE_URL || '')) throw new Error('Use: node scripts/test-db.mjs run <command>');
  process.env.WEB_APP_URL = 'http://web.invalid';
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const suffix = crypto.randomUUID().slice(0, 8);
  const mail = (name: string) => `${name}-${suffix}@example.invalid`;
  const visitor = () => new Browser(base);
  const emailed = async (to: string, template: string) => {
    const jobs = await prisma.job.findMany({ where: { type: 'ACCOUNT_EMAIL', AND: [{ payload: { path: ['to'], equals: to } }, { payload: { path: ['template'], equals: template } }] }, orderBy: { createdAt: 'desc' } });
    return jobs.map((job) => (job.payload as { token?: string }).token);
  };
  const city = await prisma.city.create({ data: { name: `Auth Test City ${suffix}` } });
  const admin = await prisma.user.create({ data: { email: mail('admin'), passwordHash: await bcrypt.hash('Admin1Password', 4), role: UserRole.SUPER_ADMIN, mfaEnabled: true } });
  const realFetch = globalThis.fetch;

  try {
    // Sign-up: no session until the address is confirmed, and no hint about who has an account.
    const citizen = visitor(), citizenEmail = mail('citizen'), password = 'Citizen1Password';
    const registered = await citizen.call('POST', '/auth/register', { email: citizenEmail, password, name: 'Asha', role: 'SUPER_ADMIN' });
    assert.strictEqual(registered.status, 202);
    assert.strictEqual(citizen.cookies.size, 0, 'Signing up must not sign anyone in');
    const row = await prisma.user.findUniqueOrThrow({ where: { email: citizenEmail } });
    assert.deepStrictEqual([row.role, row.displayName, row.emailVerifiedAt], [UserRole.CITIZEN, 'Asha', null]);
    const early = await citizen.call('POST', '/auth/login', { email: citizenEmail, password });
    assert.deepStrictEqual([early.status, early.error.code], [403, 'EMAIL_NOT_VERIFIED']);
    const [verifyToken] = await emailed(citizenEmail, 'VERIFY_EMAIL');
    assert.strictEqual((await emailed(citizenEmail, 'VERIFY_EMAIL')).length, 1, 'A quick second request must not cancel the first link');
    assert.strictEqual((await citizen.call('POST', '/auth/password-recovery/reset', { token: verifyToken, password })).status, 400, 'A link must work for its own purpose only');
    assert.strictEqual((await citizen.call('POST', '/auth/email-verification/confirm', { token: verifyToken })).status, 200);
    assert.strictEqual((await citizen.call('POST', '/auth/email-verification/confirm', { token: verifyToken })).status, 200, 'Opening the link twice is fine');
    const again = await visitor().call('POST', '/auth/register', { email: citizenEmail, password: 'Attacker1Password' });
    assert.deepStrictEqual([again.status, again.data], [registered.status, registered.data], 'Sign-up must not reveal existing accounts');
    assert.strictEqual((await emailed(citizenEmail, 'ACCOUNT_EXISTS')).length, 1);

    // Expired confirmation link.
    const late = visitor(), lateEmail = mail('late');
    await late.call('POST', '/auth/register', { email: lateEmail, password });
    await prisma.authActionToken.updateMany({ where: { user: { email: lateEmail } }, data: { expiresAt: new Date(0), createdAt: new Date(0) } });
    const [lateToken] = await emailed(lateEmail, 'VERIFY_EMAIL');
    assert.strictEqual((await late.call('POST', '/auth/email-verification/confirm', { token: lateToken })).status, 400);
    assert.strictEqual((await late.call('POST', '/auth/email-verification/resend', { token: lateToken })).status, 202);
    assert.strictEqual((await emailed(lateEmail, 'VERIFY_EMAIL')).length, 2, 'An old link can ask for a new one');

    // Cookie session: read, CSRF, refresh, and more refreshes than the sign-in limit allows.
    assert.strictEqual((await citizen.call('POST', '/auth/login', { email: citizenEmail, password })).status, 200);
    assert.strictEqual((await citizen.call('GET', '/auth/me')).data.user.email, citizenEmail);
    assert.strictEqual((await citizen.call('POST', '/auth/refresh', {}, { csrf: false })).status, 403);
    for (let index = 0; index < 25; index += 1) assert.strictEqual((await citizen.call('POST', '/auth/refresh', {})).status, 200, 'Refreshing must not use up sign-in attempts');

    // Password reset ends every session at once.
    const recovery = visitor();
    assert.strictEqual((await recovery.call('POST', '/auth/password-recovery/request', { email: citizenEmail })).status, 202);
    const [resetToken] = await emailed(citizenEmail, 'PASSWORD_RESET');
    assert.deepStrictEqual((await recovery.call('POST', '/auth/password-recovery/check', { token: resetToken })).data, { state: 'VALID', email: citizenEmail });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.strictEqual((await recovery.call('POST', '/auth/password-recovery/reset', { token: resetToken, password: 'Citizen2Password' })).status, 200);
    assert.strictEqual((await recovery.call('POST', '/auth/password-recovery/reset', { token: resetToken, password: 'Citizen3Password' })).status, 400, 'A reset link must work once');
    assert.deepStrictEqual((await recovery.call('POST', '/auth/password-recovery/check', { token: resetToken })).data, { state: 'USED', email: null });
    assert.strictEqual((await citizen.call('GET', '/auth/me')).status, 401, 'Access already handed out must end too');

    // Admins now hand out temporary passwords (tests/integration/people.test.ts). Invitation links sent before that still work.
    const adminHeaders = { authorization: `Bearer ${jwt.sign({ id: admin.id }, process.env.JWT_ACCESS_SECRET!, { expiresIn: '5m' })}`, 'content-type': 'application/json' };
    const add = (email: string) => realFetch(`${base}/users`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ email, role: UserRole.CITY_ADMIN, cityId: city.id }) });
    assert.strictEqual((await add(citizenEmail)).status, 409, 'A citizen account cannot be turned into an official');
    const officialEmail = mail('official');
    const invited = await prisma.user.create({ data: { email: officialEmail, role: UserRole.CITY_ADMIN, cityId: city.id, active: false } });
    const invite = () => prisma.$transaction((tx) => sendInvitationEmail(tx, { id: invited.id, email: officialEmail, role: invited.role }, city.name, admin.id));
    await invite();
    const [firstInvite] = await emailed(officialEmail, 'INVITATION');
    await invite();
    const [inviteToken] = await emailed(officialEmail, 'INVITATION');
    const official = visitor();
    assert.strictEqual((await official.call('POST', '/auth/invitations/check', { token: firstInvite })).data.state, 'EXPIRED', 'A newer invitation replaces the older one');
    const { state, invitation } = (await official.call('POST', '/auth/invitations/check', { token: inviteToken })).data;
    assert.deepStrictEqual([state, invitation.role, invitation.email, invitation.area, invitation.invitedBy.role], ['VALID', 'CITY_ADMIN', officialEmail, city.name, 'SUPER_ADMIN']);
    const hours = (new Date(invitation.endsAt).getTime() - Date.now()) / 3_600_000;
    assert.ok(hours > 71.9 && hours <= 72, 'Invitations last three days');
    const accepted = await official.call('POST', `/auth/invitations/${inviteToken}/accept`, { password: 'Official1Password' });
    assert.deepStrictEqual([accepted.status, accepted.data.nextStep], [200, 'TWO_STEP_SETUP']);
    for (const path of ['/users/workers', '/auth/sessions', '/notifications']) {
      const blocked = await official.call('GET', path);
      assert.deepStrictEqual([blocked.status, blocked.error?.code], [403, 'TWO_STEP_SETUP_REQUIRED'], `${path} must wait for two-step sign-in`);
    }
    assert.strictEqual((await official.call('GET', '/auth/me')).data.user.twoStepSetupRequired, true);
    const { secret } = (await official.call('POST', '/auth/mfa/enroll', {})).data;
    assert.strictEqual((await official.call('POST', '/auth/mfa/confirm', { code: getCurrentTotpCode(secret) === '000000' ? '111111' : '000000' })).status, 401);
    const { recoveryCodes } = (await official.call('POST', '/auth/mfa/confirm', { code: getCurrentTotpCode(secret) })).data;
    assert.strictEqual(recoveryCodes.length, 8);
    assert.strictEqual(await prisma.recoveryCode.count({ where: { codeHash: { in: recoveryCodes } } }), 0, 'Recovery codes must be stored hashed');
    const { sessions } = (await official.call('GET', '/auth/sessions')).data;
    assert.deepStrictEqual(sessions.map((session: any) => [session.device, session.current]), [['Chrome on Android', true]]);
    assert.ok(!JSON.stringify(sessions).includes('tokenHash'));
    assert.strictEqual((await official.call('POST', '/auth/mfa/recovery-codes', { code: getCurrentTotpCode(secret) === '000000' ? '111111' : '000000' })).status, 400);
    const renewed: string[] = (await official.call('POST', '/auth/mfa/recovery-codes', { code: getCurrentTotpCode(secret) })).data.recoveryCodes;
    assert.strictEqual(renewed.length, 8);
    assert.ok(!renewed.includes(recoveryCodes[0]));
    assert.strictEqual((await official.call('POST', '/auth/logout', {}, { csrf: false })).status, 403);
    assert.strictEqual((await official.call('POST', '/auth/logout', {})).status, 200);

    // Signing in with the app, then with a recovery code, which works once.
    const signIn = async (code: string) => {
      const step = await official.call('POST', '/auth/login', { email: officialEmail, password: 'Official1Password' });
      assert.deepStrictEqual([step.status, step.error.code], [401, 'MFA_REQUIRED']);
      assert.ok(!official.cookies.has('civique_access'));
      return official.call('POST', '/auth/mfa/verify', { challengeToken: step.error.challengeToken, code });
    };
    assert.strictEqual((await signIn(getCurrentTotpCode(secret))).status, 200);
    await official.call('POST', '/auth/logout', {});
    assert.strictEqual((await signIn(renewed[0].toLowerCase())).status, 200);
    await official.call('POST', '/auth/logout', {});
    assert.strictEqual((await signIn(renewed[0])).status, 401, 'A recovery code works once');
    assert.strictEqual(await prisma.recoveryCode.count({ where: { user: { email: officialEmail } } }), 8, 'New codes replace the old ones');

    // Google: off until configured, then citizens only.
    assert.match((await visitor().call('GET', '/auth/google/start')).location, /notice=google-unavailable$/);
    Object.assign(process.env, { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REDIRECT_URI: `${base}/auth/google/callback` });
    const google = async (email: string, { change = {}, tamper = false } = {}) => {
      const browser = visitor();
      const asked = new URL((await browser.call('GET', '/auth/google/start')).location);
      assert.strictEqual(asked.origin, 'https://accounts.google.com');
      globalThis.fetch = async (input, init) => {
        if (String(input) !== 'https://oauth2.googleapis.com/token') return realFetch(input, init);
        const sent = new URLSearchParams(String(init?.body));
        assert.strictEqual(crypto.createHash('sha256').update(sent.get('code_verifier')!).digest('base64url'), asked.searchParams.get('code_challenge'));
        return Response.json({ id_token: jwt.sign({ iss: 'https://accounts.google.com', aud: 'client', sub: `google-${email}`, email, email_verified: true, nonce: asked.searchParams.get('nonce'), ...change }, 'google', { expiresIn: 60 }) });
      };
      try {
        const { location } = await browser.call('GET', `/auth/google/callback?code=abc&state=${tamper ? 'other' : asked.searchParams.get('state')}`);
        return { browser, location };
      } finally { globalThis.fetch = realFetch; }
    };
    const fresh = await google(mail('google'));
    assert.strictEqual(fresh.location, 'http://web.invalid/');
    assert.strictEqual((await fresh.browser.call('GET', '/auth/me')).data.user.role, 'CITIZEN');
    assert.match((await google(officialEmail)).location, /google-official$/, 'Officials keep their password and second step');
    assert.match((await google(mail('google2'), { tamper: true })).location, /google-failed$/);
    assert.match((await google(mail('google2'), { change: { nonce: 'other' } })).location, /google-failed$/);
    assert.strictEqual(await prisma.user.count({ where: { email: mail('google2') } }), 0);
    assert.strictEqual((await google(lateEmail)).location, 'http://web.invalid/');
    const linked = await prisma.user.findUniqueOrThrow({ where: { email: lateEmail } });
    assert.ok(linked.emailVerifiedAt && !linked.passwordHash, 'A password set by someone who never proved the address must be dropped');
    assert.strictEqual((await google(citizenEmail)).location, 'http://web.invalid/');
    assert.ok((await prisma.user.findUniqueOrThrow({ where: { email: citizenEmail } })).passwordHash, 'A confirmed account keeps its password');

    await prisma.user.update({ where: { email: citizenEmail }, data: { active: false } });
    assert.match((await google(citizenEmail)).location, /notice=suspended$/);
    assert.strictEqual((await visitor().call('POST', '/auth/login', { email: citizenEmail, password: 'Citizen2Password' })).error.code, 'ACCOUNT_SUSPENDED');
  } finally {
    globalThis.fetch = realFetch;
    await prisma.job.deleteMany({ where: { type: 'ACCOUNT_EMAIL', payload: { path: ['to'], string_ends_with: `-${suffix}@example.invalid` } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `-${suffix}@example.invalid` } } });
    await prisma.city.delete({ where: { id: city.id } });
    await prisma.$disconnect();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().then(() => console.log('Authentication HTTP integration checks passed.')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
