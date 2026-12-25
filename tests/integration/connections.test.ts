import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';

/** Module 17: another system hears how a problem goes on, and what it says is checked, never obeyed. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [], heard: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
  let failed = 0, answer = 200;
  const other = http.createServer((req, res) => { let body = ''; req.on('data', (part) => { body += part; }); req.on('end', () => { heard.push({ headers: req.headers, body }); res.writeHead(answer, answer === 302 ? { location: 'http://127.0.0.1:1/' } : {}).end('ok'); }); });
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 400)); assert.equal(result.body.error.code, code); };
  const { integrationSignature, secretName } = await import('../../services/api/src/services/integrationSecurity');
  const { collect, forgetOldMessages, send } = await import('../../services/api/src/services/integrations');
  const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
  const cityId = ward.zone.cityId, provider = `sys-${api.run}`, secret = crypto.randomBytes(24).toString('hex'), code = crypto.randomUUID();
  let foreign = '';
  Object.assign(process.env, { CIVIQUE_INTEGRATIONS_TEST_LOCAL: 'true', CIVIQUE_INTEGRATION_APPROVAL_TOKEN: code });
  const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/civique`;
  try {
    await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: { integrations: true } }, create: { cityId, features: { integrations: true } } });
    const spots = await pointsInside(ward.id, ward.boundary, 2);
    const citizen = await api.user(UserRole.CITIZEN), admin = await api.user(UserRole.CITY_ADMIN, { cityId }), root = await api.user(UserRole.SUPER_ADMIN), head = await api.user(UserRole.COMMISSIONER, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id });
    foreign = (await api.prisma.city.create({ data: { name: `Elsewhere ${api.run}` } })).id;
    // The other city uses this part as well, so only the separation of cities can stop its admin.
    await api.prisma.citySettings.create({ data: { cityId: foreign, features: { integrations: true } } });
    const outsider = await api.user(UserRole.CITY_ADMIN, { cityId: foreign });
    const call = (actor: Actor | null, method: string, path: string, body?: Record<string, unknown>) => api.call(actor, method, `/integrations${path}`, body);
    const report = async (spot: number) => {
      const data = new FormData(); data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ description: 'Private words about house 12', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
      const { incidentId } = ok(await api.call(citizen, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(incidentId);
      return api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
    };
    const first = await report(0), second = await report(1);
    const raw = async (body: object, options: { id?: string; sequence?: string; key?: string; to?: string; at?: number; direction?: 'in' | 'out' } = {}) => {
      const text = JSON.stringify(body), { id = crypto.randomUUID() as string, sequence = '', key = secret, to = provider, at = Math.floor(Date.now() / 1000), direction = 'in' } = options, timestamp = String(at);
      const response = await api.raw(`/integrations/webhooks/${to}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-civique-event-id': id, 'x-civique-timestamp': timestamp, 'x-civique-sequence': sequence, 'x-civique-signature': integrationSignature({ direction, id, timestamp, sequence, body: text }, key) }, body: text });
      return { status: response.status, body: await response.json() } as ApiResult;
    };
    let id = '';
    const mine = async (actor = admin) => ok(await call(actor, 'GET', '/adapters')).adapters.find((item: { id: string }) => item.id === id);

    await check('a connection needs a safe address, a key, and a yes from the super admin', async () => {
      for (const bad of ['http://city.example.org/', 'https://10.0.0.5/', 'https://localhost/x']) refused(await call(admin, 'POST', '/adapters', { name: 'City 311', provider, url: bad }), 422, 'BAD_URL');
      id = ok(await call(admin, 'POST', '/adapters', { name: 'City 311', provider, url }), 201).id;
      refused(await call(admin, 'POST', '/adapters', { name: 'Again', provider, url: null }), 409, 'NAME_TAKEN');
      refused(await call(admin, 'PATCH', `/adapters/${id}/status`, { status: 'ACTIVE', approvalReference: code }), 403, 'FORBIDDEN');
      const go = (approvalReference: string) => call(root, 'PATCH', `/adapters/${id}/status`, { status: 'ACTIVE', approvalReference });
      refused(await go(code), 409, 'NO_KEY');
      assert.equal((await mine()).keyReady, false);
      process.env[secretName(provider)] = secret;
      refused(await go('guess'), 403, 'APPROVAL_REQUIRED');
      refused(await raw({ externalId: 'A-1', trackingId: first.publicTrackingId }), 401, 'WEBHOOK_SIGNATURE_INVALID');
      ok(await go(code));
      const shown = await mine();
      assert.deepEqual([shown.status, shown.keyReady], ['ACTIVE', true]);
      assert.ok(!JSON.stringify(shown).includes(secret));
    });
    await check('other cities, and people without the role, see and change nothing', async () => {
      assert.ok(!(await mine(outsider)));
      refused(await call(outsider, 'PATCH', `/adapters/${id}/status`, { status: 'DISABLED' }), 404, 'NOT_FOUND');
      assert.equal((await call(officer, 'GET', '/adapters')).status, 403);
      assert.equal((await call(head, 'POST', '/adapters', { name: 'Mine', provider: 'mine', url: null })).status, 403);
      assert.ok(await mine(head));
    });
    await check('unsigned, changed, old and reflected messages are all refused the same way', async () => {
      const body = { externalId: 'A-1', trackingId: first.publicTrackingId };
      for (const options of [{ key: 'x'.repeat(48) }, { at: Math.floor(Date.now() / 1000) - 400 }, { direction: 'out' as const }, { to: 'nobody' }]) refused(await raw(body, options), 401, 'WEBHOOK_SIGNATURE_INVALID');
      refused(await call(null, 'POST', `/webhooks/${provider}`, body), 401, 'WEBHOOK_SIGNATURE_INVALID');
    });
    await check('a message links the number, once, and never changes the problem', async () => {
      const event = { externalId: 'A-1', trackingId: first.publicTrackingId, status: 'RECEIVED', note: 'Ticket opened' };
      ok(await raw(event, { id: 'e1', sequence: '5' }), 202);
      assert.equal(ok(await raw(event, { id: 'e1', sequence: '5' })).duplicate, true);
      refused(await raw({ ...event, note: 'Other words' }, { id: 'e1', sequence: '5' }), 409, 'ID_REUSED');
      refused(await raw({ ...event, status: 'DONE' }, { id: 'e0', sequence: '4' }), 409, 'OLD');
      refused(await raw({ externalId: 'A-9', trackingId: 'CIV-NOPE' }, { id: 'e9' }), 422, 'UNKNOWN_PROBLEM');
      refused(await raw({ externalId: 'A-1', status: 'SHUT' }), 400, 'VALIDATION_ERROR');
      const { numbers } = ok(await call(officer, 'GET', `/incidents/${first.id}`));
      assert.deepEqual(numbers.map((item: { name: string; externalId: string; says: string }) => [item.name, item.externalId, item.says]), [['City 311', 'A-1', 'RECEIVED']]);
      assert.equal((await call(citizen, 'GET', `/incidents/${first.id}`)).status, 403);
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: first.id } })).status, first.status);
      assert.equal(await api.prisma.auditLog.count({ where: { incidentId: first.id, eventType: 'EXTERNAL_REFERENCE_LINKED' } }), 1);
    });
    const conflicts = async () => ok(await call(admin, 'GET', '/conflicts')).conflicts.filter((item: { externalId: string }) => item.externalId.startsWith('A-'));
    await check('when both disagree a person decides, and newer words that agree close it', async () => {
      ok(await raw({ externalId: 'A-1', status: 'DONE' }, { sequence: '6' }), 202);
      ok(await raw({ externalId: 'A-1', status: 'DONE' }, { sequence: '7' }), 202);
      assert.deepEqual((await conflicts()).map((item: { kind: string }) => item.kind), ['SAYS_DONE']);
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: first.id } })).status, first.status);
      assert.equal(await api.prisma.notification.count({ where: { userId: admin.id, type: 'CONNECTION_CONFLICT' } }), 1);
      ok(await raw({ externalId: 'A-1', status: 'IN_PROGRESS' }, { sequence: '8' }), 202);
      assert.equal((await conflicts()).length, 0);
      ok(await raw({ externalId: 'A-1', trackingId: second.publicTrackingId }, { sequence: '9' }), 202);
      const [open] = await conflicts();
      assert.deepEqual([open.kind, open.trackingId, open.otherTrackingId], ['OTHER_PROBLEM', first.publicTrackingId, second.publicTrackingId]);
      refused(await call(outsider, 'POST', `/conflicts/${open.id}/resolve`, { resolution: 'Not mine' }), 409, 'INVALID_STATE');
      ok(await call(head, 'POST', `/conflicts/${open.id}/resolve`, { resolution: 'Called them, a typing mistake' }));
      assert.equal((await conflicts()).length, 0);
    });
    await check('numbers can be linked and taken off by hand', async () => {
      const link = (externalId: string, trackingId: string) => call(admin, 'POST', '/references', { adapterId: id, externalId, trackingId });
      refused(await link('A-1', second.publicTrackingId!), 409, 'NUMBER_TAKEN');
      refused(await link('A-2', 'CIV-NOPE'), 404, 'NO_PROBLEM');
      const made = ok(await link('A-2', second.publicTrackingId!.toLowerCase()), 201).id;
      assert.equal(ok(await call(admin, 'GET', '/references?search=A-2')).references[0].trackingId, second.publicTrackingId);
      ok(await call(admin, 'DELETE', `/references/${made}`));
      assert.equal(ok(await call(admin, 'GET', '/references?search=A-2')).references.length, 0);
    });
    const due = async () => { await api.prisma.$executeRaw`UPDATE integration_deliveries SET next_attempt_at=NOW()-INTERVAL '1 second' WHERE adapter_id=${id}::uuid AND status IN ('PENDING','RETRYING')`; heard.length = 0; await send(); };
    const mineOut = async () => ok(await call(admin, 'GET', '/messages')).out.filter((item: { name: string }) => item.name === 'City 311');
    await check('a change goes out once, signed, in order, and without anything private', async () => {
      await collect(); await due();
      assert.equal(heard.length, 0, 'a new report is nobody else’s business yet');
      ok(await api.call(officer, 'POST', `/incidents/${first.id}/confirm-classification`, { category: 'POTHOLE', reason: 'Seen in the photo' }));
      ok(await api.call(officer, 'POST', `/incidents/${first.id}/acknowledge`));
      ok(await api.call(officer, 'POST', `/incidents/${first.id}/route`, { reason: 'Road department' }));
      const { departmentId } = await api.prisma.incident.findUniqueOrThrow({ where: { id: first.id } });
      const worker = await api.user(UserRole.FIELD_WORKER, { cityId, zoneId: ward.zoneId, wardId: ward.id, departmentId: departmentId! });
      ok(await api.call(officer, 'POST', `/incidents/${first.id}/assign-worker`, { workerId: worker.id, reason: 'Near', idempotencyKey: crypto.randomUUID() }));
      await collect(); await collect(); await due(); await due();
      const sent = await mineOut();
      assert.deepEqual(sent.map((item: { problemStatus: string; status: string }) => `${item.problemStatus} ${item.status}`).sort(), ['ACKNOWLEDGED DELIVERED', 'ASSIGNED DELIVERED']);
      assert.equal(heard.length, 1, 'the second one waited for the first');
      const { headers, body } = heard[0], got = JSON.parse(body);
      assert.deepEqual([got.trackingId, got.externalId, got.status, got.ward], [first.publicTrackingId, 'A-1', 'ASSIGNED', ward.name]);
      assert.equal(headers['x-civique-signature'], integrationSignature({ direction: 'out', id: String(headers['x-civique-event-id']), timestamp: String(headers['x-civique-timestamp']), body }, secret));
      assert.doesNotMatch(body, /Private|house|photo|description|example\.invalid/);
      assert.ok(String(got.latitude).split('.')[1].length <= 3);
      assert.ok(!body.includes(citizen.id) && !body.includes(officer.id));
    });
    await check('a silent system gets ten tries, then the city admin is told, and can try again', async () => {
      ok(await call(admin, 'POST', `/adapters/${id}/test`), 202);
      answer = 302;
      for (let index = 0; index < 10; index += 1) await due();
      const [stuck] = await mineOut();
      assert.deepEqual([stuck.event, stuck.status, stuck.attempts, stuck.code], ['test', 'FAILED', 10, 302]);
      assert.equal(await api.prisma.notification.count({ where: { userId: admin.id, type: 'CONNECTION_FAILED' } }), 1);
      answer = 200;
      refused(await call(outsider, 'POST', `/deliveries/${stuck.id}/retry`), 409, 'INVALID_STATE');
      ok(await call(admin, 'POST', `/deliveries/${stuck.id}/retry`)); await due();
      assert.ok((await mineOut()).every((item: { status: string }) => item.status === 'DELIVERED'));
    });
    await check('two servers never send the same message twice', async () => {
      ok(await call(admin, 'POST', `/adapters/${id}/test`), 202); heard.length = 0;
      await Promise.all([send(), send(), send()]);
      assert.equal(heard.length, 1);
    });
    await check('paused and switched-off connections neither send nor listen, and another address needs a new yes', async () => {
      ok(await call(admin, 'POST', `/adapters/${id}/test`), 202);
      ok(await call(admin, 'PATCH', `/adapters/${id}/status`, { status: 'PAUSED' }));
      await due(); assert.equal(heard.length, 0);
      refused(await raw({ externalId: 'A-1' }), 401, 'WEBHOOK_SIGNATURE_INVALID');
      ok(await call(root, 'PATCH', `/adapters/${id}/status`, { status: 'ACTIVE', approvalReference: code }));
      await api.prisma.citySettings.update({ where: { cityId }, data: { features: {} } });
      await due(); assert.equal(heard.length, 0);
      refused(await raw({ externalId: 'A-1' }), 401, 'WEBHOOK_SIGNATURE_INVALID');
      await api.prisma.citySettings.update({ where: { cityId }, data: { features: { integrations: true } } });
      ok(await call(admin, 'PUT', `/adapters/${id}`, { name: 'City 311', url: `${url}/new` }));
      assert.equal((await mine()).status, 'DISABLED');
    });
    await check('old messages go, numbers stay', async () => {
      await api.prisma.$executeRaw`UPDATE integration_deliveries SET created_at=NOW()-INTERVAL '91 days' WHERE adapter_id=${id}::uuid AND status='DELIVERED'`;
      await forgetOldMessages();
      assert.ok((await mineOut()).every((item: { status: string }) => item.status !== 'DELIVERED'));
      assert.equal(ok(await call(admin, 'GET', '/references?search=A-1')).references.length, 1);
    });
    await check('every change of a connection is in the sealed history', async () => {
      const events = (await api.prisma.adminEvent.findMany({ where: { targetId: id }, orderBy: { sequence: 'asc' } })).map((event) => event.action);
      for (const action of ['CONNECTION_ADDED', 'CONNECTION_STARTED', 'CONNECTION_TESTED', 'CONNECTION_PAUSED', 'CONNECTION_CHANGED']) assert.ok(events.includes(action), `${action} in ${events}`);
    });
  } finally {
    await api.prisma.$executeRaw`DELETE FROM integration_adapters WHERE provider=${provider}`;
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    if (foreign) { await api.prisma.citySettings.deleteMany({ where: { cityId: foreign } }); await api.prisma.city.update({ where: { id: foreign }, data: { active: false } }); }
    await api.stop(incidentIds);
    other.close();
  }
  console.log(failed ? `\nConnections FAILED (${failed})` : '\nConnections passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
