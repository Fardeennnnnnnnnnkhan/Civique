import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';

/** Module 18: a second city is prepared, opened, and never sees or changes anything of the first. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0, second = '';
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 400)); assert.equal(result.body.error.code, code); };
  const ward = await api.prisma.ward.findFirstOrThrow({ where: { active: true, users: { none: {} }, incidents: { none: {} }, zone: { city: { active: true } } }, orderBy: { id: 'desc' }, include: { zone: true } });
  const first = ward.zone.cityId, name = `Newtown ${api.run}`, slug = `newtown-${api.run}`;
  const firstName = (await api.prisma.city.findUniqueOrThrow({ where: { id: first } })).name;
  // Two squares far away from the first city.
  const square = (west: number, number: string, wardName: string) => ({ type: 'Feature', properties: { ward_no: number, ward_lgd_name: wardName, zone: 'East' }, geometry: { type: 'Polygon', coordinates: [[[west, 24], [west + 0.05, 24], [west + 0.05, 24.05], [west, 24.05], [west, 24]]] } });
  const file = { type: 'FeatureCollection', features: [square(80, '1', 'Lake'), square(80.05, '2', 'Hill')] }, spot = { lat: 24.02, lng: 80.02 };
  const report = (at: { lat: number; lng: number }, actor: Actor | null) => (async () => {
    const data = new FormData(); data.set('image', await photo(), 'photo.jpg');
    for (const [key, value] of Object.entries({ description: 'A hole in the road', category: 'POTHOLE', latitude: String(at.lat), longitude: String(at.lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
    return api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() });
  })();
  try {
    const root = await api.user(UserRole.SUPER_ADMIN), admin = await api.user(UserRole.CITY_ADMIN, { cityId: first }), citizen = await api.user(UserRole.CITIZEN);
    const call = (actor: Actor | null, method: string, path: string, body?: Record<string, unknown>, headers?: Record<string, string>) => api.call(actor, method, path, body, headers);
    const here = { cookie: '' }, find = async () => ok(await call(root, 'GET', '/tenants')).cities.find((city: { id: string }) => city.id === second);
    let boss: Actor, officer: Actor, own = '', theirs = '';

    await check('only the super admin adds a city, and it starts closed with what it still needs', async () => {
      assert.equal((await call(admin, 'POST', '/tenants', { name, slug })).status, 403);
      assert.equal((await call(admin, 'GET', '/tenants')).status, 403);
      refused(await call(root, 'POST', '/tenants', { name: firstName.toUpperCase(), slug }), 409, 'NAME_TAKEN');
      assert.equal((await call(root, 'POST', '/tenants', { name, slug: 'Not good!' })).status, 400);
      second = ok(await call(root, 'POST', '/tenants', { name, slug, copyFrom: first }), 201).id;
      const city = await find();
      assert.deepEqual([city.active, city.working, city.missing], [false, true, ['WARDS', 'ADMIN']]);
      refused(await call(root, 'PATCH', `/tenants/${second}/lifecycle`, { active: true, reason: 'Ready to go' }), 409, 'NOT_READY');
    });
    await check('nobody outside sees it before it opens', async () => {
      assert.equal((await call(null, 'GET', `/tenants/public/${slug}`)).status, 404);
      assert.ok(!ok(await call(null, 'GET', '/site')).cities.some((city: { id: string }) => city.id === second));
      refused(await call(null, 'POST', '/site/city', { cityId: second }), 404, 'NOT_FOUND');
      assert.ok(!JSON.stringify(ok(await call(null, 'GET', '/geography/cities'))).includes(second));
    });
    await check('it gets its own map, departments and people while it is closed', async () => {
      const own = ok(await call(root, 'GET', '/settings'));
      assert.equal(own.city.id, second);
      assert.ok(own.departments.length > 0);
      assert.ok(Object.values(own.routing.usual).every((id) => id === null || own.departments.some((item: { id: string }) => item.id === id)), 'its own departments');
      const look = ok(await call(root, 'POST', '/settings/wards/check', { file }));
      assert.equal(look.added.length, 2);
      ok(await call(root, 'POST', '/settings/wards/replace', { file, name: 'newtown.geojson', checksum: look.checksum }));
      assert.equal(ok(await call(root, 'GET', '/settings')).areas.map.mayUndo, false, 'the first map replaced nothing');
      refused(await report(spot, citizen), 422, 'GEOGRAPHY_OUT_OF_BOUNDS');
      const lake = await api.prisma.ward.findFirstOrThrow({ where: { name: 'Lake', zone: { cityId: second } } });
      boss = await api.user(UserRole.CITY_ADMIN, { cityId: second }); officer = await api.user(UserRole.WARD_OFFICER, { cityId: second, zoneId: lake.zoneId, wardId: lake.id });
      assert.equal(ok(await call(boss, 'GET', '/settings')).city.id, second);
      assert.equal(ok(await call(boss, 'GET', '/geography/wards')).wards.length, 2);
      assert.deepEqual((await find()).missing, []);
    });
    await check('after it opens, a report finds its way by its place alone', async () => {
      ok(await call(root, 'PATCH', `/tenants/${second}/lifecycle`, { active: true, reason: 'Agreement signed' }));
      theirs = ok(await report(spot, citizen), 201).incidentId; incidentIds.push(theirs);
      const [at] = await pointsInside(ward.id, ward.boundary, 1);
      own = ok(await report(at, citizen), 201).incidentId; incidentIds.push(own);
      const [a, b] = await Promise.all([theirs, own].map((id) => api.prisma.incident.findUniqueOrThrow({ where: { id } })));
      assert.deepEqual([a.cityId, a.triageOwnerId, b.cityId], [second, officer.id, first]);
      ok(await call(officer, 'POST', `/incidents/${theirs}/confirm-classification`, { category: 'POTHOLE', reason: 'Seen in the photo' })); ok(await call(officer, 'POST', `/incidents/${theirs}/acknowledge`)); ok(await call(officer, 'POST', `/incidents/${theirs}/route`, { reason: 'Road department' }));
      const { departmentId } = await api.prisma.incident.findUniqueOrThrow({ where: { id: theirs } });
      assert.equal((await api.prisma.department.findUniqueOrThrow({ where: { id: departmentId! } })).cityId, second);
    });
    await check('a visitor chooses a city, and map, figures and list follow', async () => {
      const answer = await api.raw('/site/city', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug }) });
      assert.equal(answer.status, 200);
      here.cookie = answer.headers.get('set-cookie')!.split(';')[0];
      const seen = async (headers: Record<string, string>) => { const [site, wards, list, figures] = await Promise.all(['/site', '/geography/wards', '/incidents?limit=100', '/incidents/accountability?days=30'].map((path) => call(null, 'GET', path, undefined, headers))); return { city: site.body.data.city, wards: wards.body.data.wards.length, ids: list.body.incidents.map((item: { id: string }) => item.id), figures: figures.body.data.city }; };
      const there = await seen(here), usual = await seen({});
      assert.deepEqual([there.city, there.wards, there.figures, there.ids], [name, 2, name, [theirs]]);
      assert.deepEqual([usual.city, usual.figures, usual.ids.includes(theirs), usual.ids.includes(own)], [firstName, firstName, false, true]);
      assert.equal(ok(await call(null, 'GET', `/tenants/public/${slug}`)).city, name);
      assert.equal((await call(null, 'GET', '/site', undefined, { cookie: 'civique_city=nonsense' })).body.data.city, firstName);
    });
    await check('officials never reach into the other city', async () => {
      const pages = ['/incidents?limit=100', '/incidents/admin-queue', '/incidents/admin-queue/export', '/incidents/overview', '/incidents/admin-metrics', '/incidents/analytics?days=30', '/users/directory', '/users/workers', '/users/roles', '/history', '/history/export', '/reviews', '/sla/deadlines', '/sla/deadlines/history', '/settings', '/geography/datasets', '/notifications'];
      for (const [actor, foreign] of [[boss, [own, first, admin.id, ward.id]], [admin, [theirs, second, boss.id, officer.id]]] as const) for (const path of pages) {
        const answer = await call(actor, 'GET', path), text = JSON.stringify(answer.body);
        assert.equal(answer.status, 200, `${path} ${text.slice(0, 200)}`);
        for (const id of foreign) assert.ok(!text.includes(id), `${path} shows ${id}`);
      }
      for (const [actor, id] of [[boss, own], [officer, own], [admin, theirs]] as const) {
        for (const path of ['acknowledge', 'route', 'transition', 'assign-worker']) { const { status } = await call(actor, 'POST', `/incidents/${id}/${path}`, { reason: 'Reaching over', to: 'REJECTED', workerId: officer.id, category: 'POTHOLE', idempotencyKey: crypto.randomUUID() }); assert.ok(status === 403 || status === 404, `${path} answered ${status}`); }
for (const path of ['', '/audit/export', '/audit/integrity', '/priority-explanation', '/repair-check', '/verification', '/assets']) { const { status } = await call(actor, 'GET', `/incidents/${id}${path}`); assert.ok(status === 403 || status === 404, `${path} answered ${status}`); }
      }
      // A city named in the address does not help either.
      assert.equal(ok(await call(admin, 'GET', `/settings?cityId=${second}`)).city.id, first);
      assert.equal((await call(admin, 'GET', '/site', undefined, here)).body.data.city, firstName);
      const people = await call(boss, 'POST', '/users/invitations', { email: `x-${api.run}@example.invalid`, name: 'X', role: 'WARD_OFFICER', cityId: first, wardId: ward.id });
      assert.ok(people.status >= 400, JSON.stringify(people.body));
    });
    await check('a rule without a city never sends a problem to a department elsewhere', async () => {
      const { previewRouting } = await import('../../services/api/src/services/routing');
      const category = await api.prisma.category.findUniqueOrThrow({ where: { key: 'POTHOLE' } }), foreign = await api.prisma.department.findFirstOrThrow({ where: { cityId: first } });
      const rule = await api.prisma.routingRule.create({ data: { categoryId: category.id, departmentId: foreign.id, priority: 9999 } });
      try { assert.equal((await previewRouting(api.prisma, { category: 'POTHOLE', cityId: second })).department?.cityId, second); } finally { await api.prisma.routingRule.delete({ where: { id: rule.id } }); }
    });
    await check('extra parts are switched for each city alone, and shared types only by the super admin', async () => {
      const settings = ok(await call(boss, 'GET', '/settings'));
      ok(await call(boss, 'PUT', '/settings/features', { mark: settings.features.mark, features: { health: true } }));
      assert.equal((await call(null, 'GET', '/civic-health/wards', undefined, here)).status, 200);
      const { featuresOf } = await import('../../services/api/src/services/site');
      const saved = await api.prisma.citySettings.findUnique({ where: { cityId: first } });
      assert.equal((await call(null, 'GET', '/civic-health/wards')).status, featuresOf(saved?.features).health ? 200 : 404);
      const types = ok(await call(boss, 'GET', '/settings')).types;
      assert.equal((await call(boss, 'PUT', '/settings/types', { mark: types.mark, types: { GARBAGE: { active: false, aiSuggests: false } } })).status, 403);
    });
    await check('the super admin moves between cities, renames one, and closes it', async () => {
      ok(await call(root, 'PUT', '/tenants/working', { cityId: first }));
      assert.equal(ok(await call(root, 'GET', '/settings')).city.id, first);
      ok(await call(root, 'PATCH', `/tenants/${second}`, { name: `${name} City`, nameHi: 'नया शहर', slug }));
      const renamed = ok(await call(null, 'GET', '/site', undefined, here));
      assert.deepEqual([renamed.city, renamed.cityHi], [`${name} City`, 'नया शहर']);
      assert.equal((await call(admin, 'PATCH', `/tenants/${second}/lifecycle`, { active: false, reason: 'Not my city' })).status, 403);
      ok(await call(root, 'PATCH', `/tenants/${second}/lifecycle`, { active: false, reason: 'The pilot ended' }));
      refused(await report(spot, citizen), 422, 'GEOGRAPHY_OUT_OF_BOUNDS');
      assert.equal((await call(null, 'GET', `/incidents/public/${theirs}`)).status, 404);
      assert.equal(ok(await call(null, 'GET', '/site', undefined, here)).city, firstName);
      assert.equal((await call(officer, 'GET', `/incidents/${theirs}`)).status, 200, 'open work goes on');
      const open = await api.prisma.city.count({ where: { active: true } });
      if (open === 1) refused(await call(root, 'PATCH', `/tenants/${first}/lifecycle`, { active: false, reason: 'Closing it all' }), 409, 'LAST_CITY');
      const actions = (await api.prisma.adminEvent.findMany({ where: { targetId: second }, orderBy: { sequence: 'asc' } })).map((event) => event.action);
      assert.deepEqual(actions, ['CITY_ADDED', 'CITY_OPENED', 'CITY_RENAMED', 'CITY_CLOSED']);
    });
    await check('a changed entry of another city is noticed, without showing it', async () => {
      const event = await api.prisma.adminEvent.findFirstOrThrow({ where: { targetId: second } }), look = async (actor: Actor) => ok(await call(actor, 'POST', '/history/check', {}));
      assert.equal((await look(admin)).valid, true);
      await api.prisma.adminEvent.update({ where: { id: event.id }, data: { reason: 'Changed by hand' } });
      const { valid, firstFailure } = await look(admin);
      assert.deepEqual([valid, firstFailure], [false, { entry: null, about: null, elsewhere: true }]);
      assert.equal((await look(root)).firstFailure.entry.id, event.id);
      await api.prisma.adminEvent.update({ where: { id: event.id }, data: { reason: event.reason } });
    });
  } finally {
    // The city stays, closed: its entries in the sealed history name it, so it can never be deleted.
    if (second) { await api.prisma.citySettings.deleteMany({ where: { cityId: second } }); await api.prisma.city.update({ where: { id: second }, data: { active: false } }); }
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nCities FAILED (${failed})` : '\nCities passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
