import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/** Both sides sign with the same key. The direction is part of what is signed, so nobody can send our own message back to us. */
export type Signed = { direction: 'in' | 'out'; id: string; timestamp: string; sequence?: string; body: string };
export const integrationSignature = ({ direction, id, timestamp, sequence = '', body }: Signed, secret: string) => `sha256=${crypto.createHmac('sha256', secret).update([`v1:${direction}`, timestamp, id, sequence, body].join('\n')).digest('hex')}`;
export function verifyIntegrationSignature(message: Signed, signature: string, secret: string, now = Date.now()): boolean {
  if (!/^\d{1,12}$/.test(message.timestamp) || Math.abs(now - Number(message.timestamp) * 1000) > 5 * 60_000) return false;
  const left = Buffer.from(integrationSignature(message, secret)), right = Buffer.from(signature);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
/** Keys stay in the environment of the server. The database and the browser know only whether there is one. */
export const secretName = (provider: string) => `CIVIQUE_WEBHOOK_SECRET_${provider.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
export const integrationSecret = (provider: string) => { const key = process.env[secretName(provider)]; return key && key.length >= 32 ? key : null; };

const inside = new net.BlockList();
for (const [address, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(address, bits, 'ipv4');
export const isPublicAddress = (address: string) => (net.isIPv4(address) ? !inside.check(address, 'ipv4') : net.isIPv6(address) && /^[23]/.test(address) && !/^(2001:0?db8|2002):/i.test(address));
/** Tests talk to a server on the same computer. In production this is never allowed. */
const localAllowed = () => process.env.NODE_ENV !== 'production' && process.env.CIVIQUE_INTEGRATIONS_TEST_LOCAL === 'true';
/** An address that leads into our own network would let someone use this server to look around in it. */
export function targetProblem(value: string): string | null {
  let url: URL;
  try { url = new URL(value); } catch { return 'This is not a web address.'; }
  if (localAllowed() && url.hostname === '127.0.0.1') return null;
  if (url.protocol !== 'https:') return 'The address must start with https://';
  if (url.username || url.password || url.hash) return 'Leave out names, passwords and # in the address.';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return net.isIP(host) ? (isPublicAddress(host) ? null : 'This address is not on the public internet.') : host.includes('.') && !/\.(local|localhost|internal|lan|home|test|invalid)$/.test(host) ? null : 'This address is not on the public internet.';
}
/** Checked at the moment of connecting, so a name cannot change its address in between. */
const publicLookup: net.LookupFunction = (host, options, done) => dns.lookup(host, { ...options, all: true }, (error, found) => {
  const good = error ? [] : found.filter((item) => isPublicAddress(item.address));
  if (!good.length || good.length !== found.length) return done(error ?? Object.assign(new Error('NOT_PUBLIC'), { code: 'NOT_PUBLIC' }), '', 4);
  return options.all ? (done as unknown as (error: null, found: dns.LookupAddress[]) => void)(null, good) : done(null, good[0].address, good[0].family);
});
/** Follows no redirect and reads no more than the first words of the answer. */
export const post = (target: string, body: string, headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
  const problem = targetProblem(target);
  if (problem) return reject(new Error('NOT_PUBLIC'));
  const url = new URL(target), local = url.hostname === '127.0.0.1';
  const request = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'Civique', ...headers }, timeout: 10_000, ...(local ? {} : { lookup: publicLookup }) }, (response) => { resolve(response.statusCode ?? 0); response.destroy(); });
  const limit = setTimeout(() => request.destroy(new Error('TIMEOUT')), 10_000);
  request.on('timeout', () => request.destroy(new Error('TIMEOUT'))); request.on('error', reject); request.on('close', () => clearTimeout(limit));
  request.end(body);
});
