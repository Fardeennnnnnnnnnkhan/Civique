import { photo, pointsInside, providers, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { eraseOldData } from '../../services/api/src/services/retention';
import { noteError, plainError } from '../../services/api/src/services/errors';
import { tellTrouble } from '../../services/api/src/services/settings';

/** Module 12: data goes when the city decided so, problems are noticed, and extra parts stay shut until someone opens them. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
  const cityId = ward.zone.cityId, spots = await pointsInside(ward.id, ward.boundary, 3);
  await api.prisma.citySettings.deleteMany({ where: { cityId } });
  try {
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), citizen = await api.user(UserRole.CITIZEN);
    const set = (method: string, path: string, body?: Record<string, unknown>, actor: Actor = admin) => api.call(actor, method, `/settings${path}`, body);
    const send = async (spot: number, actor: Actor | null) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: `Hole ${spot}`, description: 'Zebra lives beside this deep hole.', category: 'POTHOLE', landmark: 'Lantern house', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1', ...(actor ? {} : { contactEmail: `zebra-${api.run}@example.org` }) })) data.set(key, value);
      const sent = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(sent.incidentId);
      return sent as { incidentId: string; reportId: string; trackingId: string };
    };
    const old = await send(0, null), recent = await send(1, citizen), open = await send(2, citizen);
    /** Moves a problem and everything about it into the past. */
    const age = async (id: string, months: number, status: 'RESOLVED' | 'OPEN') => {
      const at = new Date(); at.setMonth(at.getMonth() - months);
      await api.prisma.incident.update({ where: { id }, data: { createdAt: at, status, resolvedAt: status === 'RESOLVED' ? at : null } });
      await api.prisma.report.updateMany({ where: { incidentId: id }, data: { createdAt: at } });
      await api.prisma.incidentTimelineEvent.updateMany({ where: { incidentId: id }, data: { createdAt: at } });
    };
    await age(old.incidentId, 14, 'RESOLVED'); await age(recent.incidentId, 5, 'RESOLVED'); await age(open.incidentId, 20, 'OPEN');

    await check('nothing is erased while the city has not decided', async () => {
      assert.equal((await eraseOldData()).erased, 0);
      assert.equal(ok(await api.call(null, 'GET', '/site')).keepMonths, null);
    });
    await check('the admin sees how much would go, saves it, and everyone can read the choice', async () => {
      const { contact } = ok(await set('GET', ''));
      assert.equal(ok(await set('POST', '/contact/preview', { keepMonths: 12 })).problems, 1);
      for (const bad of [{ keepMonths: 3 }, { supportEmail: 'nobody' }]) assert.equal((await set('PUT', '/contact', { mark: contact.mark, supportEmail: null, keepMonths: null, ...bad })).status, 400);
      assert.equal((await set('PUT', '/contact', { mark: contact.mark, supportEmail: null, keepMonths: 12 }, officer)).status, 403);
      ok(await set('PUT', '/contact', { mark: contact.mark, supportEmail: 'help@example.org', keepMonths: 12 }));
      const site = ok(await api.call(null, 'GET', '/site'));
      assert.deepEqual([site.supportEmail, site.keepMonths], ['help@example.org', 12]);
    });
    await check('a problem closed long ago loses everything personal, and nothing else changes', async () => {
      const stored = await api.prisma.mediaAsset.findMany({ where: { reportId: old.reportId } });
      assert.ok(stored.length);
      const before = await api.prisma.incident.findUniqueOrThrow({ where: { id: old.incidentId } });
      const told = () => api.prisma.adminEvent.count({ where: { cityId, action: 'OLD_DATA_ERASED' } }), toldBefore = await told();
      assert.deepEqual(await eraseOldData(), { erased: 1, failed: 0 });
      const report = await api.prisma.report.findUniqueOrThrow({ where: { id: old.reportId }, include: { access: true, mediaAssets: true, aiAnalyses: true } }), after = await api.prisma.incident.findUniqueOrThrow({ where: { id: old.incidentId } });
      assert.doesNotMatch(JSON.stringify(report), /Zebra|Lantern|example\.org|zebra/);
      assert.deepEqual([report.access!.contactEmail, report.access!.codeHash, report.mediaAssets.length, report.photoUrl], [null, null, 0, '']);
      assert.deepEqual([after.status, after.category, after.wardId, after.createdAt.getTime()], [before.status, before.category, before.wardId, before.createdAt.getTime()]);
      assert.notEqual(after.latitude, before.latitude);
      for (const id of [recent, open]) assert.match((await api.prisma.report.findUniqueOrThrow({ where: { id: id.reportId } })).description!, /Zebra/);
      assert.equal((await eraseOldData()).erased, 0);
      assert.equal(await told(), toldBefore + 1);
      assert.equal(ok(await api.call(admin, 'POST', '/history/check', {})).valid, true);
      assert.equal((await api.call(admin, 'GET', `/incidents/${old.incidentId}`)).status, 200, 'the record still opens');
      assert.equal((await api.call(null, 'GET', `/incidents/public/${old.incidentId}`)).status, 200);
    });
    await check('extra parts are shut until they are switched on, one by one', async () => {
      const paths = { health: '/civic-health/wards', assets: '/assets', predictions: '/forecasts', socio: '/socio/posts', integrations: '/integrations' };
      for (const path of Object.values(paths)) assert.equal((await api.call(admin, 'GET', path)).body.error.code, 'FEATURE_OFF', path);
      const { features } = ok(await set('GET', ''));
      ok(await set('PUT', '/features', { mark: features.mark, features: { health: true, gossip: true } }));
      assert.deepEqual(ok(await api.call(null, 'GET', '/site')).features, { health: true, assets: false, predictions: false, socio: false, integrations: false });
      assert.notEqual((await api.call(null, 'GET', '/civic-health/wards')).body.error?.code, 'FEATURE_OFF');
      assert.equal((await api.call(admin, 'GET', '/assets')).body.error.code, 'FEATURE_OFF');
    });
    await check('errors are grouped, hold nothing personal, and can be marked as seen', async () => {
      assert.equal(plainError('Mail to asha@example.org at https://x.org/a?b=1 for 5f2c290a-8222-450a-b987-3a7ef9318626 or +91 98260 12345'), 'Mail to <email> at <address> for <id> or <number>');
      const name = `Broken ${api.run}`;
      await noteError('api', 'GET /x', new Error(name)); await noteError('api', 'GET /x', new Error(name));
      assert.equal((await api.call(null, 'POST', '/site/problems', { place: '/report?secret=1', message: `TypeError: ${name}` })).status, 204);
      const mine = async () => ok(await set('GET', '/system')).errors.filter((item: { message: string }) => item.message.includes(name));
      const errors = await mine();
      assert.deepEqual(errors.map((item: { source: string; place: string; count: number }) => [item.source, item.place, item.count]).sort(), [['api', 'GET /x', 2], ['web', '/report', 1]]);
      ok(await set('POST', '/system/errors/seen', { fingerprints: errors.map((item: { fingerprint: string }) => item.fingerprint) }));
      assert.equal((await mine()).length, 0);
      await noteError('api', 'GET /x', new Error(name));
      assert.equal((await mine()).length, 1, 'it comes back when it happens again');
      await api.prisma.appError.deleteMany({ where: { message: { contains: api.run } } });
    });
    await check('the city admin hears once a day that background work stopped', async () => {
      await api.prisma.$executeRaw`INSERT INTO service_heartbeats (service,instance,updated_at) VALUES ('worker','test',NOW()-INTERVAL '1 hour') ON CONFLICT (service) DO UPDATE SET updated_at=NOW()-INTERVAL '1 hour'`;
      await Promise.all([tellTrouble(), tellTrouble()]); await tellTrouble();
      assert.equal(await api.prisma.notification.count({ where: { userId: admin.id, type: 'SYSTEM_WORKER' } }), 1);
      assert.equal(await api.prisma.notification.count({ where: { userId: officer.id, type: 'SYSTEM_WORKER' } }), 0);
      await api.prisma.$executeRaw`DELETE FROM service_heartbeats WHERE service='worker'`;
    });
    await check('answers carry the protective headers, and nonsense is refused politely', async () => {
      const base = await api.raw('/site');
      assert.equal(base.headers.get('x-content-type-options'), 'nosniff');
      assert.match(base.headers.get('content-security-policy')!, /default-src 'none'/);
      assert.equal(base.headers.get('x-powered-by'), null);
      const bad = await api.raw('/site/problems', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken' });
      assert.equal(bad.status, 400);
      assert.equal(((await bad.json()) as { error: { code: string } }).error.code, 'BAD_REQUEST');
    });
    void providers;
  } finally {
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nPilot FAILED (${failed})` : '\nPilot passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
