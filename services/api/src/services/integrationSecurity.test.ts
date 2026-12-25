import assert from 'node:assert/strict';
import { integrationSecret, integrationSignature, isPublicAddress, post, secretName, targetProblem, verifyIntegrationSignature } from './integrationSecurity';

async function main() {
  const secret = 'k'.repeat(32), now = Date.now(), message = { direction: 'in' as const, id: 'e-1', timestamp: String(Math.floor(now / 1000)), sequence: '4', body: '{"a":1}' }, signature = integrationSignature(message, secret);
  assert.equal(verifyIntegrationSignature(message, signature, secret, now), true);
  for (const changed of [{ body: '{"a":2}' }, { id: 'e-2' }, { sequence: '5' }, { direction: 'out' as const }, { timestamp: String(Number(message.timestamp) - 1) }]) assert.equal(verifyIntegrationSignature({ ...message, ...changed }, signature, secret, now), false, JSON.stringify(changed));
  assert.equal(verifyIntegrationSignature(message, signature, 'x'.repeat(32), now), false);
  assert.equal(verifyIntegrationSignature(message, '', secret, now), false);
  assert.equal(verifyIntegrationSignature(message, signature, secret, now + 6 * 60_000), false, 'too old');
  process.env[secretName('city-311')] = 'short'; assert.equal(integrationSecret('city-311'), null);
  process.env[secretName('city-311')] = secret; assert.equal(integrationSecret('city-311'), secret); assert.equal(secretName('city-311'), 'CIVIQUE_WEBHOOK_SECRET_CITY_311');
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '224.0.0.1', '255.255.255.255']) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPublicAddress(address), true, address);
  for (const url of ['http://city.example.org/x', 'https://127.0.0.1/', 'https://0x7f.1/', 'https://2130706433/', 'https://[::1]/', 'https://localhost/', 'https://db.internal/', 'https://a:b@city.example.org/', 'file:///etc/passwd', 'nonsense']) assert.ok(targetProblem(url), url);
  assert.equal(targetProblem('https://city.example.org/civique'), null);
  await assert.rejects(post('https://169.254.169.254/latest', '{}', {}), /NOT_PUBLIC/);
  console.log('Connection security tests passed.');
}
main().catch((error) => { console.error(error); process.exit(1); });
