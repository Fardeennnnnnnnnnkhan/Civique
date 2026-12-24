import assert from 'assert';
import { accountMailTransport, composeAccountEmail, parseAccountEmail } from './accountEmail';

const env = { WEB_APP_URL: 'https://app.example.invalid/' } as unknown as NodeJS.ProcessEnv;
const token = 't'.repeat(40);

for (const [template, page] of [['VERIFY_EMAIL', 'verify-email'], ['PASSWORD_RESET', 'reset-password'], ['INVITATION', 'accept-invitation']] as const) {
  const message = composeAccountEmail(parseAccountEmail({ template, to: 'a@example.invalid', token }), env);
  assert.ok(message.text.includes(`https://app.example.invalid/${page}?token=${token}`), `${template} must link to its page`);
}
assert.throws(() => parseAccountEmail({ template: 'PASSWORD_RESET', to: 'a@example.invalid' }), /TOKEN_MISSING/);
assert.throws(() => parseAccountEmail({ template: 'OTHER', to: 'a@example.invalid', token }), /INVALID/);

const invitation = composeAccountEmail({ template: 'INVITATION', to: 'a@example.invalid', token, role: 'WARD_OFFICER', area: '<b>Ward</b>', expiresAt: '2026-12-26T06:30:00.000Z' }, env);
assert.ok(invitation.text.includes('ward officer') && invitation.text.includes('26 Dec 2026'));
assert.ok(!invitation.html.includes('<b>Ward</b>'), 'Names must be escaped in HTML');

const update = composeAccountEmail(parseAccountEmail({ template: 'REPORT_UPDATE', to: 'a@example.invalid', trackingNumber: 'CIV-IND-100001', line: 'A <b>field worker</b> is on the way.' }), env);
assert.ok(update.subject.includes('CIV-IND-100001') && !update.html.includes('<b>field worker</b>'));

// Every message exists in both languages, and the links are the same.
for (const template of ['VERIFY_EMAIL', 'ACCOUNT_EXISTS', 'PASSWORD_RESET', 'INVITATION', 'REPORT_UPDATE', 'STAFF_NOTICE', 'STAFF_DIGEST'] as const) {
  const payload = { template, to: 'a@example.invalid', token, role: 'WARD_OFFICER', trackingNumber: 'CIV-IND-100001', incidentId: 'x', title: 'शीर्षक', open: 2, late: 1, today: 0 };
  const [english, hindi] = [composeAccountEmail(payload, env), composeAccountEmail({ ...payload, locale: 'hi' }, env)];
  assert.ok(/[\u0900-\u097F]/.test(hindi.text) && english.text !== hindi.text, `${template} has no Hindi`);
  assert.deepStrictEqual(english.html.match(/href="[^"]+"/g), hindi.html.match(/href="[^"]+"/g));
}
const job = composeAccountEmail(parseAccountEmail({ template: 'STAFF_NOTICE', to: 'a@example.invalid', role: 'FIELD_WORKER', incidentId: 'x', title: 'You have a new job', trackingNumber: 'CIV-IND-1', line: '<script>' }), env);
assert.ok(job.text.includes('/admin/worker?job=x') && !job.html.includes('<script>'));

assert.strictEqual(accountMailTransport({ NODE_ENV: 'development' } as NodeJS.ProcessEnv), 'local');
assert.throws(() => accountMailTransport({ NODE_ENV: 'production' } as NodeJS.ProcessEnv), /NOT_CONFIGURED/, 'Production must never write mail to a folder');
assert.throws(() => accountMailTransport({ NODE_ENV: 'production', ACCOUNT_EMAIL_TRANSPORT: 'resend' } as unknown as NodeJS.ProcessEnv), /RESEND_NOT_CONFIGURED/);
console.log('account email tests passed');
