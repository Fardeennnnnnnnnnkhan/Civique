import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { forgetFigures } from '../../services/api/src/services/figures';

/** Module 11: figures that are counted and never invented, and a history that shows when someone touched it. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  try {
    const [ward, small] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
    const cityId = ward.zone.cityId, [spot] = await pointsInside(ward.id, ward.boundary, 1);
    const roads = await api.prisma.department.findFirstOrThrow({ where: { name: 'Public Works Department' } });
    const officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), admin = await api.user(UserRole.CITY_ADMIN, { cityId }), chief = await api.user(UserRole.COMMISSIONER, { cityId });
    const worker = await api.user(UserRole.FIELD_WORKER, { cityId, wardId: ward.id, departmentId: roads.id }), citizen = await api.user(UserRole.CITIZEN);
    await api.prisma.user.update({ where: { id: citizen.id }, data: { displayName: 'Zebra Quibble' } });
    const HOUR = 3_600_000, DAY = 24 * HOUR, midnight = new Date(Math.floor((Date.now() + 5.5 * HOUR) / DAY) * DAY - 5.5 * HOUR);
    /** `ago`: days before last midnight. `hours`: how long the repair took. */
    const make = async (ago: number, data: Partial<Prisma.IncidentUncheckedCreateInput> & { hours?: number } = {}) => {
      const { hours, ...rest } = data, createdAt = new Date(midnight.getTime() - ago * DAY);
      const row = await api.prisma.incident.create({ data: { publicTrackingId: `CIV-T-${crypto.randomUUID().slice(0, 12)}`, category: 'POTHOLE', status: 'ACKNOWLEDGED', priority: 'MEDIUM', priorityScore: 40, latitude: spot.lat, longitude: spot.lng, cityId, zoneId: ward.zoneId, wardId: ward.id, departmentId: roads.id, createdAt, slaDeadline: new Date(createdAt.getTime() + 48 * HOUR), ...(hours ? { status: 'RESOLVED', completedAt: new Date(createdAt.getTime() + hours * HOUR), resolvedAt: new Date(createdAt.getTime() + (hours + 40) * HOUR) } : {}), ...rest } });
      incidentIds.push(row.id);
      return row;
    };
    const mine = async (days = 30, actor: Actor = officer) => ok(await api.call(actor, 'GET', `/incidents/analytics?days=${days}`));

    await check('with too few problems nothing is shown, and nothing is made up', async () => {
      await make(3);
      const { enough, total, slices, types } = await mine();
      assert.deepEqual([enough, total, slices], [false, { reported: null, reports: null, fixed: null, timed: null, onTime: null, medianHours: null }, []]);
      assert.deepEqual([types[0].reported, types[0].fixed], [null, null]);
    });
    await check('reported, fixed, on time and typical time are counted by the written rules', async () => {
      for (const hours of [10, 20, 30, 40]) await make(8, { hours });
      const late = await make(8, { hours: 90, slaBreached: true });
      // Late in the first round, in time in the second: still late.
      const again = await make(8, { hours: 47 });
      await api.prisma.deadlineNotice.create({ data: { incidentId: again.id, round: 1, step: 'DUE' } });
      await make(12, { status: 'REJECTED' }); await make(12, { status: 'DUPLICATE' });
      await make(-0.2); await make(31); await make(5, { reportCount: 6 });
      const { total, slices, period } = await mine();
      assert.deepEqual(total, { reported: 8, reports: 13, fixed: 6, timed: 6, onTime: 4, medianHours: 35 });
      assert.equal(slices.length, 6);
      assert.equal(slices.reduce((sum: number, slice: { reported: number }) => sum + slice.reported, 0), 8);
      assert.equal(period.to, new Date(midnight.getTime() - 1 + 5.5 * HOUR).toISOString().slice(0, 10));
      assert.equal((await mine(90)).total.reported, 9);
      assert.ok(late.id);
    });
    await check('a repair that was confirmed today counts from tomorrow', async () => {
      const before = (await mine()).total.fixed;
      await make(1, { status: 'RESOLVED', completedAt: new Date(), resolvedAt: new Date() });
      const after = (await mine()).total;
      assert.deepEqual([after.fixed, after.reported], [before, 9]);
    });
    await check('officials and the public read the same figures, and a small ward stays hidden', async () => {
      await make(4, { wardId: small.id, zoneId: small.zoneId, hours: 5 });
      forgetFigures();
      const shown = ok(await api.call(null, 'GET', '/incidents/accountability?days=30')), staff = await mine(30, admin);
      for (const part of ['total', 'slices', 'types', 'departments', 'wards', 'period']) assert.deepEqual(shown[part], staff[part], part);
      const groups = Object.fromEntries(shown.wards.map((item: { key: string }) => [item.key, item]));
      assert.deepEqual([groups[ward.id].reported, groups[ward.id].fixed], [9, 6]);
      assert.deepEqual([groups[small.id].reported, groups[small.id].fixed, groups[small.id].medianHours], [null, null, null]);
      assert.ok(!('now' in shown) && !('ai' in shown));
      assert.doesNotMatch(JSON.stringify(shown), /latitude|email|Zebra/i);
      const landing = ok(await api.call(null, 'GET', '/incidents/public/summary'));
      assert.deepEqual([landing.recent.reported, landing.recent.fixed, landing.recent.medianHours], [shown.total.reported, shown.total.fixed, shown.total.medianHours]);
    });
    await check('what is open now is separate, and field workers and citizens get no staff figures', async () => {
      const { now, area } = await mine();
      assert.equal(area.name, ward.name);
      assert.equal(now.open, 4);
      assert.equal(now.levels.MEDIUM, 4);
      assert.equal(now.late, 3);
      for (const actor of [worker, citizen]) assert.equal((await api.call(actor, 'GET', '/incidents/analytics')).status, 403);
    });
    await check('the AI is measured against what a person decided', async () => {
      const set = async (count: number, says: string) => { for (let index = 0; index < count; index += 1) {
        const { id } = await make(2);
        const report = await api.prisma.report.create({ data: { incidentId: id, submitterRef: citizen.id, photoUrl: 'x', title: 'Hole', description: 'A hole', categorySuggested: says, categoryConfirmed: 'POTHOLE', latitude: spot.lat, longitude: spot.lng, consentVersion: 'civique-report-consent-v1', consentedAt: new Date() } });
        await api.prisma.aiAnalysis.create({ data: { reportId: report.id, provider: 'local', model: 'stand-in', promptVersion: '1', schemaVersion: '1', category: says, status: 'COMPLETED', createdAt: new Date(midnight.getTime() - DAY), result: { authenticity: { verdict: 'SUSPICIOUS' } } } });
        await api.prisma.incidentTimelineEvent.create({ data: { incidentId: id, eventType: 'CLASSIFICATION_ACCEPTED', actorRole: 'WARD_OFFICER', correlationId: crypto.randomUUID() } });
      } };
      await set(3, 'POTHOLE');
      assert.equal((await mine()).ai.agreed, null);
      await set(3, 'GARBAGE');
      assert.deepEqual((await mine()).ai, { answered: 6, decided: 6, agreed: 3, doubted: 6 });
    });
    await check('the files hold the same figures', async () => {
      const file = await api.call(null, 'GET', '/incidents/accountability?days=30&format=csv');
      assert.equal(file.status, 200);
      assert.match(file.body, /"Group","Name","Reported"/);
      assert.match(file.body, new RegExp(`"Ward","${small.name}","fewer than 5","",""`));
    });

    /* The history */
    const read = async (query = '', actor: Actor = admin) => ok(await api.call(actor, 'GET', `/history?limit=50&${query}`));
    const verify = async (actor: Actor = admin) => ok(await api.call(actor, 'POST', '/history/check', {}));
    const data = new FormData();
    data.set('image', await photo(), 'photo.jpg');
    for (const [key, value] of Object.entries({ title: 'Broken lamp', description: 'My name is Zebra, house 12.', category: 'STREETLIGHT', latitude: String(spot.lat), longitude: String(spot.lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
    const sent = ok(await api.call(citizen, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
    incidentIds.push(sent.incidentId);
    ok({ ...(await api.call(officer, 'POST', `/incidents/${sent.incidentId}/confirm-classification`, { category: 'POTHOLE', reason: `Clearly a hole ${api.run}` })), body: { data: {} } });
    // Adding officials is the super admin's until it is given to a role.
    await api.prisma.roleRight.create({ data: { role: 'CITY_ADMIN', rightKey: 'people.invite', allowed: true } });
    const invited = ok(await api.call(admin, 'POST', '/users', { email: `m11-${api.run}@example.org`, name: `Asha ${api.run}`, role: 'WARD_OFFICER', cityId, wardId: ward.id }), 201).userId;
    await check('one list for problems, people and settings, without who reported', async () => {
      const { publicTrackingId } = await api.prisma.incident.findUniqueOrThrow({ where: { id: sent.incidentId } });
      const own = await read(`search=${publicTrackingId}`), events = own.entries.map((entry: { event: string }) => entry.event);
      assert.ok(events.includes('INCIDENT_CREATED') && events.includes('CLASSIFICATION_CONFIRMED'));
      const typed = own.entries.find((entry: { event: string }) => entry.event === 'CLASSIFICATION_CONFIRMED'), made = own.entries.find((entry: { event: string }) => entry.event === 'INCIDENT_CREATED');
      assert.deepEqual([typed.who.role, typed.facts.category, typed.facts.previousCategory, typed.reason, typed.about.name], ['WARD_OFFICER', 'POTHOLE', 'STREETLIGHT', `Clearly a hole ${api.run}`, publicTrackingId]);
      assert.deepEqual(made.who, { type: 'citizen', name: null, role: null });
      assert.doesNotMatch(JSON.stringify(own), /Zebra|house 12|citizen-/);
      assert.equal((await read('search=Zebra')).pagination.total, 0);
      const person = await read(`search=${encodeURIComponent(`Asha ${api.run}`)}&kind=people`);
      assert.deepEqual(person.entries.map((entry: { event: string; about: { name: string }; facts: { role: string } }) => [entry.event, entry.about.name, entry.facts.role]), [['ACCOUNT_CREATED', `Asha ${api.run}`, 'WARD_OFFICER']]);
      assert.equal((await read(`search=${encodeURIComponent(`hole ${api.run}`)}`)).pagination.total, 1);
      for (const kind of ['incident', 'people', 'settings', 'automatic']) assert.ok((await read(`kind=${kind}`)).entries.every((entry: { kind: string }) => entry.kind === kind), kind);
      const all = await read('page=1'), next = await read('page=2'), ids = new Set([...all.entries, ...next.entries].map((entry: { id: string }) => entry.id));
      assert.equal(ids.size, all.entries.length + next.entries.length, 'no entry twice');
    });
    await check('settings changes read as before and after', async () => {
      const { rules: { mark, ...rules } } = ok(await api.call(admin, 'GET', '/settings'));
      const change = async (hours: number, seen: string) => ok(await api.call(admin, 'PUT', '/settings/rules', { ...rules, mark: seen, warningHours: hours }));
      await change(rules.warningHours === 8 ? 4 : 8, mark);
      const [entry] = (await read('kind=settings')).entries;
      assert.deepEqual([entry.event, entry.changes], ['DEADLINE_RULES_SAVED', [{ group: 'rule', key: 'warningHours', part: null, from: rules.warningHours, to: rules.warningHours === 8 ? 4 : 8 }]]);
      await change(rules.warningHours, ok(await api.call(admin, 'GET', '/settings')).rules.mark);
    });
    await check('only a commissioner and a city admin read the history, and nobody writes it', async () => {
      assert.ok((await read('', chief)).pagination.total > 0);
      for (const actor of [officer, worker, citizen]) for (const [method, path] of [['GET', '/history'], ['GET', '/history/export'], ['POST', '/history/check']]) assert.equal((await api.call(actor, method, path, method === 'POST' ? {} : undefined)).status, 403);
      assert.equal((await api.call(null, 'GET', '/history')).status, 401);
      assert.equal((await api.call(admin, 'GET', '/history?kind=gossip')).status, 400);
      for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await api.call(admin, method, `/history/${crypto.randomUUID()}`, {})).status, 404);
      const file = await api.call(admin, 'GET', `/history/export?search=${encodeURIComponent(`hole ${api.run}`)}`);
      assert.match(file.body, new RegExp(`"CLASSIFICATION_CONFIRMED".*"Clearly a hole ${api.run}"`));
      assert.equal(file.body.trim().split('\r\n').length, 2);
    });
    await check('a changed, a removed and a cut-off entry are all found', async () => {
      const whole = await verify();
      assert.equal(whole.valid, true, JSON.stringify(whole.firstFailure));
      const logs = await api.prisma.auditLog.findMany({ where: { incidentId: sent.incidentId }, orderBy: { chainSequence: 'asc' } }), log = logs.at(-1)!, first = logs[0];
      await api.prisma.auditLog.update({ where: { id: first.id }, data: { metadata: { ...(first.metadata as object), category: 'GARBAGE' } } });
      const changed = await verify();
      assert.deepEqual([changed.valid, changed.firstFailure.entry.id], [false, first.id]);
      await api.prisma.auditLog.update({ where: { id: first.id }, data: { metadata: first.metadata! } });
      await api.prisma.auditLog.delete({ where: { id: log.id } });
      const cut = await verify();
      assert.deepEqual([cut.valid, cut.firstFailure.about], [false, (await api.prisma.incident.findUniqueOrThrow({ where: { id: sent.incidentId } })).publicTrackingId]);
      await api.prisma.auditLog.create({ data: { ...log, metadata: log.metadata! } });
      const newest = await api.prisma.adminEvent.findFirstOrThrow({ orderBy: { sequence: 'desc' } });
      await api.prisma.adminEvent.delete({ where: { id: newest.id } });
      assert.deepEqual([(await verify()).valid, (await verify()).firstFailure], [false, { entry: null, about: null, elsewhere: false }]);
      await api.prisma.adminEvent.create({ data: { ...newest, details: newest.details! } });
      assert.equal((await verify()).valid, true);
    });
    await api.prisma.user.deleteMany({ where: { id: invited } });
    await api.prisma.roleRight.deleteMany({});
  } finally {
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nFigures FAILED (${failed})` : '\nFigures passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
