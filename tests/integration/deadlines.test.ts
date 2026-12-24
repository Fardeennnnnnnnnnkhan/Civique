import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { addHours, rulesFor, runDeadlines } from '../../services/api/src/services/deadlines';
import { sendMorningSummaries } from '../../services/api/src/services/clockwork';

/** Module 9: one clock per problem, each person told once per step, a pause that ends, and notices people choose. */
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
  const HOUR = 3_600_000, day = (ahead: number) => new Date(Date.now() + 5.5 * HOUR + ahead * 24 * HOUR).toISOString().slice(0, 10);
  try {
    // Demo accounts of the seed would be told as well. This suite counts its own people only.
    await api.prisma.user.updateMany({ where: { email: { startsWith: 'demo.' } }, data: { active: false } });
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
    const cityId = ward.zone.cityId, scope = { cityId, zoneId: ward.zoneId, wardId: ward.id };
    const spots = await pointsInside(ward.id, ward.boundary, 6);
    const roads = await api.prisma.department.findFirstOrThrow({ where: { name: 'Public Works Department' } });
    const citizen = await api.user(UserRole.CITIZEN), officer = await api.user(UserRole.WARD_OFFICER, scope), worker = await api.user(UserRole.FIELD_WORKER, scope);
    const head = await api.user(UserRole.DEPARTMENT_HEAD, { cityId, departmentId: roads.id }), zonal = await api.user(UserRole.ZONAL_OFFICER, { cityId, zoneId: ward.zoneId });
    const chief = await api.user(UserRole.COMMISSIONER, { cityId }), boss = await api.user(UserRole.SUPER_ADMIN), lost = await api.user(UserRole.ZONAL_OFFICER, { cityId });
    const act = (id: string, command: string, body: Record<string, unknown> = {}, actor = officer) => api.call(actor, 'POST', `/incidents/${id}/${command}`, body);
    const send = async (spot: number, change: Record<string, string> = {}, actor: Actor | null = citizen) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: `Hole ${spot}`, description: 'A deep hole beside the gate.', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1', ...change })) data.set(key, value);
      const { data: sent } = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(sent.incidentId);
      return sent as { incidentId: string; reportId: string; trackingId: string };
    };
    const row = (id: string) => api.prisma.incident.findUniqueOrThrow({ where: { id } });
    const setDeadline = async (id: string, at: Date) => { await api.prisma.incident.update({ where: { id }, data: { slaDeadline: at, slaBreached: false } }); await api.prisma.incidentSla.update({ where: { incidentId: id }, data: { deadlineAt: at, skipsDaysOff: false } }); };
    const steps = async (id: string) => (await api.prisma.deadlineNotice.findMany({ where: { incidentId: id }, orderBy: { createdAt: 'asc' } })).map((notice) => `${notice.round}${notice.step}:${notice.toldRole}`);
    const deliver = async () => { for (let count = 0; count < 400 && await processOneOutboxEvent(pool); count += 1); };
    const heard = async (user: Actor, id?: string) => (await api.prisma.notification.findMany({ where: { userId: user.id, ...(id ? { incidentId: id } : {}) }, orderBy: { createdAt: 'asc' } })).map((notice) => notice.type);
    const mails = async (user: Actor) => { const { email } = await api.prisma.user.findUniqueOrThrow({ where: { id: user.id } }); return (await api.prisma.job.findMany({ where: { type: 'ACCOUNT_EMAIL', payload: { path: ['to'], equals: email! } } })).map((job) => job.payload as Record<string, unknown>); };

    const first = await send(0);
    const id = first.incidentId;
    await check('the clock counts from the first report by the hours of the department', async () => {
      const rules = await rulesFor(api.prisma, cityId);
      const made = await row(id);
      assert.equal(made.slaDeadline!.getTime(), addHours(made.createdAt, roads.defaultSlaHours, true, rules).getTime());
      ok(await act(id, 'confirm-classification', { category: 'WATER_LEAK', reason: 'Water at the base' }));
      const other = await row(id);
      const water = await api.prisma.department.findUniqueOrThrow({ where: { id: other.departmentId! } });
      assert.notEqual(water.defaultSlaHours, roads.defaultSlaHours);
      assert.equal(other.slaDeadline!.getTime(), addHours(made.createdAt, water.defaultSlaHours, true, rules).getTime());
      ok(await act(id, 'confirm-classification', { category: 'POTHOLE', reason: 'It is a hole after all' }));
      ok(await act(id, 'acknowledge'));
      ok(await act(id, 'assign-worker', { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() }));
    });
    await check('each step tells the right person once, and the job stays where it is', async () => {
      const now = new Date();
      await setDeadline(id, new Date(now.getTime() + 3 * HOUR));
      await Promise.all([runDeadlines(now), runDeadlines(now)]);
      assert.deepEqual(await steps(id), ['1WARN:WARD_OFFICER']);
      await runDeadlines(new Date(now.getTime() + 4 * HOUR));
      assert.equal((await row(id)).slaBreached, true);
      await runDeadlines(new Date(now.getTime() + 28 * HOUR));
      await Promise.all([1, 2, 3].map(() => runDeadlines(new Date(now.getTime() + 52 * HOUR))));
      assert.deepEqual(await steps(id), ['1WARN:WARD_OFFICER', '1DUE:DEPARTMENT_HEAD', '1ZONE:ZONAL_OFFICER', '1CITY:COMMISSIONER']);
      const after = await row(id);
      assert.deepEqual([after.status, after.assignedTo], ['ASSIGNED', worker.id]);
      await deliver();
      const late = async (user: Actor) => (await heard(user, id)).filter((type) => type.startsWith('DEADLINE'));
      assert.deepEqual([await late(head), await late(zonal), await late(chief)], [['DEADLINE_PASSED'], ['DEADLINE_LATE'], ['DEADLINE_VERY_LATE']]);
      assert.ok((await heard(officer, id)).includes('DEADLINE_WARNED') && (await heard(worker, id)).includes('DEADLINE_WARNED'));
      assert.ok(!(await heard(citizen, id)).some((type) => type.startsWith('DEADLINE')));
      assert.equal(ok(await api.call(boss, 'GET', `/incidents/${id}/audit/integrity`)).data.integrity.valid, true);
    });
    await check('without a department head the zonal officer hears it at once', async () => {
      const lamp = await send(1, { category: 'STREETLIGHT' });
      await setDeadline(lamp.incidentId, new Date(Date.now() - HOUR));
      await runDeadlines();
      assert.deepEqual(await steps(lamp.incidentId), ['1DUE:ZONAL_OFFICER']);
    });
    await check('a pause needs the right, a reason and a later day', async () => {
      const body = { reason: 'Waiting for the road-cutting permit', until: day(3) };
      refused(await act(id, 'deadline/pause', body), 403, 'FORBIDDEN');
      refused(await act(id, 'deadline/pause', body, lost), 404, 'NOT_FOUND');
      refused(await act(id, 'deadline/pause', { ...body, reason: 'wait' }, head), 400, 'REASON_REQUIRED');
      for (const until of [day(0), day(-1), 'soon', undefined]) refused(await act(id, 'deadline/pause', { ...body, until }, head), 400, 'INVALID_DATE');
      for (const path of [`/sla/${id}/pause`, `/sla/${id}/resume`]) assert.equal((await api.call(head, 'POST', path, { reason: 'Old way' })).status, 410);
      const both = await Promise.all([head, zonal].map((actor) => act(id, 'deadline/pause', body, actor)));
      assert.deepEqual(both.map((result) => result.status).sort(), [200, 409]);
    });
    await check('a paused problem is late nowhere; citizens learn that it waits, not why', async () => {
      const { incident } = ok(await api.call(head, 'GET', `/incidents/${id}`)).data;
      assert.deepEqual([incident.slaDeadline, incident.slaBreached, incident.deadlinePause.reason, incident.mayPause], [null, false, 'Waiting for the road-cutting permit', true]);
      assert.ok(!ok(await api.call(officer, 'GET', '/incidents/admin-queue?view=risk')).data.incidents.some((item: { id: string }) => item.id === id));
      const report = ok(await api.call(citizen, 'GET', `/reports/${first.reportId}`)).report;
      assert.equal(new Date(report.pausedUntil).getTime(), new Date(`${day(3)}T00:00:00+05:30`).getTime());
      assert.ok(!JSON.stringify(report).includes('permit'));
      const { rows, counts } = ok(await api.call(head, 'GET', '/sla/deadlines?tab=paused')).data;
      assert.equal(counts.paused, 1);
      assert.deepEqual([rows[0].id, rows[0].paused.reason, rows[0].mayPause], [id, 'Waiting for the road-cutting permit', true]);
      assert.equal(ok(await api.call(officer, 'GET', '/sla/deadlines?tab=paused')).data.rows[0].mayPause, false);
      assert.equal(ok(await api.call(lost, 'GET', '/sla/deadlines?tab=paused')).data.counts.paused, 0);
      refused(await api.call(citizen, 'GET', '/sla/deadlines'), 403, 'FORBIDDEN');
    });
    await check('the clock starts again by itself with the time that was left', async () => {
      const second = await send(2);
      const left = 10 * HOUR;
      await setDeadline(second.incidentId, new Date(Date.now() + left));
      ok(await act(second.incidentId, 'deadline/pause', { reason: 'Festival on this road', until: day(1) }, chief));
      const morning = new Date(`${day(1)}T00:00:00+05:30`);
      await runDeadlines(new Date(morning.getTime() - 1000));
      assert.equal((await row(second.incidentId)).slaDeadline, null);
      await runDeadlines(morning);
      const again = await row(second.incidentId);
      assert.ok(Math.abs(again.slaDeadline!.getTime() - morning.getTime() - left) < 3000);
      assert.equal(again.deadlinePausedAt, null);
      ok(await act(id, 'deadline/resume', {}, head));
      refused(await act(id, 'deadline/resume', {}, head), 409, 'INVALID_STATE');
    });
    await check('"not fixed" starts a new clock, and people are told again when that one runs out', async () => {
      await api.prisma.incident.update({ where: { id }, data: { status: 'CITIZEN_CONFIRMATION', citizenConfirmationDeadline: new Date(Date.now() + HOUR), slaDeadline: new Date(Date.now() - 90 * HOUR) } });
      await runDeadlines();
      const before = await steps(id);
      ok(await act(id, 'confirm-resolution', { action: 'DISPUTE', notes: 'Still open', idempotencyKey: crypto.randomUUID() }, citizen));
      const fresh = await row(id);
      assert.ok(fresh.slaDeadline! > new Date() && !fresh.slaBreached);
      await setDeadline(id, new Date(Date.now() - HOUR));
      await runDeadlines();
      assert.deepEqual((await steps(id)).slice(before.length), ['2DUE:DEPARTMENT_HEAD']);
    });
    await check('a critical problem never rests', async () => {
      const third = await send(3);
      const made = await row(third.incidentId);
      ok(await act(third.incidentId, 'priority-override', { level: 'CRITICAL', reason: 'Beside a school' }));
      await api.prisma.incidentSla.update({ where: { incidentId: third.incidentId }, data: { skipsDaysOff: true } });
      await api.prisma.incident.update({ where: { id: third.incidentId }, data: { slaDeadline: new Date(Date.now() + 20 * HOUR) } });
      await runDeadlines();
      assert.equal((await row(third.incidentId)).slaDeadline!.getTime(), made.createdAt.getTime() + roads.defaultSlaHours * HOUR);
    });
    await check('the history says who was told, only for the own area', async () => {
      const { events } = ok(await api.call(head, 'GET', '/sla/deadlines/history')).data;
      const passed = events.find((event: { eventType: string; incident: { id: string } }) => event.eventType === 'DEADLINE_PASSED' && event.incident.id === id);
      assert.equal(passed.toldRole, 'DEPARTMENT_HEAD');
      assert.equal(ok(await api.call(lost, 'GET', '/sla/deadlines/history')).data.events.length, 0);
    });
    await check('people choose what they get; a deadline always arrives in the app', async () => {
      await deliver();
      const read = async (actor: Actor) => ok(await api.call(actor, 'GET', '/notifications/preferences')).data.preferences;
      assert.deepEqual((await read(officer)).choices.answer, { app: true, email: false });
      ok(await api.call(officer, 'PATCH', '/notifications/preferences', { choices: { work: { app: false }, answer: { email: true }, deadline: { app: false, email: false } } }));
      assert.deepEqual([(await read(officer)).choices.work, (await read(officer)).choices.deadline], [{ app: false, email: true }, { app: true, email: false }]);
      for (const bad of [{ choices: { work: { sms: true } } }, { choices: { gossip: { app: true } } }, { colour: 'red' }]) refused(await api.call(officer, 'PATCH', '/notifications/preferences', bad), 400, 'VALIDATION_ERROR');
      refused(await api.call(officer, 'PATCH', '/notifications/preferences', { oversight: true }), 403, 'FORBIDDEN');
      const [seen, sent] = [(await heard(officer)).length, (await mails(officer)).length];
      ok(await api.call(officer, 'PATCH', '/account', { locale: 'hi' }));
      // The city sends no email about new reports unless an admin switches it on.
      const quiet = await send(3);
      await deliver();
      assert.deepEqual([(await heard(officer)).length, (await mails(officer)).length], [seen, sent], quiet.incidentId);
      await api.prisma.citySettings.upsert({ where: { cityId }, update: { alerts: { staff: { newReport: { app: true, email: true } } } }, create: { cityId, alerts: { staff: { newReport: { app: true, email: true } } } } });
      const fourth = await send(4);
      await deliver();
      assert.equal((await heard(officer)).length, seen, 'work is off in the app');
      const news = (await mails(officer)).slice(sent);
      assert.deepEqual(news.map((mail) => [mail.template, mail.locale, mail.trackingNumber]), [['STAFF_NOTICE', 'hi', fourth.trackingId]]);
      assert.match(String(news[0].title), /[\u0900-\u097F]/);
      await api.prisma.citySettings.deleteMany({ where: { cityId } });
    });
    await check('nobody is told about their own step, and each role gets its own page', async () => {
      const fifth = await send(5);
      ok(await act(fifth.incidentId, 'confirm-classification', { category: 'POTHOLE', reason: 'Visible in the photo' }));
      ok(await act(fifth.incidentId, 'assign-worker', { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() }));
      ok(await act(fifth.incidentId, 'hold', { reason: 'Two bags of cold asphalt' }, worker));
      await deliver();
      assert.deepEqual(await heard(officer, fifth.incidentId), ['WORK_ON_HOLD']);
      assert.ok(!(await heard(worker, fifth.incidentId)).includes('WORK_ON_HOLD'));
      const list = async (actor: Actor, query = '') => ok(await api.call(actor, 'GET', `/notifications${query}`)).data.notifications as Array<Record<string, any>>;
      const hold = (await list(officer)).find((notice) => notice.type === 'WORK_ON_HOLD')!;
      assert.deepEqual([hold.link, hold.data.words, hold.incident.publicTrackingId], [`/admin/incidents/${fifth.incidentId}`, 'Two bags of cold asphalt', fifth.trackingId]);
      assert.equal((await list(worker)).find((notice) => notice.incidentId === fifth.incidentId)!.link, `/admin/worker?job=${fifth.incidentId}`);
      ok(await api.call(officer, 'POST', `/notifications/${hold.id}/read`));
      assert.ok(!(await list(officer, '?unread=true')).some((notice) => notice.id === hold.id));
      assert.ok(!JSON.stringify(await list(citizen)).includes('asphalt'));
    });
    await check('one summary on a working morning, none on a Sunday', async () => {
      const monday = new Date('2027-01-04T08:10:00+05:30');
      const count = async () => (await mails(officer)).filter((mail) => mail.template === 'STAFF_DIGEST').length;
      await sendMorningSummaries(new Date('2027-01-03T08:10:00+05:30'));
      await sendMorningSummaries(new Date('2027-01-04T07:50:00+05:30'));
      assert.equal(await count(), 0);
      await Promise.all([sendMorningSummaries(monday), sendMorningSummaries(monday)]);
      await sendMorningSummaries(new Date('2027-01-04T10:00:00+05:30'));
      assert.equal(await count(), 1);
      ok(await api.call(officer, 'PATCH', '/notifications/preferences', { choices: { digest: { email: false } } }));
      await sendMorningSummaries(new Date('2027-01-05T08:10:00+05:30'));
      assert.equal(await count(), 1);
      assert.equal((await mails(lost)).length, 0, 'nothing waits, so no email');
    });
  } finally {
    await pool.end();
    await api.prisma.user.updateMany({ where: { email: { startsWith: 'demo.' } }, data: { active: true } });
    for (const table of ['resolution_decisions', 'resolution_submissions', 'work_orders']) await api.prisma.$executeRawUnsafe(`DELETE FROM ${table} WHERE incident_id=ANY($1::uuid[])`, incidentIds);
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nDeadlines FAILED (${failed})` : '\nDeadlines passed');
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
