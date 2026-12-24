import { photo, pointsInside, providers, startApi, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { forgetFigures } from '../../services/api/src/services/figures';
import { UserRole } from '@prisma/client';
import { io } from 'socket.io-client';

/** Module 4: what anyone may read holds no identity, words, photo or exact place, and nothing an official has not checked. */
const SUMMARY = ['id', 'trackingId', 'category', 'status', 'priority', 'latitude', 'longitude', 'locationPrecision', 'ward', 'reportCount', 'createdAt', 'stage', 'updatedAt'];
const DETAIL = [...SUMMARY, 'resolvedAt', 'resolutionAvailable', 'lastUpdatedAt', 'steps', 'fixedBy'];
const EVENT = SUMMARY.filter((key) => !['stage', 'updatedAt'].includes(key));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.body; };
  const { initSocket } = await import('../../services/api/src/utils/socket');
  const live = http.createServer();
  const sockets = initSocket(live);
  await new Promise<void>((resolve) => live.listen(0, '127.0.0.1', resolve));
  const client = io(`http://127.0.0.1:${(live.address() as AddressInfo).port}`, { transports: ['websocket'] });
  try {
    const [ward, elsewhere] = await api.prisma.ward.findMany({ where: { users: { none: {} } }, orderBy: { id: 'asc' }, take: 2 });
    const places = (await pointsInside(ward.id, ward.boundary, 3)).map((at) => ({ lat: at.lat + 0.000237, lng: at.lng + 0.000318 }));
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, { wardId: ward.id });
    const neighbour = await api.user(UserRole.WARD_OFFICER, { wardId: elsewhere.id });
    const heard: any[] = [];
    client.on('incident:created', (event) => heard.push(event));
    client.on('incident:updated', (event) => heard.push(event));
    if (!client.connected) await new Promise<void>((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });

    const send = async (actor: typeof citizen | null, at: { lat: number; lng: number }, change: Record<string, string> = {}) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ description: 'Zebra-striped barrier fell over near the gate.', landmark: 'Opposite Lantern Bakery', citizenName: 'Quibble Person', citizenPhone: '9000012345', category: 'POTHOLE', latitude: String(at.lat), longitude: String(at.lng), consentVersion: 'civique-report-consent-v1', ...(actor ? {} : { contactEmail: 'quibble@example.invalid' }), ...change })) data.set(key, value);
      const { data: receipt } = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(receipt.incidentId);
      return receipt;
    };
    const list = async (actor: typeof citizen | null = null, query = '') => {
      const all: any[] = [];
      let cursor = '';
      do {
        const body = ok(await api.call(actor, 'GET', `/incidents?limit=100${query}${cursor && `&cursor=${cursor}`}`));
        all.push(...body.incidents);
        cursor = body.pagination.nextCursor ?? '';
      } while (cursor);
      return all;
    };
    const events = async () => {
      const all: any[] = [];
      let after = '0', more = true;
      while (more) {
        const body = ok(await api.call(null, 'GET', `/incidents/public/events?afterSequence=${after}`));
        all.push(...body.events); after = body.latestSequence; more = body.hasMore;
      }
      return all;
    };
    const resumed = () => new Promise<any[]>((resolve) => client.emit('realtime:resume', '0', (answer: any) => resolve(answer.events)));
    const one = (id: string, actor: typeof citizen | null = null) => api.call(actor, 'GET', `/incidents/public/${id}`);
    const seenAnywhere = async (id: string) => ({
      list: (await list()).some((row) => row.id === id), page: (await one(id)).status === 200, status: (await list(null, `&status=${(await api.prisma.incident.findUniqueOrThrow({ where: { id } })).status}`)).some((row) => row.id === id),
      events: (await events()).some((event) => event.entityId === id), resumed: (await resumed()).some((event) => event.entityId === id), live: heard.some((event) => event.entityId === id),
    });
    const nowhere = { list: false, page: false, status: false, events: false, resumed: false, live: false };

    const guest = await send(null, places[0]);
    const mine = await send(citizen, places[1]);
    await wait(500);

    await check('a guest report stays off every public answer until an official has checked it', async () => {
      assert.deepEqual(await seenAnywhere(guest.incidentId), nowhere);
      await api.prisma.incident.update({ where: { id: guest.incidentId }, data: { status: 'ESCALATED', slaBreached: true } });
      assert.deepEqual(await seenAnywhere(guest.incidentId), nowhere, 'being late does not make it checked');
      await api.prisma.incident.update({ where: { id: guest.incidentId }, data: { status: 'AI_REVIEW', slaBreached: false } });
    });
    await check('officials of that ward still see it on their map, others do not', async () => {
      assert.ok((await list(officer)).some((row) => row.id === guest.incidentId));
      assert.equal((await one(guest.incidentId, officer)).status, 200);
      assert.ok(!(await list(neighbour)).some((row) => row.id === guest.incidentId));
      assert.equal((await one(guest.incidentId, neighbour)).status, 404);
      assert.equal((await one(guest.incidentId, citizen)).status, 404);
    });
    await check('a report from an account is public at once, also live', async () => {
      const seen = await seenAnywhere(mine.incidentId);
      assert.deepEqual({ ...seen, resumed: true }, { list: true, page: true, status: true, events: true, resumed: true, live: true });
    });
    await check('once an official accepts the guest report, it is public', async () => {
      ok(await api.call(officer, 'POST', `/incidents/${guest.incidentId}/confirm-classification`, { category: 'POTHOLE', reason: 'Checked the photo and the place.' }));
      assert.ok((await list()).some((row) => row.id === guest.incidentId));
      const { incident } = ok(await one(guest.incidentId)).data;
      assert.equal(incident.stage, 'accepted');
      assert.equal(ok(await api.call(null, 'POST', '/reports/track', { trackingNumber: guest.trackingId, secretCode: guest.secretCode })).data.report.stage, 'accepted', 'the map and the report agree');
    });

    await check('public answers hold only the agreed fields, and none of what the person sent', async () => {
      const rows = (await list()).filter((row) => incidentIds.includes(row.id)), details = await Promise.all(incidentIds.map(async (id) => ok(await one(id)).data.incident));
      const stored = (await events()).filter((event) => incidentIds.includes(event.entityId));
      for (const row of rows) assert.deepEqual(Object.keys(row).sort(), [...SUMMARY].sort());
      for (const row of details) { assert.deepEqual(Object.keys(row).sort(), [...DETAIL].sort()); for (const step of row.steps) assert.deepEqual(Object.keys(step).sort(), ['at', 'key', 'state']); }
      for (const event of [...stored, ...heard]) assert.deepEqual(Object.keys(event.payload).sort(), [...EVENT].sort());
      assert.ok(rows.length === 2 && stored.length && heard.length);
      const photos = await api.prisma.report.findMany({ where: { incidentId: { in: incidentIds } }, select: { photoUrl: true, submitterRef: true, id: true } });
      const text = JSON.stringify([rows, details, stored, heard, ok(await api.call(null, 'GET', '/incidents/public/summary')), ok(await api.call(null, 'GET', '/incidents?cluster=true')).clusters]).toLowerCase();
      const secrets = ['zebra', 'lantern', 'quibble', '9000012345', 'example.invalid', 'citizen-', 'ward_officer', citizen.id, officer.id, guest.secretCode, 'storage', 'reports/', 'webp', 'confidence', ...photos.flatMap((item) => [item.photoUrl, item.id]), ...places.flatMap((at) => [at.lat.toFixed(4), at.lng.toFixed(4)])];
      for (const secret of secrets) assert.ok(!text.includes(String(secret).toLowerCase()), `leaks ${secret}`);
    });
    await check('asking for smaller and smaller map windows does not give the exact place', async () => {
      const at = places[1], id = mine.incidentId, row = (await list()).find((item) => item.id === id);
      const inside = async (lat: number, lng: number, half: number) => (await list(null, `&bbox=${lng - half},${lat - half},${lng + half},${lat + half}`)).some((item) => item.id === id);
      assert.ok(await inside(row.latitude, row.longitude, 0.00001), 'it is found at its public place');
      assert.ok(!(await inside(at.lat, at.lng, 0.00001)), 'and not at its exact place');
    });
    await check('distances to nearby problems are measured from the public place', async () => {
      const { getDistanceInMeters } = await import('../../services/api/src/utils/duplicate');
      const row = (await list()).find((item) => item.id === mine.incidentId);
      for (const [north, east] of [[0, 0], [0.0002, 0], [0.0004, 0.0003], [-0.0003, 0.0005], [0.0007, -0.0004], [-0.0008, 0]]) {
        const latitude = places[1].lat + north, longitude = places[1].lng + east, distance = getDistanceInMeters(latitude, longitude, row.latitude, row.longitude);
        const found = ok(await api.call(null, 'POST', '/reports/nearby', { category: 'POTHOLE', latitude, longitude })).data.incidents.find((item: any) => item.id === row.id);
        assert.equal(found?.withinMeters, distance <= 100 ? Math.max(50, Math.ceil(distance / 50) * 50) : undefined);
      }
    });
    await check('any problem that was offered can be joined', async () => {
      const row = (await list()).find((item) => item.id === mine.incidentId);
      // On the far side of the public place: close to it, and up to 180 m from the exact one.
      const at = { lat: row.latitude + Math.sign(row.latitude - places[1].lat) * 0.0007, lng: row.longitude };
      const offered = ok(await api.call(null, 'POST', '/reports/nearby', { category: 'POTHOLE', latitude: at.lat, longitude: at.lng })).data.incidents.some((item: any) => item.id === row.id);
      assert.ok(offered);
      assert.equal((await send(null, at, { duplicateIncidentId: row.id })).incidentId, row.id);
      assert.equal(ok(await one(row.id)).data.incident.reportCount, 2);
    });
    await check('a problem closed without a repair leaves every public answer', async () => {
      ok(await api.call(officer, 'POST', `/incidents/${guest.incidentId}/transition`, { to: 'REJECTED', reason: 'Not a public road.', idempotencyKey: crypto.randomUUID() }));
      assert.deepEqual({ ...(await seenAnywhere(guest.incidentId)), live: false }, nowhere);
    });
    await check('bad questions get a clear refusal', async () => {
      for (const path of ['?cursor=x', '?status=NOPE', '?bbox=1,2,3', '?bbox=1,2,1,2']) assert.equal((await api.call(null, 'GET', `/incidents${path}`)).status, 400, path);
      assert.equal((await one('not-an-id')).status, 404);
    });
    await check('landing figures are counted, and hidden when there are too few', async () => {
      const read = async () => { forgetFigures(); return ok(await api.call(null, 'GET', '/incidents/public/summary')).data; };
      const before = await read(), figures = async () => ok(await api.call(null, 'GET', '/incidents/accountability?days=30')).data.total;
      assert.equal(before.open, (await list()).filter((row) => row.stage !== 'fixed').length);
      if ((await figures()).medianHours === null) assert.equal(before.recent, null);
      const base = await api.prisma.incident.findUniqueOrThrow({ where: { id: mine.incidentId } });
      for (let index = 0; index < 5; index += 1) incidentIds.push((await api.prisma.incident.create({ data: { publicTrackingId: `CIV-T-${crypto.randomUUID().slice(0, 8)}`, category: 'POTHOLE', status: 'RESOLVED', priority: 'LOW', latitude: base.latitude, longitude: base.longitude, wardId: base.wardId, zoneId: base.zoneId, cityId: base.cityId, createdAt: new Date(Date.now() - 5 * 86_400_000), resolvedAt: new Date(Date.now() - 3 * 86_400_000) } })).id);
      const after = await read();
      assert.equal(after.recent.fixed, (await figures()).fixed);
      assert.ok(after.recent.fixed >= 5 && after.recent.reported >= 5 && after.recent.medianHours >= 1);
      assert.equal(after.open, before.open);
    });
  } finally {
    client.close();
    await new Promise<void>((resolve) => { void sockets.close(() => resolve()); });
    providers.classify = null;
    await api.prisma.$executeRaw`DELETE FROM realtime_events WHERE entity_id=ANY(${incidentIds}::uuid[])`;
    await api.stop(incidentIds);
  }
  if (failed) { console.log(`\nPublic site FAILED (${failed})`); process.exitCode = 1; } else console.log('\nPublic site passed');
}

void main().then(() => process.exit());
