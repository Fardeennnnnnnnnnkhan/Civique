import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { incidentScope } from '../utils/scope';
import { recordAdminEvent } from './adminHistory';
import { integrationSecret, integrationSignature, post, secretName, targetProblem, verifyIntegrationSignature } from './integrationSecurity';
import type { PolicyActor } from './policies';
import { siteOf } from './site';

/**
 * Connections to other systems of the city. Civique tells them how a problem goes on, and hears what they say about it.
 * What they say never changes a problem. When both disagree, a person looks.
 */
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
type Tx = Prisma.TransactionClient;
type Adapter = { id: string; cityId: string; provider: string; name: string; url: string | null; status: 'ACTIVE' | 'PAUSED' | 'DISABLED'; activeSince: Date | null };
const COLUMNS = Prisma.sql`a.id,a.city_id "cityId",a.provider,COALESCE(a.name,a.provider) name,a.url,a.status,a.active_since "activeSince"`;
export const SAYS = ['RECEIVED', 'IN_PROGRESS', 'DONE', 'REJECTED'] as const;
export type Says = (typeof SAYS)[number];
export const MAX_TRIES = 10;
const KEEP_DAYS = 90;
/** Other systems hear about a problem after an official took it on, and only what the public map shows as well. */
const TOLD = ['ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLUTION_SUBMITTED', 'AI_VERIFICATION', 'CITIZEN_CONFIRMATION', 'RESOLVED', 'REOPENED', 'REJECTED', 'DUPLICATE'];

export async function listConnections(cityId: string) {
  const rows = await prisma.$queryRaw<Array<Adapter & { lastIn: Date | null; lastOut: Date | null; waiting: number; failed: number }>>`SELECT ${COLUMNS},(SELECT max(received_at) FROM integration_inbox_events e WHERE e.adapter_id=a.id AND e.status='PROCESSED') "lastIn",(SELECT max(delivered_at) FROM integration_deliveries d WHERE d.adapter_id=a.id) "lastOut",(SELECT count(*)::int FROM integration_deliveries d WHERE d.adapter_id=a.id AND d.status IN ('PENDING','RETRYING','SENDING')) waiting,(SELECT count(*)::int FROM integration_deliveries d WHERE d.adapter_id=a.id AND d.status='FAILED') failed FROM integration_adapters a WHERE a.city_id=${cityId}::uuid ORDER BY name`;
  return rows.map(({ cityId: _city, ...row }) => ({ ...row, keyName: secretName(row.provider), keyReady: Boolean(integrationSecret(row.provider)) }));
}
async function one(db: Tx | typeof prisma, cityId: string, id: string, lock = false) {
  const [row] = await db.$queryRaw<Adapter[]>`SELECT ${COLUMNS} FROM integration_adapters a WHERE a.id=${id}::uuid AND a.city_id=${cityId}::uuid ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
  if (!row) throw fail('NOT_FOUND', 'This connection was not found.');
  return row;
}
const note = (tx: Tx, actor: PolicyActor, cityId: string, action: string, targetId: string, details: Prisma.InputJsonObject, reason?: string) => recordAdminEvent(tx, { cityId, area: 'settings', action, actorId: actor.id, actorRole: actor.role, targetId, reason, details });

export async function saveConnection(actor: PolicyActor, cityId: string, id: string | null, input: { name: string; provider: string; url: string | null }) {
  const problem = input.url && targetProblem(input.url);
  if (problem) throw fail('BAD_URL', problem);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('integration-names'))`;
    if (!id) {
      // The short name is part of the address that others call, so it belongs to one connection only. Two names must not share a key either.
      const names = await tx.$queryRaw<Array<{ provider: string }>>`SELECT provider FROM integration_adapters`;
      if (names.some((row) => secretName(row.provider) === secretName(input.provider))) throw fail('NAME_TAKEN', 'This short name is used already.');
      const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO integration_adapters (city_id,provider,channel,name,url) VALUES (${cityId}::uuid,${input.provider},'PROBLEMS',${input.name},${input.url}) RETURNING id`;
      await note(tx, actor, cityId, 'CONNECTION_ADDED', made.id, { name: input.name });
      return made.id;
    }
    const old = await one(tx, cityId, id, true), moved = old.url !== input.url;
    // Whoever allowed it allowed this address. Another one needs a new yes.
    await tx.$executeRaw`UPDATE integration_adapters SET name=${input.name},url=${input.url},status=${moved ? 'DISABLED' : old.status},approved_by=CASE WHEN ${moved} THEN NULL ELSE approved_by END,updated_at=NOW() WHERE id=${id}::uuid`;
    await note(tx, actor, cityId, 'CONNECTION_CHANGED', id, { name: input.name, addressChanged: moved });
    return id;
  });
}
const same = (left: string, right: string) => { const [a, b] = [left, right].map((value) => crypto.createHash('sha256').update(value).digest()); return crypto.timingSafeEqual(a, b); };
export async function setStatus(actor: PolicyActor, cityId: string, id: string, status: Adapter['status'], approval: string | null) {
  await prisma.$transaction(async (tx) => {
    const old = await one(tx, cityId, id, true), expected = process.env.CIVIQUE_INTEGRATION_APPROVAL_TOKEN;
    if (status === old.status) return;
    if (status === 'PAUSED' && old.status !== 'ACTIVE') throw fail('INVALID_STATE', 'Only a running connection can be paused.');
    if (status === 'ACTIVE') {
      if (actor.role !== UserRole.SUPER_ADMIN) throw fail('FORBIDDEN', 'Only the super admin may start a connection.');
      if (!integrationSecret(old.provider)) throw fail('NO_KEY', `The server has no key for this connection yet: ${secretName(old.provider)}`);
      if (!expected || !approval || !same(approval, expected)) throw fail('APPROVAL_REQUIRED', 'This approval code is not right.');
    }
    await tx.$executeRaw`UPDATE integration_adapters SET status=${status},active_since=CASE WHEN ${status}='ACTIVE' AND ${old.status}='DISABLED' THEN NOW() ELSE active_since END,approved_by=CASE WHEN ${status}='ACTIVE' THEN ${actor.id}::uuid ELSE approved_by END,updated_at=NOW() WHERE id=${id}::uuid`;
    await note(tx, actor, cityId, { ACTIVE: 'CONNECTION_STARTED', PAUSED: 'CONNECTION_PAUSED', DISABLED: 'CONNECTION_STOPPED' }[status], id, { name: old.name });
  });
}

/* ---- What others tell us ---- */
type Incoming = { externalId: string; trackingId: string | null; status: Says | null; note: string | null };
type Headers = { id: string; timestamp: string; sequence: string; signature: string };
const OPEN = ['REPORTED', 'AI_REVIEW', 'OPEN', 'ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'ESCALATED', 'DISPUTED', 'REOPENED'];
/** Where both stories do not fit together. */
export function disagreement(says: Says | null, status: string): 'SAYS_DONE' | 'SAYS_REJECTED' | 'SAYS_OPEN' | null {
  if (says === 'DONE') return OPEN.includes(status) ? 'SAYS_DONE' : null;
  if (says === 'REJECTED') return status === 'REJECTED' || status === 'DUPLICATE' ? null : 'SAYS_REJECTED';
  return says === 'IN_PROGRESS' && ['RESOLVED', 'REJECTED', 'DUPLICATE'].includes(status) ? 'SAYS_OPEN' : null;
}
/** Nobody learns whether a connection exists: unknown, stopped and badly signed look the same. */
export async function trusted(provider: string, headers: Headers, body: string): Promise<Adapter | null> {
  const [adapter] = await prisma.$queryRaw<Adapter[]>`SELECT ${COLUMNS} FROM integration_adapters a WHERE a.provider=${provider} AND a.status='ACTIVE' LIMIT 1`;
  const secret = adapter && integrationSecret(provider);
  if (!secret || !headers.id || !verifyIntegrationSignature({ direction: 'in', id: headers.id, timestamp: headers.timestamp, sequence: headers.sequence, body }, headers.signature, secret)) return null;
  return (await siteOf(adapter.cityId)).features.integrations ? adapter : null;
}
export async function receive(adapter: Adapter, headers: Headers, body: string, input: Incoming): Promise<{ result: 'ACCEPTED' | 'REPEATED' | 'OLD' | 'ID_REUSED' | 'UNKNOWN_PROBLEM' }> {
  const hash = crypto.createHash('sha256').update(body).digest('hex'), sequence = headers.sequence ? BigInt(headers.sequence) : null;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integration:${adapter.id}`}))`;
    const [seen] = await tx.$queryRaw<Array<{ hash: string; status: string }>>`SELECT payload_hash hash,status FROM integration_inbox_events WHERE provider=${adapter.provider} AND event_id=${headers.id}`;
    if (seen && seen.hash !== hash) return { result: 'ID_REUSED' };
    // A refused message may come again, for example after someone linked the numbers here.
    if (seen && seen.status === 'PROCESSED') return { result: 'REPEATED' };
    const keep = (status: string, error: string | null) => tx.$executeRaw`INSERT INTO integration_inbox_events (adapter_id,provider,event_id,event_type,event_sequence,payload_hash,payload,status,error,processed_at) VALUES (${adapter.id}::uuid,${adapter.provider},${headers.id},'problem.update',${sequence},${hash},${JSON.stringify(input)}::jsonb,${status},${error},NOW()) ON CONFLICT (provider,event_id) DO UPDATE SET status=EXCLUDED.status,error=EXCLUDED.error,processed_at=NOW()`;
    if (sequence !== null) {
      const [last] = await tx.$queryRaw<Array<{ value: bigint | null }>>`SELECT max(event_sequence) value FROM integration_inbox_events WHERE adapter_id=${adapter.id}::uuid AND status='PROCESSED'`;
      if (last.value !== null && last.value >= sequence) { await keep('REJECTED', 'OLD'); return { result: 'OLD' }; }
    }
    const [known] = await tx.$queryRaw<Array<{ id: string; incidentId: string | null }>>`SELECT id,incident_id "incidentId" FROM external_references WHERE provider=${adapter.provider} AND external_id=${input.externalId}`;
    const named = input.trackingId ? await tx.incident.findFirst({ where: { publicTrackingId: input.trackingId, cityId: adapter.cityId }, select: { id: true } }) : null;
    const target = known?.incidentId ?? named?.id;
    if (!target || (input.trackingId && !named)) { await keep('REJECTED', 'UNKNOWN_PROBLEM'); return { result: 'UNKNOWN_PROBLEM' }; }
    const [reference] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO external_references (adapter_id,provider,external_id,incident_id,external_status,payload_hash,metadata) VALUES (${adapter.id}::uuid,${adapter.provider},${input.externalId},${target}::uuid,${input.status},${hash},${JSON.stringify({ note: input.note })}::jsonb) ON CONFLICT (provider,external_id) DO UPDATE SET adapter_id=EXCLUDED.adapter_id,incident_id=EXCLUDED.incident_id,external_status=COALESCE(EXCLUDED.external_status,external_references.external_status),payload_hash=EXCLUDED.payload_hash,metadata=EXCLUDED.metadata,last_seen_at=NOW() RETURNING id`;
    if (!known?.incidentId) await logIncidentChange(tx, target, 'EXTERNAL_REFERENCE_LINKED', 'system-integrations', { name: adapter.name, externalId: input.externalId });
    const incident = await tx.incident.findUniqueOrThrow({ where: { id: target }, select: { status: true } });
    const trouble = [...(named && known?.incidentId && known.incidentId !== named.id ? ['OTHER_PROBLEM'] : []), ...[disagreement(input.status, incident.status)].filter((kind) => kind !== null)];
    // Newer words replace older ones: what no longer disagrees is closed by itself.
    if (input.status) await tx.$executeRaw`UPDATE integration_conflicts SET status='RESOLVED',resolved_at=NOW(),details=details||'{"resolution":"AGREES_NOW"}'::jsonb WHERE external_reference_id=${reference.id}::uuid AND status='OPEN' AND kind LIKE 'SAYS_%' AND kind<>ALL(${trouble})`;
    for (const kind of trouble) await tx.$executeRaw`INSERT INTO integration_conflicts (external_reference_id,kind,details) SELECT ${reference.id}::uuid,${kind},${JSON.stringify({ ours: incident.status, theirs: input.status, trackingId: input.trackingId, note: input.note })}::jsonb WHERE NOT EXISTS (SELECT 1 FROM integration_conflicts WHERE external_reference_id=${reference.id}::uuid AND kind=${kind} AND status='OPEN')`;
    if (trouble.length) await tellAdmins(tx, adapter, 'CONNECTION_CONFLICT', 'Another system says something else');
    await keep('PROCESSED', null);
    return { result: 'ACCEPTED' };
  });
}
/** Once a day for each connection is enough. */
async function tellAdmins(tx: Tx, adapter: Pick<Adapter, 'id' | 'cityId'>, type: 'CONNECTION_CONFLICT' | 'CONNECTION_FAILED', title: string) {
  const admins = await tx.user.findMany({ where: { active: true, role: UserRole.CITY_ADMIN, cityId: adapter.cityId }, select: { id: true } }), day = new Date().toISOString().slice(0, 10);
  await tx.notification.createMany({ skipDuplicates: true, data: admins.map(({ id }) => ({ userId: id, type, title, message: '', idempotencyKey: `${type}:${adapter.id}:${day}:${id}` })) });
}

/* ---- What we tell others ---- */
/** Finds what changed since the connection started, at most a week back. The key makes sure that nothing is written twice. */
export async function collect(): Promise<number> {
  return prisma.$executeRaw`
    INSERT INTO integration_deliveries (adapter_id,provider,event_type,aggregate_id,idempotency_key,payload)
    SELECT a.id,a.provider,'problem.changed',i.id,'change:'||a.id||':'||l.id,jsonb_strip_nulls(jsonb_build_object('event','problem.changed','trackingId',i.public_tracking_id,'externalId',(SELECT x.external_id FROM external_references x WHERE x.adapter_id=a.id AND x.incident_id=i.id ORDER BY x.last_seen_at DESC LIMIT 1),'type',i.category,'status',l.metadata->>'newStatus','at',to_char(l.timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'ward',w.name,'latitude',round(i.latitude::numeric,3),'longitude',round(i.longitude::numeric,3)))
    FROM integration_adapters a JOIN city_settings s ON s.city_id=a.city_id AND s.features->>'integrations'='true' JOIN incidents i ON i.city_id=a.city_id JOIN audit_logs l ON l.incident_id=i.id LEFT JOIN wards w ON w.id=i.ward_id
    WHERE a.status='ACTIVE' AND a.url IS NOT NULL AND l.timestamp>=a.active_since AND l.timestamp>NOW()-INTERVAL '7 days' AND l.metadata->>'newStatus'=ANY(${TOLD}) AND l.metadata->>'newStatus' IS DISTINCT FROM l.metadata->>'previousStatus'
      AND NOT EXISTS (SELECT 1 FROM integration_deliveries d WHERE d.idempotency_key='change:'||a.id||':'||l.id)
    ORDER BY l.timestamp LIMIT 500 ON CONFLICT (idempotency_key) DO NOTHING`;
}
type Delivery = { id: string; attempts: number; payload: Prisma.JsonObject; provider: string; adapterId: string; cityId: string; url: string };
/** For one problem the messages leave in their order: a later one waits until the earlier one arrived or was given up. */
export async function send(now = new Date()): Promise<number> {
  const due = await prisma.$queryRaw<Delivery[]>`
    UPDATE integration_deliveries d SET status='SENDING',next_attempt_at=${new Date(now.getTime() + 120_000)},updated_at=NOW() FROM integration_adapters a
    WHERE a.id=d.adapter_id AND d.id IN (SELECT q.id FROM integration_deliveries q JOIN integration_adapters b ON b.id=q.adapter_id AND b.status='ACTIVE' AND b.url IS NOT NULL JOIN city_settings s ON s.city_id=b.city_id AND s.features->>'integrations'='true'
      WHERE q.status IN ('PENDING','RETRYING','SENDING') AND q.next_attempt_at<=${now} AND NOT EXISTS (SELECT 1 FROM integration_deliveries e WHERE e.adapter_id=q.adapter_id AND e.aggregate_id=q.aggregate_id AND e.status IN ('PENDING','RETRYING','SENDING') AND (e.payload->>'at',e.id)<(q.payload->>'at',q.id)) ORDER BY q.created_at LIMIT 20 FOR UPDATE OF q SKIP LOCKED)
    RETURNING d.id,d.attempts,d.payload,d.provider,a.id "adapterId",a.city_id "cityId",a.url`;
  const work = async (item: Delivery) => {
    const secret = integrationSecret(item.provider), body = JSON.stringify(item.payload), timestamp = String(Math.floor(Date.now() / 1000));
    let code = 0, problem = secret ? '' : 'NO_KEY';
    if (secret) try { code = await post(item.url, body, { 'x-civique-event-id': item.id, 'x-civique-timestamp': timestamp, 'x-civique-signature': integrationSignature({ direction: 'out', id: item.id, timestamp, body }, secret) }); } catch (error) { problem = (error as { code?: string }).code ?? (error as Error).message; }
    const done = code >= 200 && code < 300, tries = item.attempts + 1, over = !done && tries >= MAX_TRIES;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE integration_deliveries SET status=${done ? 'DELIVERED' : over ? 'FAILED' : 'RETRYING'},attempts=${tries},response_code=${code || null},response_body=${done ? null : problem.slice(0, 60) || null},delivered_at=${done ? new Date() : null},next_attempt_at=${new Date(now.getTime() + Math.min(2 ** tries, 360) * 60_000)},updated_at=NOW() WHERE id=${item.id}::uuid AND status='SENDING'`;
      if (over) await tellAdmins(tx, { id: item.adapterId, cityId: item.cityId }, 'CONNECTION_FAILED', 'Messages to another system do not arrive');
    });
  };
  const queue = [...due];
  await Promise.all(Array.from({ length: 5 }, async () => { for (let item = queue.shift(); item; item = queue.shift()) await work(item); }));
  return due.length;
}
export const runConnections = async (now = new Date()) => { await collect(); await send(now); };
/** Messages are for finding faults, not an archive. What the numbers belong to stays. */
export const forgetOldMessages = async (now = new Date()) => {
  const before = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  await prisma.$executeRaw`DELETE FROM integration_deliveries WHERE created_at<${before} AND status IN ('DELIVERED','FAILED')`;
  // The newest of each connection stays, because its number says which later message is old.
  await prisma.$executeRaw`DELETE FROM integration_inbox_events e WHERE received_at<${before} AND EXISTS (SELECT 1 FROM integration_inbox_events n WHERE n.adapter_id IS NOT DISTINCT FROM e.adapter_id AND n.received_at>e.received_at AND n.status='PROCESSED' AND COALESCE(n.event_sequence,0)>=COALESCE(e.event_sequence,0))`;
};
export async function sendTest(actor: PolicyActor, cityId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const adapter = await one(tx, cityId, id, true);
    if (adapter.status !== 'ACTIVE' || !adapter.url) throw fail('INVALID_STATE', 'Only a running connection with an address can send.');
    await tx.$executeRaw`INSERT INTO integration_deliveries (adapter_id,provider,event_type,aggregate_id,idempotency_key,payload) VALUES (${id}::uuid,${adapter.provider},'test',gen_random_uuid(),${`test:${crypto.randomUUID()}`},${JSON.stringify({ event: 'test', at: new Date().toISOString() })}::jsonb)`;
    await note(tx, actor, cityId, 'CONNECTION_TESTED', id, { name: adapter.name });
  });
}
export async function retryDelivery(cityId: string, id: string) {
  const done = await prisma.$executeRaw`UPDATE integration_deliveries d SET status='PENDING',attempts=0,next_attempt_at=NOW(),updated_at=NOW() FROM integration_adapters a WHERE a.id=d.adapter_id AND a.city_id=${cityId}::uuid AND d.id=${id}::uuid AND d.status IN ('FAILED','RETRYING')`;
  if (!done) throw fail('INVALID_STATE', 'This message is not waiting for another try.');
}

/* ---- What officials see ---- */
export const messages = async (cityId: string) => {
  const [out, incoming] = await Promise.all([
    prisma.$queryRaw`SELECT d.id,COALESCE(a.name,a.provider) name,d.event_type event,d.payload->>'trackingId' "trackingId",d.payload->>'status' "problemStatus",d.status,d.attempts,d.response_code code,d.response_body problem,CASE WHEN d.status='RETRYING' THEN d.next_attempt_at END "nextAt",d.created_at at FROM integration_deliveries d JOIN integration_adapters a ON a.id=d.adapter_id WHERE a.city_id=${cityId}::uuid ORDER BY (d.status='FAILED') DESC,d.created_at DESC LIMIT 100`,
    prisma.$queryRaw`SELECT e.id,COALESCE(a.name,a.provider) name,e.payload->>'externalId' "externalId",e.payload->>'trackingId' "trackingId",e.payload->>'status' says,e.status,e.error problem,e.received_at at FROM integration_inbox_events e JOIN integration_adapters a ON a.id=e.adapter_id WHERE a.city_id=${cityId}::uuid ORDER BY e.received_at DESC LIMIT 100`,
  ]);
  return { out, in: incoming };
};
export const openConflicts = (cityId: string) => prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT c.id,c.kind,c.details->>'note' note,c.details->>'trackingId' "otherTrackingId",c.created_at at,COALESCE(a.name,a.provider) name,r.external_id "externalId",i.id "incidentId",i.public_tracking_id "trackingId",i.status,i.category FROM integration_conflicts c JOIN external_references r ON r.id=c.external_reference_id JOIN integration_adapters a ON a.id=r.adapter_id LEFT JOIN incidents i ON i.id=r.incident_id WHERE c.status='OPEN' AND a.city_id=${cityId}::uuid ORDER BY c.created_at LIMIT 200`;
export async function settleConflict(actor: PolicyActor, cityId: string, id: string, words: string) {
  await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<Array<{ name: string; externalId: string }>>`UPDATE integration_conflicts c SET status='RESOLVED',details=c.details||jsonb_build_object('resolution',${words}::text),resolved_by=${actor.id}::uuid,resolved_at=NOW() FROM external_references r JOIN integration_adapters a ON a.id=r.adapter_id WHERE r.id=c.external_reference_id AND a.city_id=${cityId}::uuid AND c.id=${id}::uuid AND c.status='OPEN' RETURNING COALESCE(a.name,a.provider) name,r.external_id "externalId"`;
    if (!row) throw fail('INVALID_STATE', 'Someone else settled this already.');
    await note(tx, actor, cityId, 'CONNECTION_CONFLICT_SETTLED', id, { name: row.name, externalId: row.externalId }, words);
  });
}
export const listReferences = (cityId: string, search: string) => prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT r.id,COALESCE(a.name,a.provider) name,r.external_id "externalId",r.external_status says,r.last_seen_at "seenAt",i.id "incidentId",i.public_tracking_id "trackingId",i.category,i.status FROM external_references r JOIN integration_adapters a ON a.id=r.adapter_id LEFT JOIN incidents i ON i.id=r.incident_id WHERE a.city_id=${cityId}::uuid AND (${search}='' OR r.external_id ILIKE ${`%${search.replace(/[\\%_]/g, '\\$&')}%`} OR i.public_tracking_id ILIKE ${`%${search.replace(/[\\%_]/g, '\\$&')}%`}) ORDER BY r.last_seen_at DESC LIMIT 100`;
export async function linkReference(actor: PolicyActor, cityId: string, input: { adapterId: string; externalId: string; trackingId: string }) {
  return prisma.$transaction(async (tx) => {
    const adapter = await one(tx, cityId, input.adapterId), incident = await tx.incident.findFirst({ where: { cityId, publicTrackingId: input.trackingId.toUpperCase() }, select: { id: true } });
    if (!incident) throw fail('NO_PROBLEM', 'There is no problem with this tracking number.');
    const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO external_references (adapter_id,provider,external_id,incident_id,payload_hash,metadata) VALUES (${adapter.id}::uuid,${adapter.provider},${input.externalId},${incident.id}::uuid,'by-hand','{}'::jsonb) ON CONFLICT (provider,external_id) DO NOTHING RETURNING id`;
    if (!made) throw fail('NUMBER_TAKEN', 'This number belongs to a problem already.');
    await logIncidentChange(tx, incident.id, 'EXTERNAL_REFERENCE_LINKED', actor.id, { name: adapter.name, externalId: input.externalId });
    return { id: made.id, incidentId: incident.id };
  });
}
export async function unlinkReference(actor: PolicyActor, cityId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const [gone] = await tx.$queryRaw<Array<{ incidentId: string | null; externalId: string; name: string }>>`DELETE FROM external_references r USING integration_adapters a WHERE a.id=r.adapter_id AND a.city_id=${cityId}::uuid AND r.id=${id}::uuid RETURNING r.incident_id "incidentId",r.external_id "externalId",COALESCE(a.name,a.provider) name`;
    if (!gone) throw fail('NOT_FOUND', 'This link is gone already.');
    if (gone.incidentId) await logIncidentChange(tx, gone.incidentId, 'EXTERNAL_REFERENCE_REMOVED', actor.id, { name: gone.name, externalId: gone.externalId });
  });
}
/** Beside the problem itself, for everyone who may open it. */
export async function numbersOf(actor: PolicyActor, incidentId: string) {
  if (!await prisma.incident.count({ where: { AND: [{ id: incidentId }, incidentScope(actor)] } })) throw fail('NOT_FOUND', 'This problem is not in your area.');
  return prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT r.id,COALESCE(a.name,a.provider) name,r.external_id "externalId",r.external_status says,r.last_seen_at "seenAt" FROM external_references r JOIN integration_adapters a ON a.id=r.adapter_id WHERE r.incident_id=${incidentId}::uuid ORDER BY name`;
}
