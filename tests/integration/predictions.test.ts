import { pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { fillObserved, makeForecast } from '../../services/api/src/services/forecasts';

/** Module 15: a prediction that was tested against the past, and keeps quiet when it knows nothing. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const [ward, other] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
  const cityId = ward.zone.cityId, clean = () => api.prisma.$executeRaw`DELETE FROM forecast_runs WHERE city_id=${cityId}::uuid`;
  // Only what this suite writes may count, so other problems of the test city step aside for a moment.
  const others = (await api.prisma.incident.findMany({ where: { cityId }, select: { id: true } })).map((row) => row.id);
  try {
    await clean();
    await api.prisma.incident.updateMany({ where: { id: { in: others } }, data: { cityId: null } });
    await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: { predictions: true, assets: true } }, create: { cityId, features: { predictions: true, assets: true } } });
    const [spot] = await pointsInside(ward.id, ward.boundary, 1), DAY = 86_400_000;
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), worker = await api.user(UserRole.FIELD_WORKER, { cityId, wardId: ward.id });
    /** `week` 0 is the newest whole week. */
    const make = async (week: number, count: number, wardId = ward.id, category = 'POTHOLE') => { const rows = Array.from({ length: count }, () => ({ id: crypto.randomUUID(), publicTrackingId: `CIV-T-${crypto.randomUUID().slice(0, 12)}`, category, status: 'ACKNOWLEDGED' as const, priority: 'MEDIUM' as const, latitude: spot.lat, longitude: spot.lng, cityId, wardId, createdAt: new Date(Date.now() - (week * 7 + 4) * DAY) })); await api.prisma.incident.createMany({ data: rows }); incidentIds.push(...rows.map((row) => row.id)); };
    const read = async (actor: Actor = admin) => ok(await api.call(actor, 'GET', '/forecasts'));

    await check('with little history it says so and shows no number', async () => {
      await make(0, 5);
      const data = await read();
      assert.deepEqual([data.ready, data.enough, data.total, data.city, data.wards], [false, false, 5, null, []]);
    });
    await check('it is made once a day, also when two ask at the same moment', async () => {
      const [first, second] = await Promise.all([makeForecast(cityId), makeForecast(cityId)]);
      assert.equal(first, second);
      await clean();
    });
    await check('a steady climb is predicted worse than by repeating last week, so it keeps quiet', async () => {
      for (let week = 0; week < 12; week += 1) await make(week, 24 - week * 2 - (week === 0 ? 5 : 0));
      const data = await read();
      assert.deepEqual([data.ready, data.enough, data.check.passed], [false, true, false]);
      assert.ok(data.check.error > data.check.plainError);
      await api.prisma.incident.deleteMany({ where: { id: { in: incidentIds } } }); incidentIds.length = 0; await clean();
    });
    await check('counts that jump around are predicted, with a range and the last week beside it', async () => {
      for (let week = 0; week < 12; week += 1) { await make(week, week % 2 ? 9 : 3); await make(week, week % 2 ? 1 : 4, other.id, 'GARBAGE'); }
      const data = await read();
      assert.equal(data.ready, true, JSON.stringify(data.check));
      const mine = data.wards.find((line: { key: string }) => line.key === ward.id);
      assert.equal(mine.last, 3);
      assert.ok(mine.expected >= 5 && mine.expected <= 7 && mine.low < mine.expected && mine.high > mine.expected);
      assert.deepEqual(data.types.map((line: { key: string }) => line.key), ['POTHOLE', 'GARBAGE']);
      assert.ok(data.check.inRange / data.check.ranges >= 0.6, JSON.stringify(data.check));
      assert.equal(data.city.expected >= mine.expected, true);
    });
    await check('an official sees the own wards, and field workers and guests nothing', async () => {
      assert.deepEqual((await read(officer)).wards.map((line: { key: string }) => line.key), [ward.id]);
      assert.equal((await api.call(worker, 'GET', '/forecasts')).status, 403);
      assert.equal((await api.call(null, 'GET', '/forecasts')).status, 401);
    });
    await check('what really came is written beside old predictions', async () => {
      const lastWeek = new Date(Date.now() - 7 * DAY), id = await makeForecast(cityId, lastWeek);
      assert.ok(await fillObserved(cityId) > 0);
      const [cell] = await api.prisma.$queryRaw<Array<{ came: number }>>`SELECT observed_count came FROM forecast_cells WHERE run_id=${id}::uuid AND ward_id=${ward.id}::uuid`;
      assert.equal(cell.came, 3);
      assert.equal((await read()).past[0].came, 7);
      assert.equal(await fillObserved(cityId), 0);
    });
    await check('officials can say whether it helped, once a day each', async () => {
      const { id } = await read(officer), say = (feedback: string) => api.call(officer, 'POST', `/forecasts/${id}/feedback`, { feedback });
      ok(await say('USEFUL'), 201); ok(await say('NOT_USEFUL'), 201);
      assert.equal((await say('PERFECT')).status, 400);
      const [{ count }] = await api.prisma.$queryRaw<Array<{ count: number }>>`SELECT count(*)::int count FROM operator_forecast_feedback WHERE run_id=${id}::uuid`;
      assert.equal(count, 1);
      assert.equal((await read(officer)).feedback, 'NOT_USEFUL');
      assert.equal((await api.call(officer, 'POST', `/forecasts/${crypto.randomUUID()}/feedback`, { feedback: 'USEFUL' })).status, 404);
    });
    await check('a prediction changes no problem', async () => {
      assert.equal(await api.prisma.auditLog.count({ where: { incidentId: { in: incidentIds } } }), 0);
      assert.equal(await api.prisma.incident.count({ where: { id: { in: incidentIds }, priority: { not: 'MEDIUM' } } }), 0);
    });
  } finally {
    await clean();
    await api.prisma.incident.updateMany({ where: { id: { in: others } }, data: { cityId } });
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nPredictions FAILED (${failed})` : '\nPredictions passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
