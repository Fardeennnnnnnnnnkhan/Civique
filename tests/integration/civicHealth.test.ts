import { pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { forgetHealth, keepHealth } from '../../services/api/src/services/civicHealth';

/** Module 13: one honest number per ward, made of things that were counted. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const [ward, quiet] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
  const cityId = ward.zone.cityId, clean = () => api.prisma.$executeRaw`DELETE FROM civic_health_snapshots WHERE city_id=${cityId}::uuid`;
  const policies = await api.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM civic_health_policies WHERE city_id=${cityId}::uuid AND active`;
  try {
    await clean();
    await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: { health: true } }, create: { cityId, features: { health: true } } });
    const [spot] = await pointsInside(ward.id, ward.boundary, 1), HOUR = 3_600_000, DAY = 24 * HOUR;
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, wardId: ward.id });
    const make = async (data: Partial<Prisma.IncidentUncheckedCreateInput> & { hours?: number; by?: UserRole; again?: boolean } = {}) => {
      const { hours, by, again, ...rest } = data, createdAt = new Date(Date.now() - 12 * DAY), done = hours && new Date(createdAt.getTime() + hours * HOUR);
      const { id } = await api.prisma.incident.create({ data: { publicTrackingId: `CIV-T-${crypto.randomUUID().slice(0, 12)}`, category: 'POTHOLE', status: done ? 'RESOLVED' : 'ACKNOWLEDGED', priority: 'MEDIUM', latitude: spot.lat, longitude: spot.lng, cityId, zoneId: ward.zoneId, wardId: ward.id, createdAt, slaDeadline: new Date(createdAt.getTime() + 48 * HOUR), ...(done ? { completedAt: done, resolvedAt: new Date(done.getTime() + HOUR) } : { slaDeadline: new Date(Date.now() + DAY) }), ...rest } });
      incidentIds.push(id);
      const event = (eventType: string, actorRole: UserRole) => api.prisma.incidentTimelineEvent.create({ data: { incidentId: id, eventType, actorRole, correlationId: crypto.randomUUID(), createdAt: new Date(Date.now() - 5 * DAY) } });
      if (again) await event('CITIZEN_DISPUTED', 'CITIZEN');
      if (done && by) await event('CITIZEN_CONFIRMED', by);
      return id;
    };
    const wards = async (actor: Actor | null = null) => { forgetHealth(); return ok(await api.call(actor, 'GET', '/civic-health/wards')); };
    const mine = async () => (await wards()).wards.find((item: { id: string }) => item.id === ward.id);

    await check('a ward with few problems has no score', async () => {
      for (let index = 0; index < 4; index += 1) await make({ hours: 24, by: 'CITIZEN' });
      const found = await mine();
      assert.deepEqual([found.score, found.reported, Object.values(found.parts).every((part) => part === null)], [null, null, true]);
    });
    await check('the parts are counted, and a closing without an answer is no confirmation', async () => {
      await make({ hours: 24, by: 'WARD_OFFICER' }); await make({ hours: 24, again: true, by: 'CITIZEN' }); await make({ hours: 24, slaBreached: true });
      await make(); await make({ priority: 'CRITICAL' }); await make({ status: 'REJECTED' });
      const { score, level, reported, parts } = await mine();
      assert.equal(reported, 9);
      assert.deepEqual(parts, { unresolvedBurden: 78, slaCompliance: 86, resolutionQuality: 100, severityRisk: 89, recurrence: 86, citizenConfirmation: 71 });
      assert.deepEqual([score, level], [86, 'good']);
    });
    await check('everyone may read it, without anything about a person, and only while it is switched on', async () => {
      const text = JSON.stringify(await wards());
      assert.doesNotMatch(text, /latitude|email|CIV-/);
      const one = ok(await api.call(null, 'GET', `/civic-health/wards/${ward.id}`));
      assert.deepEqual([one.ward.id, one.history], [ward.id, []]);
      assert.equal((await api.call(null, 'GET', `/civic-health/wards/${crypto.randomUUID()}`)).status, 404);
      await api.prisma.citySettings.update({ where: { cityId }, data: { features: {} } });
      assert.equal((await api.call(null, 'GET', '/civic-health/wards')).status, 404);
      assert.equal(await keepHealth(), 0);
      await api.prisma.citySettings.update({ where: { cityId }, data: { features: { health: true } } });
    });
    await check('each day is written down once', async () => {
      const [first, second] = await Promise.all([keepHealth(), keepHealth()]);
      assert.ok(first + second >= 85);
      assert.equal(await keepHealth(), 0);
      await api.prisma.$executeRaw`INSERT INTO civic_health_snapshots (city_id,ward_id,policy_id,snapshot_date,source_watermark,score,confidence,completeness,suppressed,components,explanation) SELECT city_id,ward_id,policy_id,snapshot_date-1,source_watermark,50,confidence,completeness,false,components,explanation FROM civic_health_snapshots WHERE ward_id=${ward.id}::uuid`;
      const { history } = ok(await api.call(null, 'GET', `/civic-health/wards/${ward.id}`));
      assert.deepEqual(history.map((point: { score: number }) => point.score), [50, 86]);
      assert.deepEqual(ok(await api.call(null, 'GET', `/civic-health/wards/${quiet.id}`)).history, []);
    });
    await check('only the city admin changes what counts, after seeing the effect', async () => {
      const { policy, weights } = ok(await api.call(admin, 'GET', '/civic-health/weights')), only = { unresolvedBurden: 0.5, slaCompliance: 0.5, resolutionQuality: 0, severityRisk: 0, recurrence: 0, citizenConfirmation: 0 };
      for (const [method, path] of [['GET', '/civic-health/weights'], ['PUT', '/civic-health/weights'], ['POST', '/civic-health/weights/preview']]) assert.equal((await api.call(officer, method, path, method === 'GET' ? undefined : { policy, weights: only })).status, 403);
      const effect = ok(await api.call(admin, 'POST', '/civic-health/weights/preview', { weights: only })).wards.find((item: { id: string }) => item.id === ward.id);
      assert.deepEqual([effect.before, effect.after], [86, 82]);
      assert.equal((await mine()).score, 86, 'looking changes nothing');
      for (const bad of [{ ...only, slaCompliance: 0.4 }, { unresolvedBurden: 1 }, { ...only, luck: 0 }]) assert.equal((await api.call(admin, 'PUT', '/civic-health/weights', { policy, weights: bad })).status, 400);
      ok(await api.call(admin, 'PUT', '/civic-health/weights', { policy, weights: only }));
      assert.equal((await mine()).score, 82);
      assert.equal((await api.call(admin, 'PUT', '/civic-health/weights', { policy, weights })).status, 409, 'someone else saved first');
      const event = await api.prisma.adminEvent.findFirstOrThrow({ where: { actorId: admin.id }, orderBy: { sequence: 'desc' } });
      assert.deepEqual([event.action, (event.details as Prisma.JsonObject).unresolvedBurden], ['HEALTH_WEIGHTS_SAVED', { from: 20, to: 50 }]);
    });
  } finally {
    await clean();
    await api.prisma.$executeRaw`DELETE FROM civic_health_policies WHERE city_id=${cityId}::uuid AND created_by IS NOT NULL`;
    for (const { id } of policies) await api.prisma.$executeRaw`UPDATE civic_health_policies SET active=true WHERE id=${id}::uuid`;
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nCivic health FAILED (${failed})` : '\nCivic health passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
