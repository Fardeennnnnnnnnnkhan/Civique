import { photo, pointsInside, providers, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processResolutionVerification } from '../../services/worker/src/resolutionVerification';
import { checkPlace, happenedAt } from '../../services/api/src/services/fieldJob';

/** Module 7: the field worker's phone. Steps sent twice count once, and a photo from the wrong place goes to a person. */
async function main() {
  const api = await startApi();
  const pool = createPool();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.body; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body)); assert.equal(result.body.error.code, code); };
  const north = (at: { lat: number; lng: number }, metres: number) => ({ latitude: String(at.lat + metres / 111_195), longitude: String(at.lng) });
  try {
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
    const scope = { cityId: ward.zone.cityId, zoneId: ward.zoneId, wardId: ward.id };
    const spots = await pointsInside(ward.id, ward.boundary, 4);
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, scope);
    const [ravi, meena] = [await api.user(UserRole.FIELD_WORKER, scope), await api.user(UserRole.FIELD_WORKER, scope)];
    const act = (id: string, command: string, body: Record<string, unknown> = {}, actor = officer) => api.call(actor, 'POST', `/incidents/${id}/${command}`, body);
    const give = async (id: string, worker: Actor, reason = 'Use the side gate') => ok(await act(id, 'assign-worker', { workerId: worker.id, reason, idempotencyKey: crypto.randomUUID() }));
    const job = async (spot: number, worker: Actor) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: `Hole ${spot}`, description: 'A deep hole beside the gate.', category: 'POTHOLE', landmark: 'School gate', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
      const { data: { incidentId } } = ok(await api.call(citizen, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(incidentId);
      ok(await act(incidentId, 'confirm-classification', { category: 'POTHOLE', reason: 'Visible in the photo' }));
      ok(await act(incidentId, 'acknowledge'));
      await give(incidentId, worker);
      return incidentId as string;
    };
    const open = async (worker: Actor) => ok(await api.call(worker, 'GET', '/work-orders/open')).data.jobs as Array<Record<string, any>>;
    const sent = async (worker: Actor) => ok(await api.call(worker, 'GET', '/work-orders/sent')).data.repairs as Array<Record<string, any>>;
    const repair = async (id: string, worker: Actor, fields: Record<string, string>, key: string = crypto.randomUUID()) => {
      const form = new FormData();
      form.set('photo', await photo(), 'done.jpg');
      for (const [name, value] of Object.entries({ resolvedNotes: 'Cut square, filled and rolled.', idempotencyKey: key, siteSafe: 'true', ...fields })) form.set(name, value);
      return api.call(worker, 'POST', `/incidents/${id}/resolution-submissions`, form);
    };
    const verify = async (submissionId: string) => {
      const row = await api.prisma.job.findUniqueOrThrow({ where: { idempotencyKey: `resolution-verification:${submissionId}` } });
      await processResolutionVerification(pool, { id: row.id, type: row.type, payload: row.payload, attempts: 1, max_attempts: row.maxAttempts });
    };
    const status = async (id: string) => (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).status;
    const events = (id: string, eventType: string) => api.prisma.incidentTimelineEvent.count({ where: { incidentId: id, eventType } });
    providers.verify = () => ({ success: true, outcome: 'VERIFIED', confidence: 0.97, rationale: 'stub', authenticity: { verdict: 'LIKELY_AUTHENTIC' } });

    const near = await job(0, ravi);
    const far = await job(1, ravi);
    const blind = await job(2, ravi);
    await check('a field worker gets the own open jobs, complete and without the reporter', async () => {
      const jobs = await open(ravi);
      assert.deepEqual(jobs.map((row) => row.id).sort(), [near, far, blind].sort());
      const row = jobs.find((item) => item.id === near)!;
      assert.deepEqual([row.state, row.title, row.landmark, row.note, row.back], ['new', 'Hole 0', 'School gate', 'Use the side gate', null]);
      assert.ok(row.photoUrl && row.description && row.latitude);
      const text = JSON.stringify(jobs);
      for (const secret of [citizen.id, 'submitterRef', 'citizen']) assert.ok(!text.includes(secret), `shows ${secret}`);
      assert.equal((await open(meena)).length, 0);
      for (const actor of [citizen, officer]) for (const path of ['open', 'sent']) refused(await api.call(actor, 'GET', `/work-orders/${path}`), 403, 'FORBIDDEN');
    });
    await check('a start sent again later counts once, with the time it happened', async () => {
      await api.prisma.workOrder.update({ where: { incidentId: near }, data: { assignedAt: new Date(Date.now() - 7_200_000) } });
      const at = new Date(Date.now() - 3_600_000).toISOString();
      const answers = [await act(near, 'start', { happenedAt: at }, ravi), await act(near, 'start', { happenedAt: at }, ravi)];
      answers.forEach((answer) => ok(answer));
      assert.equal(await events(near, 'WORK_STARTED'), 1);
      const [row] = (await open(ravi)).filter((item) => item.id === near);
      assert.deepEqual([row.state, row.startedAt], ['started', at]);
      refused(await act(near, 'start', {}, meena), 400, 'INVALID_STATUS');
      const now = new Date(), early = new Date(now.getTime() - 1000);
      assert.equal(happenedAt('2099-01-01', early, now), now);
      assert.equal(happenedAt('2020-01-01', early, now), early);
      assert.equal(happenedAt('nonsense', early, now), now);
    });
    await check('a hold or go-on sent again counts once', async () => {
      const key = crypto.randomUUID();
      for (let time = 0; time < 2; time += 1) ok(await act(near, 'hold', { reason: 'Materials are missing: two bags', idempotencyKey: key }, ravi));
      assert.equal(await events(near, 'WORK_ON_HOLD'), 1);
      const [row] = (await open(ravi)).filter((item) => item.id === near);
      assert.deepEqual([row.state, row.started, row.holdReason], ['hold', true, 'Materials are missing: two bags']);
      for (let time = 0; time < 2; time += 1) ok(await act(near, 'resume', { idempotencyKey: key }, ravi));
      // The first hold arrives a third time, after going on. It must not stop the job again.
      ok(await act(near, 'hold', { reason: 'Materials are missing: two bags', idempotencyKey: key }, ravi));
      assert.equal((await open(ravi)).find((item) => item.id === near)!.state, 'started');
    });
    await check('the place of a photo is near, far or not known', async () => {
      const spot = { latitude: spots[0].lat, longitude: spots[0].lng };
      const at = (metres: number, accuracy: number | null = 8) => checkPlace(spot, { latitude: spot.latitude + metres / 111_195, longitude: spot.longitude, accuracy }).check;
      assert.deepEqual([at(0), at(149), at(152), at(9000), at(10, 151), at(149, null)], ['NEAR', 'NEAR', 'FAR', 'FAR', 'UNKNOWN', 'NEAR']);
      assert.deepEqual(checkPlace(spot, { latitude: null, longitude: null, accuracy: null }), { meters: null, check: 'UNKNOWN' });
    });
    await check('near the problem, a sure AI may pass it on; sent twice, saved once', async () => {
      const key = crypto.randomUUID();
      const first = ok(await repair(near, ravi, { ...north(spots[0], 30), accuracy: '8' }, key)).data;
      const again = ok(await repair(near, ravi, { ...north(spots[0], 30), accuracy: '8' }, key)).data;
      assert.equal(again.submissionId, first.submissionId);
      const saved = await api.prisma.resolutionSubmission.findUniqueOrThrow({ where: { id: first.submissionId } });
      assert.deepEqual([saved.placeCheck, saved.distanceMeters, saved.siteSafe], ['NEAR', 30, true]);
      await verify(first.submissionId);
      assert.equal(await status(near), 'CITIZEN_CONFIRMATION');
    });
    await check('far away or without a place it is accepted, but a person decides', async () => {
      for (const [id, fields, expected] of [[far, north(spots[1], 9000), 'FAR'], [blind, {}, 'UNKNOWN']] as Array<[string, Record<string, string>, string]>) {
        ok(await act(id, 'start', {}, ravi));
        const { submissionId } = ok(await repair(id, ravi, fields)).data;
        await verify(submissionId);
        assert.equal(await status(id), 'AI_VERIFICATION', 'the AI alone may not pass it on');
        const { incident } = ok(await api.call(officer, 'GET', `/incidents/${id}`)).data;
        assert.equal(incident.resolutionSubmissions[0].placeCheck, expected);
        assert.equal(incident.resolutionSubmissions[0].siteSafe, true);
      }
      const audit = await api.prisma.auditLog.findFirstOrThrow({ where: { incidentId: far, eventType: 'INCIDENT_RESOLVED_SUBMITTED' } });
      assert.equal((audit.metadata as { placeCheck: string }).placeCheck, 'FAR');
    });
    await check('a repair that comes back shows why, and the history keeps it for the person who did it', async () => {
      assert.equal((await open(ravi)).length, 0);
      ok(await act(near, 'confirm-resolution', { action: 'DISPUTE', notes: 'The filling came out.', idempotencyKey: crypto.randomUUID() }, citizen));
      ok(await act(far, 'verification-review', { outcome: 'REJECT', reason: 'Edges are open' }));
      ok(await act(blind, 'verification-review', { outcome: 'APPROVE', reason: 'Level with the road' }));
      await give(near, ravi, 'Cut the edges square first');
      await give(far, meena);
      const [back] = await open(ravi);
      assert.deepEqual([back.id, back.state, back.back, back.note], [near, 'returned', { byCitizen: true, reason: 'The filling came out.', category: null, photoUrl: null }, 'Cut the edges square first']);
      const history = new Map((await sent(ravi)).map((row) => [row.incident.id, row]));
      assert.deepEqual([near, far, blind].map((id) => [history.get(id)!.result, history.get(id)!.reason]), [['back', 'The filling came out.'], ['back', 'Edges are open'], ['waiting', null]]);
      assert.equal((await sent(meena)).length, 0);
    });
    await check('the second start of a job that came back is recorded too', async () => {
      ok(await act(near, 'start', {}, ravi));
      assert.equal(await events(near, 'WORK_STARTED'), 2);
      ok(await repair(near, ravi, { ...north(spots[0], 5), accuracy: '8' }));
      assert.deepEqual((await sent(ravi)).filter((row) => row.incident.id === near).map((row) => row.result), ['checking', 'back']);
    });
    await check('a repair for a job that moved is refused, and the job shows as stopped when an official holds it', async () => {
      refused(await repair(far, ravi, {}), 400, 'INVALID_STATUS');
      ok(await act(far, 'start', {}, meena));
      refused(await repair(far, ravi, {}), 403, 'FORBIDDEN');
      await api.prisma.incident.update({ where: { id: far }, data: { status: 'ESCALATED', assignedTo: officer.id } });
      assert.equal((await open(meena))[0].state, 'stopped');
    });
  } finally {
    await pool.end();
    await api.prisma.resolutionDecision.deleteMany({ where: { incidentId: { in: incidentIds } } });
    await api.prisma.resolutionSubmission.deleteMany({ where: { incidentId: { in: incidentIds } } });
    await api.prisma.workOrder.deleteMany({ where: { incidentId: { in: incidentIds } } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nField work FAILED (${failed})` : '\nField work passed');
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
