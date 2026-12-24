import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { endExpiredOverrides } from '../../services/api/src/services/priorityEngine';
import { finishBy } from '../../services/api/src/services/fieldJob';

/** Module 6: the incident record. Every decision is checked, audited and explained, and the reporter stays unnamed. */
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
  const day = (ahead: number) => new Date(Date.now() + 5.5 * 3_600_000 + ahead * 86_400_000).toISOString().slice(0, 10);
  try {
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
    const scope = { cityId: ward.zone.cityId, zoneId: ward.zoneId, wardId: ward.id };
    const spots = await pointsInside(ward.id, ward.boundary, 4);
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, scope);
    const stranger = await api.user(UserRole.WARD_OFFICER);
    const boss = await api.user(UserRole.SUPER_ADMIN);
    const [ravi, meena] = [await api.user(UserRole.FIELD_WORKER, scope), await api.user(UserRole.FIELD_WORKER, scope)];
    const send = async (spot: number, change: Record<string, string> = {}, actor: Actor | null = citizen) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: 'Deep hole', description: 'A deep hole beside the gate.', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1', citizenName: 'Asha Verma', citizenPhone: '9800011122', ...change })) data.set(key, value);
      const { data: sent } = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(sent.incidentId);
      return sent as { incidentId: string; reportId: string };
    };
    const record = async (id: string, actor = officer) => ok(await api.call(actor, 'GET', `/incidents/${id}`)).data.incident;
    const act = (id: string, command: string, body: Record<string, unknown> = {}, actor = officer) => api.call(actor, 'POST', `/incidents/${id}/${command}`, body);
    const give = (id: string, worker: Actor, more: Record<string, unknown> = {}) => act(id, 'assign-worker', { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID(), ...more });
    const audited = async (id: string) => (await api.prisma.auditLog.findMany({ where: { incidentId: id }, orderBy: { chainSequence: 'asc' } })).map((row) => row.eventType);

    const { incidentId: id, reportId } = await send(0, { description: 'Danger, a deep hole. Two scooters slipped.' });
    await check('officials and field workers never receive who sent a report', async () => {
      for (const path of [`/incidents/${id}`, `/reports/${reportId}`, `/reports/${id}`, '/reports']) for (const actor of [officer, boss]) {
        const text = JSON.stringify(ok(await api.call(actor, 'GET', path)));
        for (const secret of ['Asha Verma', '9800011122', citizen.id, 'citizenName', 'citizenPhone', 'submitterRef']) assert.ok(!text.includes(secret), `${path} shows ${secret}`);
      }
      assert.equal((await record(id)).reports[0].fromAccount, true);
      const guest = await send(3, {}, null);
      assert.equal((await record(guest.incidentId)).reports[0].fromAccount, false);
    });
    await check('words about a danger count only after an official has read them', async () => {
      const explain = async () => ok(await api.call(officer, 'GET', `/incidents/${id}/priority-explanation`)).data;
      const before = await explain();
      assert.equal(before.evaluation.signals.find((signal: { key: string }) => signal.key === 'PUBLIC_HAZARD').points, 0);
      assert.equal(before.currentScore, 20);
      refused(await act(id, 'confirm-classification', { category: 'POTHOLE', reason: 'ok' }), 400, 'VALIDATION_ERROR');
      ok(await act(id, 'confirm-classification', { category: 'POTHOLE', reason: 'Visible in the photo' }));
      const after = await explain();
      assert.equal(after.evaluation.signals.find((signal: { key: string }) => signal.key === 'PUBLIC_HAZARD').points, 20);
      assert.equal(after.currentScore, 40, 'the saved score follows the decision');
    });
    await check('another type goes to its own department, and a department chosen by hand stays', async () => {
      const road = (await record(id)).department.id;
      ok(await act(id, 'confirm-classification', { category: 'STREETLIGHT', reason: 'It is a lamp' }));
      const lamp = await record(id);
      assert.notEqual(lamp.department.id, road);
      assert.equal(lamp.usualDepartment.id, lamp.department.id);
      refused(await act(id, 'route', { departmentId: road }), 409, 'INVALID_STATE');
      ok(await act(id, 'route', { departmentId: road, reason: 'Pole stands in the road' }));
      ok(await act(id, 'confirm-classification', { category: 'WATER_LEAK', reason: 'Water at the base' }));
      assert.equal((await record(id)).department.id, road, 'the choice made by hand stays');
      ok(await act(id, 'confirm-classification', { category: 'POTHOLE', reason: 'It is a hole after all' }));
      assert.equal((await audited(id)).filter((type) => type === 'DEPARTMENT_ROUTED').length, 2);
    });
    await check('a job has a finish-by day, and only a real one', async () => {
      ok(await act(id, 'acknowledge'));
      for (const dueOn of [day(-1), '2026-02-31', '24/12/2026', day(500), 7]) refused(await give(id, ravi, { dueOn }), 400, 'INVALID_DATE');
      const key = crypto.randomUUID();
      const twice = await Promise.all([0, 1].map(() => give(id, ravi, { dueOn: day(2), idempotencyKey: key })));
      twice.forEach((result) => ok(result));
      const { job, assignee, status } = await record(id);
      assert.equal(status, 'ASSIGNED');
      assert.equal(assignee.id, ravi.id);
      assert.equal(job.dueAt, `${day(2)}T18:29:59.000Z`);
      assert.equal(job.note, 'Nearest crew');
      assert.equal((await audited(id)).filter((type) => type === 'WORKER_ASSIGNED').length, 1, 'sent twice, assigned once');
      assert.equal(finishBy('2028-02-29', new Date('2028-02-01'))?.toISOString(), '2028-02-29T18:29:59.000Z');
    });
    await check('a job can wait with a reason, and its deadline keeps running', async () => {
      ok(await api.call(ravi, 'POST', `/incidents/${id}/start`));
      const deadline = (await record(id)).slaDeadline;
      refused(await act(id, 'hold', { reason: 'no' }, ravi), 400, 'REASON_REQUIRED');
      refused(await act(id, 'hold', { reason: 'I do not have this job' }, meena), 404, 'NOT_FOUND');
      refused(await act(id, 'hold', { reason: 'Not my ward at all' }, stranger), 404, 'NOT_FOUND');
      refused(await act(id, 'hold', { reason: 'I want it to wait' }, citizen), 403, 'FORBIDDEN');
      refused(await act(id, 'resume', {}, ravi), 409, 'INVALID_STATE');
      const both = await Promise.all([ravi, officer].map((actor) => act(id, 'hold', { reason: 'No asphalt until Friday' }, actor)));
      assert.deepEqual(both.map((result) => result.status).sort(), [200, 409]);
      const held = await record(id);
      assert.ok(held.job.heldAt);
      assert.equal(held.job.holdReason, 'No asphalt until Friday');
      assert.equal(held.status, 'IN_PROGRESS');
      assert.equal(held.slaDeadline, deadline);
      await api.prisma.workOrder.update({ where: { incidentId: id }, data: { heldAt: new Date(Date.now() - 3_600_000) } });
      ok(await act(id, 'resume', {}, ravi));
      const again = await record(id);
      assert.equal(again.job.heldAt, null);
      assert.ok(Math.abs(again.job.heldSeconds - 3600) < 5);
    });
    await check('citizens and the public never see a hold', async () => {
      const own = JSON.stringify(ok(await api.call(citizen, 'GET', `/reports/${reportId}`)));
      const open = JSON.stringify(ok(await api.call(null, 'GET', `/incidents/public/${id}`)));
      const steps = JSON.stringify(ok(await api.call(citizen, 'GET', `/reports/${reportId}/timeline`)));
      for (const text of [own, open, steps]) for (const word of ['asphalt', 'HOLD', 'ravi', ravi.id, 'Nearest crew']) assert.ok(!text.includes(word), `${word} is visible`);
    });
    await check('a new plan for the same person keeps the progress and ends the hold', async () => {
      ok(await act(id, 'hold', { reason: 'Waiting for the roller' }));
      ok(await give(id, ravi, { dueOn: day(4), reason: 'Roller comes on Friday' }));
      const { job, status } = await record(id);
      assert.equal(status, 'IN_PROGRESS');
      assert.ok(job.startedAt);
      assert.equal(job.heldAt, null);
      assert.equal(job.note, 'Roller comes on Friday');
      assert.ok((await audited(id)).includes('WORK_PLAN_CHANGED'));
    });
    await check('giving the job to someone else starts it again and tells both', async () => {
      ok(await give(id, meena, { dueOn: day(3) }));
      const { job, status, assignee } = await record(id);
      assert.deepEqual([status, assignee.id, job.startedAt, job.heldSeconds], ['ASSIGNED', meena.id, null, 0]);
      refused(await api.call(ravi, 'GET', `/incidents/${id}`), 404, 'NOT_FOUND');
      for (let count = 0; count < 200 && await processOneOutboxEvent(pool); count += 1);
      const heard = async (user: Actor) => (await api.prisma.notification.findMany({ where: { userId: user.id, incidentId: id } })).map((row) => row.type);
      assert.ok((await heard(ravi)).includes('JOB_MOVED'));
      assert.ok((await heard(meena)).includes('WORKER_ASSIGNED'));
      assert.ok(!(await heard(officer)).includes('WORKER_ASSIGNED'), 'nobody is told about their own step');
      assert.ok(!(await heard(citizen)).some((type) => /HOLD|PLAN|RESUMED|MOVED/.test(type)));
    });
    await check('a priority set by hand has an end, and the calculated one returns', async () => {
      ok(await act(id, 'priority-override', { level: 'CRITICAL', reason: 'Festival route today', expiresAt: `${day(3)}T18:29:59Z` }));
      assert.equal((await record(id)).priority, 'CRITICAL');
      await api.prisma.$executeRaw`UPDATE priority_overrides SET expires_at=NOW()-INTERVAL '1 minute' WHERE incident_id=${id}::uuid`;
      await Promise.all([endExpiredOverrides(api.prisma), endExpiredOverrides(api.prisma)]);
      assert.equal((await record(id)).priority, 'MEDIUM');
      assert.equal((await audited(id)).filter((type) => type === 'PRIORITY_OVERRIDE_EXPIRED').length, 1);
    });
    await check('the history says who, what and why, and the audit chain is intact', async () => {
      const { timeline } = await record(id);
      const find = (type: string) => timeline.find((event: { eventType: string }) => event.eventType === type);
      assert.equal(find('WORK_ON_HOLD').metadata.reason, 'No asphalt until Friday');
      assert.equal(find('PRIORITY_CHANGED').actorRole, 'WARD_OFFICER');
      assert.ok(find('WORKER_ASSIGNED').workerEmail.startsWith('field_worker'));
      assert.ok(find('DEPARTMENT_ROUTED').metadata.departmentName);
      assert.equal(ok(await api.call(boss, 'GET', `/incidents/${id}/audit/integrity`)).data.integrity.valid, true);
    });
    await check('reading and deciding are two rights', async () => {
      const second = await api.user(UserRole.WARD_OFFICER, scope);
      const owner = (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).triageOwnerId;
      assert.equal(owner, officer.id);
      assert.equal((await record(id)).mayDecide, true);
      assert.equal((await record(id, second)).mayDecide, false);
      refused(await act(id, 'hold', { reason: 'Not mine to decide' }, second), 403, 'FORBIDDEN');
      refused(await api.call(stranger, 'GET', `/incidents/${id}`), 404, 'NOT_FOUND');
    });
    await check('sending the repair ends a hold', async () => {
      ok(await api.call(meena, 'POST', `/incidents/${id}/start`));
      ok(await act(id, 'hold', { reason: 'Rain, back in an hour' }, meena));
      const form = new FormData();
      form.set('photo', await photo(), 'done.jpg');
      for (const [key, value] of Object.entries({ resolvedNotes: 'Filled and level.', latitude: String(spots[0].lat), longitude: String(spots[0].lng), idempotencyKey: crypto.randomUUID() })) form.set(key, value);
      ok(await api.call(meena, 'POST', `/incidents/${id}/resolution-submissions`, form));
      const { job, resolutionSubmissions: [sent] } = await record(id);
      assert.equal(job.heldAt, null);
      assert.ok(sent.metersAway < 200);
      refused(await act(id, 'hold', { reason: 'Too late to wait' }), 409, 'INVALID_STATE');
      refused(await give(id, ravi), 409, 'INVALID_STATE');
    });
  } finally {
    await pool.end();
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nIncident record FAILED (${failed})` : '\nIncident record passed');
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
