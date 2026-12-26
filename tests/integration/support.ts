import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { UserRole } from '@prisma/client';

// These suites write real rows, so they refuse to start anywhere but the disposable database.
const databaseName = new URL(process.env.DATABASE_URL || 'postgresql://localhost/unset').pathname.slice(1);
if (!/^civique_test(_[a-z0-9]+)?$/.test(databaseName)) throw new Error(`Refusing to run against "${databaseName}". Use: node scripts/test-db.mjs run <command>`);

/** In-memory storage bucket and ML service. Any other outside host is an error, never a live call. */
export const providers = {
  objects: new Map<string, { body: Buffer; mime: string }>(),
  /** Receives what the ML service would receive. */
  classify: null as null | ((form: FormData) => Record<string, unknown> | Promise<Record<string, unknown>>),
  places: null as null | (() => Record<string, unknown>),
  verify: null as null | (() => Record<string, unknown>),
};
type FetchInput = Parameters<typeof fetch>[0];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: FetchInput, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === '127.0.0.1') return realFetch(input, init);
  if (url.hostname === 'storage.invalid') {
    const key = decodeURIComponent(url.pathname).replace(/^\/storage\/v1\/object\/(authenticated\/)?report-images\/?/, '');
    if (url.pathname.includes('/object/sign/')) return Response.json({ signedURL: `${url.pathname.replace('/storage/v1', '')}?token=stub` });
    if (request.method === 'POST') {
      let body = Buffer.from(await request.clone().arrayBuffer());
      let mime = request.headers.get('content-type') || 'application/octet-stream';
      if (mime.startsWith('multipart/form-data')) {
        const file = [...(await request.formData()).values()].find((value) => typeof value !== 'string') as unknown as Blob;
        body = Buffer.from(await file.arrayBuffer());
        mime = file.type;
      }
      providers.objects.set(key, { body, mime });
      return Response.json({ Id: crypto.randomUUID(), Key: `report-images/${key}` });
    }
    if (request.method === 'DELETE') return Response.json([]);
    const object = providers.objects.get(key);
    return object ? new Response(new Uint8Array(object.body), { headers: { 'content-type': object.mime } }) : new Response('missing', { status: 404 });
  }
  if (url.hostname === 'ml.invalid') {
    if (url.pathname.endsWith('/classify/category') && providers.classify) return Response.json(await providers.classify(await request.formData()));
    const answer = url.pathname.endsWith('/verify/resolution') ? providers.verify : null;
    return answer ? Response.json(answer()) : Response.json({ success: false, error: 'AI_UNAVAILABLE' }, { status: 503 });
  }
  if (url.hostname === 'places.invalid' && providers.places) return Response.json(providers.places());
  throw new Error(`Unstubbed outbound request blocked: ${request.method} ${url.origin}${url.pathname}`);
};

export type Actor = { id: string; token: string };
export type ApiResult = { status: number; body: any };

export async function startApi() {
  const { default: app } = await import('../../services/api/src/app');
  const { prisma } = await import('../../services/api/src/db');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const run = crypto.randomUUID().slice(0, 8);
  const userIds: string[] = [];

  return {
    prisma,
    run,
    async user(role: UserRole, scope: { cityId?: string; zoneId?: string; wardId?: string; departmentId?: string } = {}): Promise<Actor> {
      const user = await prisma.user.create({ data: { email: `${role.toLowerCase()}-${userIds.length}-${run}@example.invalid`, role, active: true, emailVerifiedAt: new Date(), mfaEnabled: role !== UserRole.CITIZEN, ...scope } });
      userIds.push(user.id);
      return { id: user.id, token: jwt.sign({ id: user.id, email: user.email, role }, process.env.JWT_ACCESS_SECRET!, { expiresIn: '10m' }) };
    },
    async call(actor: Actor | null, method: string, path: string, body?: Record<string, unknown> | FormData, headers: Record<string, string> = {}): Promise<ApiResult> {
      const form = body instanceof FormData;
      const response = await fetch(`${base}${path}`, { method, headers: { ...(actor ? { authorization: `Bearer ${actor.token}` } : {}), ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
      const text = await response.text();
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* Express answers unknown routes with HTML. */ }
      return { status: response.status, body: parsed };
    },
    /** The bare answer, for headers and broken input. */
    raw: (path: string, init?: RequestInit) => fetch(`${base}${path}`, init),
    /** Removes only the rows this run created. */
    async stop(incidentIds: string[]) {
      await prisma.notification.deleteMany({ where: { OR: [{ incidentId: { in: incidentIds } }, { userId: { in: userIds } }] } });
      await prisma.report.deleteMany({ where: { OR: [{ incidentId: { in: incidentIds } }, { submitterRef: { in: userIds } }] } });
      for (const id of incidentIds) await prisma.outboxEvent.deleteMany({ where: { payload: { path: ['incidentId'], equals: id } } });
      await prisma.incident.deleteMany({ where: { id: { in: incidentIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.$disconnect();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

/** A unique, decodable photo: duplicate-evidence checks compare hashes. */
export async function photo(): Promise<Blob> {
  const buffer = await sharp(crypto.randomBytes(96 * 96 * 3), { raw: { width: 96, height: 96, channels: 3 } }).jpeg().toBuffer();
  return new Blob([new Uint8Array(buffer)], { type: 'image/jpeg' });
}

/** Points in the ward at least ~200m apart, so scenarios are not linked as duplicates. */
export async function pointsInside(wardId: string, boundary: unknown, count: number) {
  const { resolveLocationToWard } = await import('../../services/api/src/utils/geofence');
  const { type, coordinates } = boundary as { type: string; coordinates: any };
  const ring = (type === 'Polygon' ? coordinates[0] : coordinates[0][0]) as [number, number][];
  const lngs = ring.map((pair) => pair[0]);
  const lats = ring.map((pair) => pair[1]);
  let found: Array<{ lat: number; lng: number }> = [];
  // Wards are picked at random, and the narrowest one holds six such points only when the grid may start a little further along.
  for (let shift = 0; shift < 16 && found.length < count; shift += 1) {
    found = [];
    for (let lat = Math.min(...lats) + (shift % 4) * 0.0005; lat < Math.max(...lats) && found.length < count; lat += 0.002)
      for (let lng = Math.min(...lngs) + Math.floor(shift / 4) * 0.0005; lng < Math.max(...lngs) && found.length < count; lng += 0.002)
        if ((await resolveLocationToWard(lat, lng))?.wardId === wardId) found.push({ lat, lng });
  }
  if (found.length !== count) throw new Error('the test ward is too small for the scenarios');
  return found;
}
