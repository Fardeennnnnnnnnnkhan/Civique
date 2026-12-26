import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { isConfigured } from '../utils/env';

/** Google's published OpenID Connect endpoints: https://developers.google.com/identity/openid-connect/openid-connect */
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export type GoogleIdentity = { subject: string; email: string };
type Attempt = { purpose: 'GOOGLE_SIGN_IN'; state: string; nonce: string; verifier: string };

const secret = () => { if (!process.env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET is not configured'); return process.env.JWT_ACCESS_SECRET; };
const random = () => crypto.randomBytes(32).toString('base64url');

export const googleConfigured = () => ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'].every(isConfigured);

/** The cookie ties the answer from Google to the browser that asked. */
export function beginGoogleSignIn(): { url: string; cookie: string } {
  const attempt: Attempt = { purpose: 'GOOGLE_SIGN_IN', state: random(), nonce: random(), verifier: random() };
  const query = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: process.env.GOOGLE_REDIRECT_URI!, response_type: 'code', scope: 'openid email',
    state: attempt.state, nonce: attempt.nonce, prompt: 'select_account',
    code_challenge: crypto.createHash('sha256').update(attempt.verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return { url: `${AUTHORIZE_URL}?${query}`, cookie: jwt.sign(attempt, secret(), { expiresIn: '10m' }) };
}

/** Checks an ID token received straight from Google over TLS, which OpenID Connect (3.1.3.7) accepts in place of a signature check. */
export function readGoogleIdentity(idToken: string, expected: { clientId: string; nonce: string }, now = Date.now()): GoogleIdentity {
  const claims = jwt.decode(idToken) as jwt.JwtPayload | null;
  if (!claims || !ISSUERS.includes(claims.iss || '')) throw new Error('GOOGLE_ISSUER_INVALID');
  if (claims.aud !== expected.clientId) throw new Error('GOOGLE_AUDIENCE_INVALID');
  if (!claims.exp || claims.exp * 1000 <= now) throw new Error('GOOGLE_TOKEN_EXPIRED');
  if (claims.nonce !== expected.nonce) throw new Error('GOOGLE_NONCE_INVALID');
  if (claims.email_verified !== true || typeof claims.email !== 'string' || !claims.sub) throw new Error('GOOGLE_EMAIL_UNVERIFIED');
  return { subject: claims.sub, email: claims.email.toLowerCase() };
}

export async function finishGoogleSignIn(input: { code: string; state: string; cookie: string }): Promise<GoogleIdentity> {
  const attempt = jwt.verify(input.cookie, secret()) as Attempt;
  if (attempt.purpose !== 'GOOGLE_SIGN_IN' || attempt.state !== input.state) throw new Error('GOOGLE_STATE_INVALID');
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: input.code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: process.env.GOOGLE_REDIRECT_URI!, grant_type: 'authorization_code', code_verifier: attempt.verifier }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`GOOGLE_TOKEN_${response.status}`);
  const { id_token: idToken } = await response.json() as { id_token?: string };
  if (!idToken) throw new Error('GOOGLE_TOKEN_MISSING');
  return readGoogleIdentity(idToken, { clientId: process.env.GOOGLE_CLIENT_ID!, nonce: attempt.nonce });
}
