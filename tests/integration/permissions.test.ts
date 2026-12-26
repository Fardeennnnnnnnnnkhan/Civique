import { photo, pointsInside, startApi, type Actor } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UserRole } from '@prisma/client';

/**
 * Every address of the API, asked by every role with nothing in it. The addresses come from the server itself, so a
 * new one fails here until someone decided who may use it. Letters in permissions.json: who gets past the door.
 * Run with WRITE_PERMISSIONS=true to write the table again, and read the difference before you keep it.
 */
const FILE = path.join(__dirname, 'permissions.json');
const ROLES = [['G', null], ['C', UserRole.CITIZEN], ['F', UserRole.FIELD_WORKER], ['W', UserRole.WARD_OFFICER], ['D', UserRole.DEPARTMENT_HEAD], ['Z', UserRole.ZONAL_OFFICER], ['M', UserRole.COMMISSIONER], ['A', UserRole.CITY_ADMIN], ['S', UserRole.SUPER_ADMIN]] as const;
type Layer = { route?: { path: string; methods: Record<string, boolean> }; name: string; regexp: RegExp; handle: { stack?: Layer[] } };

async function main() {
  const api = await startApi();
  const { default: app } = await import('../../services/api/src/app');
  const found = new Set<string>();
  const walk = (stack: Layer[], prefix: string) => { for (const layer of stack) {
    if (layer.route) for (const one of [layer.route.path].flat()) for (const method of Object.keys(layer.route.methods)) found.add(`${method.toUpperCase()} ${prefix}${one === '/' ? '' : one}`);
    else if (layer.handle.stack) walk(layer.handle.stack, prefix + layer.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\\-/g, '-').replace('(?:/)?', ''));
  } };
  walk((app as unknown as { _router: { stack: Layer[] } })._router.stack, '');
  const routes = [...found].filter((route) => route.includes(' /api/v1/')).sort();
  const ward = await api.prisma.ward.findFirstOrThrow({ where: { active: true, zone: { city: { active: true } } }, orderBy: { id: 'desc' }, include: { zone: true } }), cityId = ward.zone.cityId;
  const department = await api.prisma.department.findFirstOrThrow({ where: { cityId } });
  const on = { health: true, assets: true, predictions: true, socio: true, integrations: true };
  await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: on }, create: { cityId, features: on } });
  const place = { cityId, zoneId: ward.zoneId, wardId: ward.id, departmentId: department.id };
  const incidentIds: string[] = [];
  const table: Record<string, string> = {}, broken: string[] = [];
  try {
    const ask = async (route: string, actor: Actor | null) => {
      const [method, pattern] = route.split(' ');
      const url = pattern.replace(/:[a-zA-Z]+\(([a-zA-Z]+)\|[^)]*\)/g, '$1').replace(/:[a-zA-Z]+(\((?:[^()]|\([^)]*\))*\))?/g, '00000000-0000-4000-8000-000000000000').replace('/api/v1', '');
      const response = await api.raw(url, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(actor ? { authorization: `Bearer ${actor.token}` } : {}) }, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
      const { status } = response, body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
      if (status >= 500 && status !== 503) broken.push(`${route} ${actor ? 'signed in' : 'guest'}: ${status} ${JSON.stringify(body).slice(0, 160)}`);
      return { status, code: body?.error?.code };
    };
    for (const route of routes) {
      let who = '';
      // A fresh person each time a role is destroyed or signed out by the address itself.
      const answers = await Promise.all(ROLES.map(async ([letter, role]) => {
        const actor = role && await api.user(role, role === UserRole.CITIZEN || role === UserRole.SUPER_ADMIN ? {} : place);
        const { status, code } = await ask(route, actor);
        return status === 401 && !role ? '' : (status === 401 || status === 403) && !['EMAIL_NOT_VERIFIED', 'WEBHOOK_SIGNATURE_INVALID'].includes(code ?? '') ? '' : letter;
      }));
      who = answers.join('');
      table[route.replace('/api/v1', '')] = who;
    }
    assert.deepEqual(broken, [], 'an address broke');
    if (process.env.WRITE_PERMISSIONS === 'true') { fs.writeFileSync(FILE, `{\n${Object.entries(table).map(([route, who]) => `  ${JSON.stringify(route)}: ${JSON.stringify(who)}`).join(',\n')}\n}\n`); console.log(`Wrote ${routes.length} addresses.`); }
    const wanted = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Record<string, string>;
    const wrong = [...new Set([...Object.keys(wanted), ...Object.keys(table)])].filter((route) => wanted[route] !== table[route]).map((route) => `${route}: expected ${wanted[route] ?? 'no such address'}, got ${table[route] ?? 'no such address'}`);
    assert.deepEqual(wrong, []);

    // The role is not enough: a real problem, and everybody who has nothing to do with it.
    const [spot] = await pointsInside(ward.id, ward.boundary, 1), other = await api.prisma.ward.findFirstOrThrow({ where: { active: true, zoneId: { not: ward.zoneId }, zone: { cityId } }, include: { zone: true } });
    const elsewhere = await api.prisma.department.findFirstOrThrow({ where: { cityId, id: { not: department.id } } });
    // One ward officer looks after one problem. Those from the first half leave, so this one gets it.
    await api.prisma.user.updateMany({ where: { role: UserRole.WARD_OFFICER, wardId: ward.id }, data: { active: false } });
    const officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id });
    const owner = await api.user(UserRole.CITIZEN), form = new FormData();
    form.set('image', await photo(), 'photo.jpg');
    for (const [key, value] of Object.entries({ description: 'A hole in the road', category: 'POTHOLE', latitude: String(spot.lat), longitude: String(spot.lng), consentVersion: 'civique-report-consent-v1' })) form.set(key, value);
    const sent = await api.call(owner, 'POST', '/reports', form, { 'idempotency-key': crypto.randomUUID() });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const { incidentId, reportId } = sent.body.data; incidentIds.push(incidentId);
    const strangers: Array<[string, Actor]> = [
      ['another citizen', await api.user(UserRole.CITIZEN)], ['a field worker without this job', await api.user(UserRole.FIELD_WORKER, place)], ['the officer of another ward', await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: other.zoneId, wardId: other.id })],
      ['the officer of another zone', await api.user(UserRole.ZONAL_OFFICER, { cityId, zoneId: other.zoneId })], ['the head of another department', await api.user(UserRole.DEPARTMENT_HEAD, { cityId, departmentId: elsewhere.id })], ['an official without any area', await api.user(UserRole.WARD_OFFICER)],
    ];
    const worker = await api.user(UserRole.FIELD_WORKER, place), key = () => crypto.randomUUID(), reason = 'I have nothing to do with it';
    const acts: Array<[string, string, Record<string, unknown>?]> = [
      ['GET', ''], ['GET', '/audit/export'], ['GET', '/audit/integrity'], ['GET', '/priority-explanation'], ['GET', '/repair-check'], ['GET', '/verification'], ['GET', '/assets'],
      ['POST', '/confirm-classification', { category: 'GARBAGE', reason }], ['POST', '/acknowledge', {}], ['POST', '/route', { reason }], ['POST', '/assign-worker', { workerId: worker.id, reason, idempotencyKey: key() }], ['POST', '/transition', { to: 'REJECTED', reason, idempotencyKey: key() }],
      ['POST', '/priority-override', { level: 'CRITICAL', reason, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }], ['POST', '/deadline/pause', { reason, until: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) }], ['POST', '/hold', { reason: 'MATERIALS', need: reason, idempotencyKey: key() }], ['POST', '/start', {}],
      ['POST', '/verification-review', { outcome: 'APPROVE', reason }], ['POST', '/administrative-close', { reason }], ['POST', '/confirm-resolution', { action: 'CONFIRM', idempotencyKey: key() }], ['POST', '/appeal', { reason }],
    ];
    const state = async () => JSON.stringify([await api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } }), await api.prisma.auditLog.count({ where: { incidentId } })]), before = await state(), reached: string[] = [];
    for (const [name, actor] of [...strangers, ['a guest', null] as [string, Actor | null]]) {
      for (const [method, end, body] of acts) { const { status } = await api.call(actor, method, `/incidents/${incidentId}${end}`, body); if (![401, 403, 404].includes(status)) reached.push(`${name}: ${method} ${end || '/'} answered ${status}`); }
      const own = await api.call(actor, 'GET', `/reports/${reportId}`); if (![401, 403, 404].includes(own.status)) reached.push(`${name}: read the report (${own.status})`);
    }
    assert.deepEqual(reached, []);
    assert.equal(await state(), before, 'nothing changed');
    assert.equal((await api.call(officer, 'POST', `/incidents/${incidentId}/confirm-classification`, { category: 'POTHOLE', reason: 'Seen in the photo' })).status, 200, 'the right officer gets through');
    assert.equal((await api.call(owner, 'GET', `/reports/${reportId}`)).status, 200);
    console.log(`Permissions passed: ${routes.length} addresses, ${ROLES.length} kinds of visitors.`);
  } finally {
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
