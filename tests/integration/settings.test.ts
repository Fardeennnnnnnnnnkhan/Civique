import { photo, pointsInside, providers, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { rulesFor } from '../../services/api/src/services/deadlines';

/** Module 10: settings that really change how the next report is handled, and can be followed and undone. */
async function main() {
  const api = await startApi();
  const pool = createPool();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); assert.equal(result.body.error.code, code); };
  try {
    await api.prisma.user.updateMany({ where: { email: { startsWith: 'demo.' } }, data: { active: false } });
    const [ward, next] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
    const cityId = ward.zone.cityId, spots = await pointsInside(ward.id, ward.boundary, 6);
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), chief = await api.user(UserRole.COMMISSIONER, { cityId }), citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), neighbour = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: next.zoneId, wardId: next.id });
    const set = (method: string, path: string, body?: Record<string, unknown>, actor: Actor = admin) => api.call(actor, method, `/settings${path}`, body);
    const all = async () => ok(await set('GET', ''));
    const last = () => api.prisma.adminEvent.findFirstOrThrow({ where: { actorId: admin.id }, orderBy: { sequence: 'desc' } });
    const report = async (spot: number, category = 'POTHOLE') => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: `Report ${spot}`, description: 'A real problem beside the gate.', category, latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
      const result = await api.call(citizen, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() });
      if (result.status === 201) incidentIds.push(result.body.data.incidentId);
      return result;
    };
    const row = (id: string) => api.prisma.incident.findUniqueOrThrow({ where: { id } });
    const deliver = async () => { for (let count = 0; count < 400 && await processOneOutboxEvent(pool); count += 1); };
    const start = await all();
    const department = (name: string) => start.departments.find((item: { name: string }) => item.name.startsWith(name)).id as string;

    await check('only the city admin opens or changes the settings', async () => {
      for (const actor of [chief, officer, citizen]) { assert.equal((await set('GET', '', undefined, actor)).status, 403); assert.equal((await set('POST', '/wards/undo', {}, actor)).status, 403); }
      assert.equal((await api.call(null, 'GET', '/settings')).status, 401);
      assert.equal((await api.call(null, 'POST', '/settings/wards/check', { file: {} })).status, 401);
    });
    await check('a type that is off cannot be reported or suggested, and stays off', async () => {
      const types = Object.fromEntries(start.types.types.map(({ key, ...rest }: { key: string }) => [key, rest]));
      ok(await set('PUT', '/types', { mark: start.types.mark, types: { ...types, GARBAGE: { active: false, aiSuggests: true }, SEWAGE: { active: true, aiSuggests: false }, OTHER: { active: false, aiSuggests: true } } }));
      assert.equal((await report(5, 'GARBAGE')).status, 400);
      assert.equal((await report(5, 'GARBAGE')).status, 400);
      const { categories } = (await api.call(null, 'GET', '/routing/categories')).body;
      const keys = categories.map((item: { key: string }) => item.key);
      assert.ok(!keys.includes('GARBAGE') && keys.includes('OTHER') && keys.includes('SEWAGE'));
      const suggest = async (category: string) => { providers.classify = () => ({ success: true, category, confidence: 0.95, engine: 'groq', decision: 'ACCEPT' }); const data = new FormData(); data.set('image', await photo(), 'photo.jpg'); return ok(await api.call(citizen, 'POST', '/reports/classify-draft', data)).category; };
      assert.deepEqual([await suggest('GARBAGE'), await suggest('SEWAGE'), await suggest('POTHOLE')], [null, null, 'POTHOLE']);
      providers.classify = null;
      const event = await last();
      assert.equal(event.action, 'TYPES_SAVED');
      assert.deepEqual(Object.keys(event.details as object).sort(), ['GARBAGE', 'SEWAGE']);
      refused(await set('PUT', '/types', { mark: start.types.mark, types }), 409, 'CHANGED');
      ok(await set('PUT', '/types', { mark: (await all()).types.mark, types }));
    });
    await check('the usual department and a ward exception decide where the next report goes', async () => {
      const { mark } = start.routing;
      ok(await set('PUT', '/routing', { mark, usual: { POTHOLE: department('Sanitation') } }));
      const first = ok(await report(0), 201);
      assert.equal((await row(first.incidentId)).departmentId, department('Sanitation'));
      ok(await set('POST', '/routing/exceptions', { type: 'POTHOLE', wardId: ward.id, departmentId: department('Electricity') }), 201);
      ok(await set('POST', '/routing/exceptions', { type: 'POTHOLE', wardId: ward.id, departmentId: department('Water') }), 201);
      const { exceptions } = (await all()).routing;
      assert.deepEqual(exceptions.map((item: { departmentId: string }) => item.departmentId), [department('Water')]);
      assert.equal((await row(ok(await report(1), 201).incidentId)).departmentId, department('Water'));
      ok(await set('DELETE', `/routing/exceptions/${exceptions[0].id}`));
      refused(await set('DELETE', `/routing/exceptions/${exceptions[0].id}`), 404, 'NOT_FOUND');
      refused(await set('PUT', '/routing', { mark: (await all()).routing.mark, usual: { POTHOLE: crypto.randomUUID() } }), 400, 'VALIDATION_ERROR');
      ok(await set('PUT', '/routing', { mark: (await all()).routing.mark, usual: { POTHOLE: start.routing.usual.POTHOLE } }));
      assert.deepEqual((await all()).routing.usual, start.routing.usual);
    });
    await check('new deadline rules count for new reports, and open problems keep theirs', async () => {
      const works = start.routing.usual.POTHOLE as string;
      const old = await row(incidentIds[0]);
      const { mark, ...rules } = (await all()).rules;
      refused(await set('PUT', '/rules', { ...rules, mark, zoneLateHours: 24, cityLateHours: 24 }), 400, 'VALIDATION_ERROR');
      assert.equal((await set('PUT', '/rules', { ...rules, mark, hours: { ...rules.hours, [works]: 721 } })).status, 400);
      assert.equal((await set('PUT', '/rules', { ...rules, mark, holidays: ['2027-02-30'] })).status, 400);
      ok(await set('PUT', '/rules', { ...rules, mark, hours: { ...rules.hours, [works]: 10 }, warningHours: 8, zoneLateHours: 12, cityLateHours: 36, stopOnDaysOff: false, holidays: ['2027-01-26', '2027-01-26'] }));
      const now = await rulesFor(api.prisma, cityId);
      assert.deepEqual([now.warningHours, now.zoneLateHours, now.cityLateHours, now.stopOnDaysOff, now.holidays], [8, 12, 36, false, ['2027-01-26']]);
      const fresh = await row(ok(await report(2), 201).incidentId);
      assert.equal(fresh.slaDeadline!.getTime() - fresh.createdAt.getTime(), 10 * 3_600_000);
      assert.equal((await row(incidentIds[0])).slaDeadline!.getTime(), old.slaDeadline!.getTime());
      const event = await last();
      assert.deepEqual((event.details as Prisma.JsonObject).warningHours, { from: rules.warningHours, to: 8 });
      ok(await set('PUT', '/rules', { ...rules, mark: (await all()).rules.mark }));
    });
    await check('what the city switches off is not sent, and three things always are', async () => {
      const { mark, ...alerts } = (await all()).alerts;
      const off = { app: false, email: false };
      ok(await set('PUT', '/alerts', { mark, staff: { ...alerts.staff, newReport: off, deadline: off }, citizens: { received: off, started: off, fixed: off } }));
      const saved = (await all()).alerts;
      assert.deepEqual([saved.staff.newReport, saved.staff.deadline.app, saved.citizens.received.app, saved.citizens.fixed], [off, true, true, { app: true, email: true }]);
      await deliver();
      const before = await api.prisma.notification.count({ where: { userId: officer.id, type: 'REPORT_RECEIVED' } });
      const sent = ok(await report(3), 201);
      await deliver();
      assert.equal(await api.prisma.notification.count({ where: { userId: officer.id, type: 'REPORT_RECEIVED' } }), before);
      assert.equal(await api.prisma.notification.count({ where: { userId: citizen.id, incidentId: sent.incidentId, type: 'REPORT_RECEIVED' } }), 1);
      ok(await set('PUT', '/alerts', { mark: saved.mark, ...alerts }));
    });
    await check('departments can be added and renamed, once per name', async () => {
      const name = `Parks ${api.run}`;
      const { id } = ok(await set('POST', '/departments', { name }), 201);
      refused(await set('POST', '/departments', { name: name.toUpperCase() }), 409, 'NAME_TAKEN');
      ok(await set('PATCH', `/departments/${id}`, { name: `${name} and trees` }));
      assert.ok((await all()).departments.some((item: { name: string; crew: number; heads: string[] }) => item.name === `${name} and trees` && item.crew === 0 && !item.heads.length));
      await api.prisma.department.delete({ where: { id } });
    });
    await check('the area list says which wards have nobody', async () => {
      const { wards } = (await all()).areas, mine = wards.find((item: { id: string }) => item.id === ward.id);
      assert.equal(mine.officers.length, 1);
      assert.ok(wards.some((item: { officers: string[] }) => !item.officers.length));
    });

    // The new map swaps the borders of two wards, so every problem in one belongs to the other afterwards.
    const wards = await api.prisma.ward.findMany({ where: { active: true, zone: { cityId } }, include: { zone: true } });
    const fileOf = (list: typeof wards, borders: (item: (typeof wards)[number]) => unknown = (item) => item.boundary) => ({ type: 'FeatureCollection', features: list.map((item) => ({ type: 'Feature', properties: { sourcewardcode: item.sourceCode, ward_lgd_name: item.name, zone: item.zone.name }, geometry: borders(item) })) });
    const swapped = fileOf(wards, (item) => (item.id === ward.id ? next.boundary : item.id === next.id ? ward.boundary : item.boundary));
    await check('a ward map is checked before it is used, and a bad file changes nothing', async () => {
      refused(await set('POST', '/wards/check', { file: { hello: 1 } }), 422, 'INVALID_FILE');
      const broken = fileOf(wards); (broken.features[0].properties as Record<string, unknown>).sourcewardcode = '';
      const answer = await set('POST', '/wards/check', { file: broken });
      refused(answer, 422, 'INVALID_FILE');
      assert.deepEqual(answer.body.error.details, ['Shape 1 has no number']);
      const same = ok(await set('POST', '/wards/check', { file: fileOf(wards) }));
      assert.deepEqual([same.same, same.moved, same.added, same.removed, same.uncovered, same.problems], [wards.length, [], [], [], 0, 0]);
      refused(await set('POST', '/wards/replace', { file: fileOf(wards), name: 'same.geojson', checksum: same.checksum }), 409, 'INVALID_STATE');
      const fewer = ok(await set('POST', '/wards/check', { file: fileOf(wards.filter((item) => item.id !== next.id)) }));
      assert.deepEqual(fewer.removed, [next.name]);
      assert.ok(fewer.uncovered > 0);
      assert.equal(fewer.officers, 1);
    });
    await check('a new map moves the open problems, tells their officers, and can be undone', async () => {
      const look = ok(await set('POST', '/wards/check', { file: swapped })), open = incidentIds.length;
      assert.deepEqual([look.moved.sort(), look.problems], [[ward.name, next.name].sort(), open]);
      refused(await set('POST', '/wards/replace', { file: fileOf(wards), name: 'other.geojson', checksum: look.checksum }), 409, 'CHANGED');
      assert.equal(ok(await set('POST', '/wards/replace', { file: swapped, name: 'indore-2027.geojson', checksum: look.checksum })).problems, open);
      const moved = await row(incidentIds[0]);
      assert.deepEqual([moved.wardId, moved.zoneId, moved.triageOwnerId], [next.id, next.zoneId, neighbour.id]);
      await deliver();
      assert.equal(await api.prisma.notification.count({ where: { userId: neighbour.id, type: 'WARD_CHANGED' } }), open);
      assert.equal(await api.prisma.notification.count({ where: { userId: citizen.id, type: 'WARD_CHANGED' } }), 0);
      assert.equal((await api.call(null, 'GET', `/geography/resolve?lat=${spots[0].lat}&lng=${spots[0].lng}`)).body.data.wardId, next.id);
      const map = (await all()).areas.map;
      assert.deepEqual([map.file, map.mayUndo], ['indore-2027.geojson', true]);
      ok(await set('POST', '/wards/undo', {}));
      const back = (await all()).areas;
      assert.deepEqual([back.map.file, back.map.mayUndo, back.maps.length], [start.areas.map.file, false, Math.min(10, start.areas.maps.length + 1)]);
      assert.deepEqual([(await row(incidentIds[0])).wardId, (await row(incidentIds[0])).triageOwnerId], [ward.id, officer.id]);
      assert.equal((await api.call(null, 'GET', `/geography/resolve?lat=${spots[0].lat}&lng=${spots[0].lng}`)).body.data.wardId, ward.id);
      refused(await set('POST', '/wards/undo', {}), 409, 'INVALID_STATE');
    });
    await check('a removed ward and swapped names go and come back', async () => {
      const names = fileOf(wards.filter((item) => item.id !== next.id));
      const [a, b] = names.features.map((item) => item.properties as { ward_lgd_name: string; zone: string });
      [a.ward_lgd_name, b.ward_lgd_name] = [b.ward_lgd_name, a.ward_lgd_name]; b.zone = a.zone;
      const look = ok(await set('POST', '/wards/check', { file: names }));
      assert.equal(look.renamed.length, 2);
      ok(await set('POST', '/wards/replace', { file: names, name: 'fewer.geojson', checksum: look.checksum }));
      assert.equal((await api.prisma.ward.findUniqueOrThrow({ where: { id: next.id } })).active, false);
      assert.equal((await api.call(null, 'GET', '/geography/wards')).body.data.wards.length, wards.length - 1);
      ok(await set('POST', '/wards/undo', {}));
      const after = await api.prisma.ward.findMany({ where: { active: true, zone: { cityId } }, select: { id: true, name: true, zoneId: true } });
      const plain = (list: Array<{ id: string; name: string; zoneId: string }>) => list.map(({ id, name, zoneId }) => `${id} ${name} ${zoneId}`).sort();
      assert.deepEqual(plain(after), plain(wards));
    });
    await check('the system page says what it saw, and stopped emails can start again', async () => {
      const state = ok(await set('GET', '/system'));
      assert.equal(state.parts.database.state, 'good');
      assert.equal(state.parts.ai.state, 'trouble');
      const stopped = await api.prisma.job.create({ data: { type: 'ACCOUNT_EMAIL', status: 'DEAD_LETTER', attempts: 5, idempotencyKey: `m10-${api.run}`, payload: { template: 'NONE' } } });
      assert.equal(ok(await set('GET', '/system')).failedMessages, state.failedMessages + 1);
      assert.ok(ok(await set('POST', '/system/retry', {})).count >= 1);
      assert.deepEqual((({ status, attempts }) => [status, attempts])(await api.prisma.job.findUniqueOrThrow({ where: { id: stopped.id } })), ['QUEUED', 0]);
      await api.prisma.job.delete({ where: { id: stopped.id } });
    });
  } finally {
    await pool.end();
    await api.prisma.user.updateMany({ where: { email: { startsWith: 'demo.' } }, data: { active: true } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nSettings FAILED (${failed})` : '\nSettings passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
