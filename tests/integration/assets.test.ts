import { pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { parseCsv } from '../../services/api/src/services/assets';

/** Module 14: what the city owns, who looks after it, lists from a file that can be taken back, and problems that belong to a thing. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 400)); assert.equal(result.body.error.code, code); };
  const [ward, other] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
  const cityId = ward.zone.cityId, clean = async () => { await api.prisma.$executeRaw`DELETE FROM civic_assets WHERE city_id=${cityId}::uuid`; await api.prisma.$executeRaw`DELETE FROM asset_import_runs WHERE city_id=${cityId}::uuid`; };
  try {
    await clean();
    await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: { assets: true } }, create: { cityId, features: { assets: true } } });
    const spots = await pointsInside(ward.id, ward.boundary, 3), [far] = await pointsInside(other.id, other.boundary, 1);
    const power = await api.prisma.department.findFirstOrThrow({ where: { name: 'Electricity Department' } }), water = await api.prisma.department.findFirstOrThrow({ where: { name: 'Water Works Department' } });
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), neighbour = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: other.zoneId, wardId: other.id });
    const head = await api.user(UserRole.DEPARTMENT_HEAD, { cityId, departmentId: power.id }), worker = await api.user(UserRole.FIELD_WORKER, { cityId, wardId: ward.id }), citizen = await api.user(UserRole.CITIZEN);
    const lamp = { kind: 'STREETLIGHT', code: 'SL-1', name: 'Lamp at the school', latitude: spots[0].lat, longitude: spots[0].lng, condition: 'GOOD', departmentId: power.id, installedAt: '2020-05-01' };
    const read = async (id: string, actor: Actor = admin) => ok(await api.call(actor, 'GET', `/assets/${id}`));
    const list = async (query = '', actor: Actor = admin) => ok(await api.call(actor, 'GET', `/assets?limit=100&${query}`));
    const { id } = ok(await api.call(admin, 'POST', '/assets', lamp), 201);

    await check('a thing gets its ward from its place, and one number per kind', async () => {
      const { asset } = await read(id);
      assert.deepEqual([asset.wardId, asset.department, asset.version], [ward.id, 'Electricity Department', 1]);
      refused(await api.call(admin, 'POST', '/assets', lamp), 409, 'CODE_TAKEN');
      ok(await api.call(admin, 'POST', '/assets', { ...lamp, kind: 'BIN', name: 'Bin at the school', departmentId: null, condition: 'POOR' }), 201);
      refused(await api.call(admin, 'POST', '/assets', { ...lamp, code: 'SL-9', latitude: 28.6, longitude: 77.2 }), 400, 'OUT_OF_SERVICE_AREA');
      refused(await api.call(admin, 'POST', '/assets', { ...lamp, code: 'SL-9', departmentId: crypto.randomUUID() }), 400, 'VALIDATION_ERROR');
      refused(await api.call(admin, 'POST', '/assets', { ...lamp, kind: 'UFO' }), 400, 'VALIDATION_ERROR');
    });
    await check('officials see their area, and only the city changes the list', async () => {
      assert.equal((await list('', officer)).pagination.total, 2);
      assert.equal((await list('', neighbour)).pagination.total, 0);
      assert.deepEqual((await list('', head)).assets.map((item: { code: string; kind: string }) => item.kind), ['STREETLIGHT']);
      assert.equal((await list('condition=POOR')).pagination.total, 1);
      assert.equal((await list('search=school&kind=BIN')).pagination.total, 1);
      refused(await api.call(neighbour, 'GET', `/assets/${id}`), 404, 'NOT_FOUND');
      refused(await api.call(officer, 'POST', '/assets', { ...lamp, code: 'SL-9' }), 403, 'FORBIDDEN');
      for (const actor of [worker, citizen]) assert.equal((await api.call(actor, 'GET', '/assets')).status, 403);
      assert.equal((await api.call(null, 'GET', '/assets')).status, 401);
    });
    await check('changes keep their history, and nobody overwrites another person', async () => {
      ok(await api.call(admin, 'PUT', `/assets/${id}`, { ...lamp, name: 'Lamp at the big school', version: 1 }));
      refused(await api.call(admin, 'PUT', `/assets/${id}`, { ...lamp, version: 1 }), 409, 'CHANGED');
      const event = await api.prisma.adminEvent.findFirstOrThrow({ where: { targetId: id }, orderBy: { sequence: 'desc' } });
      assert.equal(event.action, 'ASSET_CHANGED');
      const work = (body: object, actor: Actor = officer) => api.call(actor, 'POST', `/assets/${id}/maintenance-events`, { kind: 'INSPECTION', notes: 'Looked at the cable', condition: 'BROKEN', ...body });
      ok(await work({}), 201);
      ok(await work({ kind: 'REPAIR', notes: 'Older repair, written later', condition: 'GOOD', on: '2021-01-05' }), 201);
      refused(await work({}, neighbour), 404, 'NOT_FOUND');
      const { asset, work: done } = await read(id);
      assert.deepEqual([asset.condition, done.length, done[0].notes], ['BROKEN', 2, 'Looked at the cable'], 'work of the past does not hide what was found since');
      refused(await api.call(admin, 'POST', `/assets/${id}/retire`, { retired: false, reason: 'Is in use' }), 409, 'INVALID_STATE');
      ok(await api.call(admin, 'POST', `/assets/${id}/retire`, { retired: true, reason: 'Taken down' }));
      assert.equal((await list('kind=STREETLIGHT')).pagination.total, 0);
      assert.equal((await list('kind=STREETLIGHT&retired=true')).pagination.total, 1);
      ok(await api.call(admin, 'POST', `/assets/${id}/retire`, { retired: false, reason: 'Put up again' }));
    });

    await check('a table is read with quotes, semicolons and line breaks', async () => {
      assert.deepEqual(parseCsv('\uFEFFcode;name\r\nA1;"Lamp; ""old"""\r\n\r\nA2;"two\nlines"\r\n'), [{ code: 'A1', name: 'Lamp; "old"' }, { code: 'A2', name: 'two\nlines' }]);
    });
    const csv = ['Code,Type,Name,Lat,Lng,Condition,Department', `SL-1,Lamp,Lamp from the file,${spots[1].lat},${spots[1].lng},,Electricity Department`, `D-1,Drain,"Drain, main road",${spots[2].lat},${spots[2].lng},FAIR,`, `D-1,Drain,Twice,${spots[2].lat},${spots[2].lng},FAIR,`, `X-1,Spaceship,Odd,${spots[2].lat},${spots[2].lng},,`, 'W-1,Water,Delhi pump,28.6,77.2,,', `W-2,Water,No place,,,,`, `W-3,Water,Wrong owner,${spots[2].lat},${spots[2].lng},,Moon Office`].join('\n');
    const upload = (text: string, name = 'assets.csv', actor: Actor = admin) => api.call(actor, 'POST', '/assets/imports', { name, text });
    let run = '';
    await check('a file is looked at first, and mistakes name their line', async () => {
      const before = (await list()).pagination.total, look = ok(await upload(csv), 201);
      run = look.id;
      assert.deepEqual(look.summary, { added: 1, changed: 1, same: 0, wrong: 5 });
      assert.deepEqual(look.problems, [{ line: 4, what: 'twice' }, { line: 5, what: 'kind' }, { line: 6, what: 'outside' }, { line: 7, what: 'place' }, { line: 8, what: 'department' }]);
      assert.equal((await list()).pagination.total, before, 'looking changes nothing');
      refused(await upload('not a file', 'assets.geojson'), 422, 'INVALID_FILE');
      refused(await upload(csv, 'assets.csv', officer), 403, 'FORBIDDEN');
    });
    await check('it is used once, and taking it back restores what was there', async () => {
      const total = (await list()).pagination.total;
      assert.deepEqual(ok(await api.call(admin, 'POST', `/assets/imports/${run}/apply`, {})), { added: 1, changed: 1 });
      refused(await api.call(admin, 'POST', `/assets/imports/${run}/apply`, {}), 409, 'INVALID_STATE');
      const { asset } = await read(id);
      assert.deepEqual([asset.name, asset.condition, asset.departmentId], ['Lamp from the file', 'BROKEN', power.id], 'an empty cell keeps the old value');
      assert.equal(ok(await upload(csv), 201).summary.same, 2);
      assert.deepEqual(ok(await api.call(admin, 'POST', `/assets/imports/${run}/rollback`, {})), { removed: 1, restored: 1, kept: 0 });
      assert.deepEqual([(await read(id)).asset.name, (await list()).pagination.total], ['Lamp at the school' === lamp.name ? 'Lamp at the big school' : '', total]);
      refused(await api.call(admin, 'POST', `/assets/imports/${run}/rollback`, {}), 409, 'INVALID_STATE');
    });
    await check('taking a file back keeps what someone worked on since', async () => {
      const text = JSON.stringify({ type: 'FeatureCollection', features: [{ properties: { id: 'P-1', type: 'park', name: 'Green park' }, geometry: { type: 'Point', coordinates: [spots[2].lng, spots[2].lat] } }, { properties: { id: 'P-2', type: 'garden', name: 'Small park' }, geometry: { type: 'Point', coordinates: [spots[2].lng, spots[2].lat] } }] });
      const look = ok(await upload(text, 'parks.geojson'), 201);
      ok(await api.call(admin, 'POST', `/assets/imports/${look.id}/apply`, {}));
      const park = (await list('search=Green')).assets[0];
      ok(await api.call(officer, 'POST', `/assets/${park.id}/maintenance-events`, { kind: 'CLEANING', notes: 'Cleaned the paths', condition: null }), 201);
      assert.deepEqual(ok(await api.call(admin, 'POST', `/assets/imports/${look.id}/rollback`, {})), { removed: 1, restored: 0, kept: 1 });
    });

    const incident = await api.prisma.incident.create({ data: { publicTrackingId: `CIV-T-${crypto.randomUUID().slice(0, 10)}`, category: 'STREETLIGHT', status: 'ACKNOWLEDGED', priority: 'MEDIUM', latitude: spots[0].lat, longitude: spots[0].lng, cityId, zoneId: ward.zoneId, wardId: ward.id, departmentId: water.id } });
    incidentIds.push(incident.id);
    await check('a problem finds the right thing close to it, and the link is kept in its history', async () => {
      const path = `/incidents/${incident.id}`, look = ok(await api.call(officer, 'GET', `${path}/assets`));
      assert.deepEqual([look.linked.length, look.near[0].id, look.near[0].fits, look.near.some((item: { kind: string }) => item.kind === 'BIN')], [0, id, true, true]);
      for (const actor of [neighbour, worker]) assert.notEqual((await api.call(actor, 'POST', `${path}/asset-links`, { assetId: id })).status, 201);
      ok(await api.call(officer, 'POST', `${path}/asset-links`, { assetId: id }), 201); ok(await api.call(officer, 'POST', `${path}/asset-links`, { assetId: id }), 201);
      const after = ok(await api.call(officer, 'GET', `${path}/assets`));
      assert.equal(after.linked.length, 1);
      assert.equal((await read(id)).problems[0].id, incident.id);
      const seen = await read(id, head);
      assert.deepEqual([seen.problems.length, seen.hiddenProblems], [0, 1], 'a problem of another department is only counted');
      assert.equal((await list('kind=STREETLIGHT')).assets[0].openProblems, 1);
      ok(await api.call(officer, 'DELETE', `${path}/asset-links/${after.linked[0].linkId}`));
      refused(await api.call(officer, 'DELETE', `${path}/asset-links/${after.linked[0].linkId}`), 404, 'NOT_FOUND');
      assert.deepEqual((await api.prisma.auditLog.findMany({ where: { incidentId: incident.id }, orderBy: { chainSequence: 'asc' } })).map((log) => log.eventType), ['ASSET_LINK_CONFIRMED', 'ASSET_LINK_REMOVED']);
      void far;
    });
    await check('the code on a lamp post gives a place and a type, nothing else', async () => {
      const { asset } = ok(await api.call(null, 'GET', `/assets/public/${id}`));
      assert.deepEqual(Object.keys(asset).sort(), ['category', 'code', 'id', 'kind', 'latitude', 'longitude', 'name']);
      assert.equal(asset.category, 'STREETLIGHT');
      ok(await api.call(admin, 'POST', `/assets/${id}/retire`, { retired: true, reason: 'Taken down' }));
      assert.equal((await api.call(null, 'GET', `/assets/public/${id}`)).status, 404);
    });
  } finally {
    await clean();
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nAssets FAILED (${failed})` : '\nAssets passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
