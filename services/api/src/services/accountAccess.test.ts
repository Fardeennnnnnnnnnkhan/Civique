import assert from 'assert';
import jwt from 'jsonwebtoken';
import { issuedBeforeSignOut, needsTwoStepSetup } from './accountAccess';
import { readGoogleIdentity } from './googleSignIn';
import { createRecoveryCodes, hashRecoveryCode, recoveryCodePattern } from './mfa';
import { loggedPath } from '../middleware/requestContext';

process.env.JWT_ACCESS_SECRET ||= 'unit-test-access-secret-that-is-long-enough';
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
const demo = { role: 'WARD_OFFICER' as const, mfaEnabled: false, email: 'demo.wardofficer@civique.local' };
const skip = { NODE_ENV: 'development', DEMO_ACCOUNTS_SKIP_TWO_STEP: 'true' };

assert.strictEqual(needsTwoStepSetup({ ...demo, email: 'officer@example.invalid' }, env(skip)), true, 'Real officials always need two-step sign-in');
assert.strictEqual(needsTwoStepSetup(demo, env(skip)), false);
assert.strictEqual(needsTwoStepSetup(demo, env({ ...skip, NODE_ENV: 'production' })), true, 'The demo exception must not work in production');
assert.strictEqual(needsTwoStepSetup(demo, env({ NODE_ENV: 'development' })), true, 'The demo exception must be asked for');
assert.strictEqual(needsTwoStepSetup({ ...demo, mfaEnabled: true }, env({})), false);
assert.strictEqual(needsTwoStepSetup({ ...demo, role: 'CITIZEN' }, env({})), false);

const revoked = new Date(1_700_000_000_500);
assert.strictEqual(issuedBeforeSignOut(1_699_999_999, revoked), true);
assert.strictEqual(issuedBeforeSignOut(1_700_000_000, revoked), false, 'Signing in right after a reset must work');
assert.strictEqual(issuedBeforeSignOut(1, null), false);

const codes = createRecoveryCodes();
assert.strictEqual(new Set(codes).size, 8);
assert.ok(codes.every((code) => recoveryCodePattern.test(code)));
assert.strictEqual(hashRecoveryCode('a', codes[0]), hashRecoveryCode('a', codes[0].replace('-', '').toLowerCase()));
assert.notStrictEqual(hashRecoveryCode('a', codes[0]), hashRecoveryCode('b', codes[0]));

const claims = { iss: 'https://accounts.google.com', aud: 'client', sub: '1', email: 'A@Example.invalid', email_verified: true, nonce: 'n', exp: Math.floor(Date.now() / 1000) + 60 };
const read = (change: object) => readGoogleIdentity(jwt.sign({ ...claims, ...change }, 'any'), { clientId: 'client', nonce: 'n' });
assert.deepStrictEqual(read({}), { subject: '1', email: 'a@example.invalid' });
assert.throws(() => read({ iss: 'https://evil.invalid' }), /ISSUER/);
assert.throws(() => read({ aud: 'other' }), /AUDIENCE/);
assert.throws(() => read({ nonce: 'x' }), /NONCE/);
assert.throws(() => read({ exp: 1 }), /EXPIRED/);
assert.throws(() => read({ email_verified: false }), /UNVERIFIED/);

assert.strictEqual(loggedPath(`/api/v1/auth/invitations/${'s'.repeat(64)}/accept`), '/api/v1/auth/invitations/[redacted]/accept');
console.log('account access tests passed');
