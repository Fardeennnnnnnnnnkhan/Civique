import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { canJoinRoom, type RealtimeRoom } from '../../services/api/src/utils/socket';
import { csvCell } from '../../services/api/src/services/officialQueue';

/** Module 5: officials see their own area only, find what needs them, and join the same problem without leaving an empty one. */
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
  try {
    const free = { users: { none: {} }, incidents: { none: {} } };
    const ward = await api.prisma.ward.findFirstOrThrow({ where: free, orderBy: { id: 'asc' }, include: { zone: true } });
    const other = await api.prisma.ward.findFirstOrThrow({ where: { ...free, id: { not: ward.id }, zoneId: { not: ward.zoneId }, zone: { cityId: ward.zone.cityId } }, orderBy: { id: 'asc' }, include: { zone: true } });
    const cityId = ward.zone.cityId;
    const [first, second, third] = await pointsInside(ward.id, ward.boundary, 3);
    const [elsewhere] = await pointsInside(other.id, other.boundary, 1);
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, { wardId: ward.id });
    const otherOfficer = await api.user(UserRole.WARD_OFFICER, { wardId: other.id });
    // Accounts carry their whole address in practice. Only the part that matches the role may count.
    const zonal = await api.user(UserRole.ZONAL_OFFICER, { cityId, zoneId: other.zoneId });
    const cityAdmin = await api.user(UserRole.CITY_ADMIN, { cityId });
    const lost = await api.user(UserRole.WARD_OFFICER);
    const boss = await api.user(UserRole.SUPER_ADMIN);
    const send = async (at: { lat: number; lng: number }, change: Record<string, string> = {}, actor: Actor | null = citizen) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: 'Deep hole', description: 'A deep hole beside the school gate.', category: 'POTHOLE', latitude: String(at.lat), longitude: String(at.lng), consentVersion: 'civique-report-consent-v1', ...change })) data.set(key, value);
      const body = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(body.data.incidentId);
      return body.data as { incidentId: string; reportId: string; trackingId: string };
    };
    const near = (at: { lat: number; lng: number }, metres: number) => ({ lat: at.lat + metres / 111_320, lng: at.lng });
    const old = await send(first, { title: 'Broken road by the school' });
    const fresh = await send(near(first, 20), { title: 'Hole near the gate' });
    const lamp = await send(second, { title: '=HYPERLINK("http://bad.invalid")', category: 'STREETLIGHT', landmark: 'Blue water tank' });
    const far = await send(elsewhere, { title: 'Hole in the other ward' });
    const queue = async (actor: Actor, query = '') => ok(await api.call(actor, 'GET', `/incidents/admin-queue?${query}`)).data;
    const ids = (page: { incidents: Array<{ id: string }> }) => page.incidents.map((row) => row.id).filter((id) => incidentIds.includes(id)).sort();
    const sorted = (...items: Array<{ incidentId: string }>) => items.map((item) => item.incidentId).sort();
    const status = async (id: string) => (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).status;

    await check('each role sees only its own area, everywhere', async () => {
      assert.deepEqual(ids(await queue(officer, 'view=all')), sorted(old, fresh, lamp));
      assert.deepEqual(ids(await queue(otherOfficer, 'view=all')), sorted(far));
      assert.deepEqual(ids(await queue(zonal, 'view=all')), sorted(far));
      assert.deepEqual(ids(await queue(cityAdmin, 'view=all&limit=100')), sorted(old, fresh, lamp, far));
      assert.equal((await queue(lost, 'view=all')).pagination.total, 0, 'an official without an area sees nothing');
      const [road, light] = await Promise.all([old, lamp].map(({ incidentId }) => api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } })));
      assert.ok(road.departmentId && light.departmentId && road.departmentId !== light.departmentId, 'the two problems belong to different departments');
      const head = await api.user(UserRole.DEPARTMENT_HEAD, { cityId, departmentId: light.departmentId });
      const heads = ids(await queue(head, 'view=all&limit=100'));
      assert.ok(heads.includes(lamp.incidentId) && !heads.includes(old.incidentId), 'a department head sees only the department');
      refused(await api.call(head, 'GET', `/incidents/${old.incidentId}`), 404, 'NOT_FOUND');
      assert.ok(!(await canJoinRoom(`city:${cityId}` as RealtimeRoom, { id: head.id })));
      assert.deepEqual(ids(await queue(await api.user(UserRole.COMMISSIONER, { cityId }), 'view=all&limit=100')), sorted(old, fresh, lamp, far));
      assert.equal(ids(await queue(await api.user(UserRole.COMMISSIONER), 'view=all')).length, 0);
      // A field worker works from Today, not from the queue, and reads only what is assigned to them.
      const worker = await api.user(UserRole.FIELD_WORKER, { cityId, wardId: ward.id });
      const listed = await api.call(worker, 'GET', '/incidents/admin-queue?view=all');
      assert.ok(listed.status === 403 || ids(listed.body.data).length === 0, 'nothing is assigned to this worker');
      refused(await api.call(worker, 'GET', `/incidents/${old.incidentId}`), 404, 'NOT_FOUND');
      assert.equal(ok(await api.call(lost, 'GET', '/incidents/overview')).data.views.all, 0);
      assert.equal(ok(await api.call(lost, 'GET', '/reviews')).data.pagination.total, 0);
      // Asking for another area's incident by name finds nothing either.
      assert.equal((await queue(otherOfficer, `search=${old.trackingId}`)).pagination.total, 0);
      refused(await api.call(otherOfficer, 'GET', `/incidents/${old.incidentId}`), 404, 'NOT_FOUND');
      refused(await api.call(otherOfficer, 'GET', `/reviews/duplicates/${old.trackingId}`), 404, 'NOT_FOUND');
      for (const path of ['/incidents/admin-queue', '/incidents/admin-queue/export', '/incidents/overview', '/reviews', `/reviews/duplicates/${old.trackingId}`]) {
        assert.equal((await api.call(citizen, 'GET', path)).status, 403, `${path} for a citizen`);
        assert.equal((await api.call(null, 'GET', path)).status, 401, `${path} signed out`);
      }
    });

    await check('live updates follow the same areas', async () => {
      const allowed = (actor: Actor, room: string) => canJoinRoom(room as RealtimeRoom, { id: actor.id });
      assert.ok(await allowed(officer, `ward:${ward.id}`));
      assert.ok(await allowed(officer, `incident:${old.incidentId}`));
      assert.ok(await allowed(citizen, `incident:${old.incidentId}`), 'the person who reported it');
      assert.ok(await allowed(cityAdmin, `city:${cityId}`));
      assert.ok(await allowed(boss, `ward:${ward.id}`));
      assert.ok(!(await allowed(otherOfficer, `incident:${old.incidentId}`)));
      assert.ok(!(await allowed(otherOfficer, `ward:${ward.id}`)));
      assert.ok(!(await allowed(zonal, `city:${cityId}`)), 'a zone official may not follow the whole city');
      assert.ok(!(await allowed(lost, `incident:${old.incidentId}`)));
      assert.ok(!(await allowed(officer, `user:${citizen.id}`)));
      assert.ok(!(await canJoinRoom(`ward:${ward.id}`, undefined)));
      await api.prisma.user.update({ where: { id: lost.id }, data: { active: false } });
      assert.ok(!(await allowed(lost, `user:${lost.id}`)), 'a closed account');
    });

    await check('the queue is searched, filtered, sorted and paged by the server', async () => {
      assert.deepEqual(ids(await queue(officer, `search=${encodeURIComponent('blue water')}`)), sorted(lamp), 'by landmark');
      assert.deepEqual(ids(await queue(officer, `search=${fresh.reportId}`)), sorted(fresh), 'by report');
      assert.deepEqual(ids(await queue(officer, 'view=all&category=STREETLIGHT')), sorted(lamp));
      assert.deepEqual(ids(await queue(officer, 'view=triage&status=AI_REVIEW')), sorted(old, fresh, lamp));
      assert.deepEqual(ids(await queue(officer, 'view=closed')), []);
      const names = async (query: string) => (await queue(officer, query)).incidents.map((row: any) => row.title);
      assert.deepEqual(await names('view=all&sort=title'), ['=HYPERLINK("http://bad.invalid")', 'Broken road by the school', 'Hole near the gate']);
      assert.deepEqual([...await names('view=all&sort=title&limit=2'), ...await names('view=all&sort=title&limit=2&page=2')], await names('view=all&sort=title'), 'pages neither repeat nor skip');
      for (const sort of ['created', 'status', 'priority', 'deadline', 'reports', 'worker']) for (const direction of ['asc', 'desc']) assert.equal((await queue(officer, `view=all&sort=${sort}&direction=${direction}`)).incidents.length, 3, sort);
      const page = await queue(officer, 'view=all&limit=2');
      assert.deepEqual([page.pagination.total, page.pagination.hasMore, page.views.all, page.views.triage, page.categories], [3, true, 3, 3, ['POTHOLE', 'STREETLIGHT']]);
      for (const wrong of ['view=mine', 'status=GONE', 'priority=TOP', 'photo=maybe', 'sort=id', 'direction=up']) refused(await api.call(officer, 'GET', `/incidents/admin-queue?${wrong}`), 400, 'INVALID_FILTER');
    });

    await check('a photo nobody judged is never called real', async () => {
      assert.deepEqual(ids(await queue(officer, 'view=all&photo=none')), sorted(old, fresh, lamp));
      await api.prisma.aiAnalysis.updateMany({ where: { reportId: lamp.reportId }, data: { status: 'COMPLETED', confidence: 0.81, category: 'STREETLIGHT', result: { authenticity: { verdict: 'SUSPICIOUS' }, category_rationale: 'A lamp post.', visual_observations: ['Lamp'] } } });
      assert.deepEqual(ids(await queue(officer, 'view=all&photo=doubt')), sorted(lamp));
      assert.deepEqual(ids(await queue(officer, 'view=all&photo=real')), []);
      const incident = ok(await api.call(officer, 'GET', `/incidents/${lamp.incidentId}`)).data.incident;
      assert.deepEqual(incident.reports[0].analysis, { category: 'STREETLIGHT', confidence: 0.81, status: 'COMPLETED', photo: 'doubt', rationale: 'A lamp post.', observations: ['Lamp'] });
      assert.equal(ok(await api.call(officer, 'GET', `/incidents/${old.incidentId}`)).data.incident.reports[0].analysis.photo, 'none');
    });

    await check('the export holds the list, no citizen, and no formulas', async () => {
      const csv = String(ok(await api.call(officer, 'GET', '/incidents/admin-queue/export?view=all')));
      assert.equal(csv.trim().split('\r\n').length, 4);
      assert.ok(csv.includes(old.trackingId) && !csv.includes(far.trackingId) && !csv.includes('citizen-'));
      assert.ok(csv.includes(`"'=HYPERLINK(""http://bad.invalid"")"`), csv);
      assert.equal(csvCell('a "b"\nc'), '"a ""b"" c"');
    });

    const tasks = async (actor: Actor, query = '') => ok(await api.call(actor, 'GET', `/reviews?${query}`)).data;
    await check('review tasks are the open questions, and "only mine" means mine', async () => {
      const all = await tasks(officer);
      assert.deepEqual([all.counts.all, all.counts.type, all.counts.same], [4, 3, 1]);
      const [same] = (await tasks(officer, 'type=same')).tasks;
      assert.deepEqual([same.incidentId, same.matches, Math.abs(same.meters - 20) <= 1], [fresh.incidentId, 1, true], 'the newer one is asked about');
      assert.deepEqual([same.owner.you, all.tasks.every((task: any) => task.dueAt)], [true, true]);
      assert.equal((await tasks(officer, 'mine=true')).counts.all, 4);
      assert.equal((await tasks(cityAdmin, 'mine=true')).counts.all, 0);
      assert.equal(ok(await api.call(officer, 'GET', '/incidents/overview')).data.reviews, 4);
      refused(await api.call(officer, 'GET', '/reviews?type=other'), 400, 'VALIDATION_ERROR');
      await api.prisma.incident.update({ where: { id: lamp.incidentId }, data: { status: 'CITIZEN_CONFIRMATION', citizenConfirmationDeadline: new Date(Date.now() + 60_000) } });
      assert.equal((await tasks(officer)).counts.timeout, 0, 'the citizen still has time');
      await api.prisma.incident.update({ where: { id: lamp.incidentId }, data: { citizenConfirmationDeadline: new Date(Date.now() - 60_000) } });
      assert.equal((await tasks(officer)).counts.timeout, 1);
      await api.prisma.incident.update({ where: { id: lamp.incidentId }, data: { status: 'OPEN', citizenConfirmationDeadline: null } });
    });

    const decide = (actor: Actor, source: string, targetId: string, decision: string, reason = 'The same hole, seen from the gate.') => api.call(actor, 'POST', `/reviews/duplicates/${source}/decision`, { targetId, decision, reason });
    const undo = (actor: Actor, source: string, reason = 'They are two holes.') => api.call(actor, 'POST', `/reviews/duplicates/${source}/undo`, { reason });
    const drain = async () => { for (let count = 0; count < 400 && await processOneOutboxEvent(pool); count += 1); };

    await check('only the right official may join, with a reason, and only the same kind of open problem nearby', async () => {
      const page = ok(await api.call(officer, 'GET', `/reviews/duplicates/${fresh.trackingId}`)).data;
      assert.deepEqual([page.source.id, page.open, page.canDecide, page.matches.map((match: any) => match.id), page.matches[0].veryLikely, page.matches[0].samePhoto], [fresh.incidentId, true, true, [old.incidentId], true, false]);
      assert.ok(page.source.photoUrl && page.matches[0].photoUrl);
      refused(await decide(otherOfficer, fresh.incidentId, old.incidentId, 'JOIN'), 404, 'NOT_FOUND');
      assert.equal((await decide(citizen, fresh.incidentId, old.incidentId, 'JOIN')).status, 403);
      refused(await decide(officer, fresh.incidentId, old.incidentId, 'JOIN', 'Same'), 400, 'VALIDATION_ERROR');
      refused(await decide(officer, fresh.incidentId, lamp.incidentId, 'JOIN'), 409, 'INVALID_STATE');
      refused(await decide(officer, fresh.incidentId, fresh.incidentId, 'JOIN'), 409, 'INVALID_STATE');
      refused(await decide(officer, fresh.incidentId, far.incidentId, 'JOIN'), 404, 'NOT_FOUND');
      assert.equal(await status(fresh.incidentId), 'AI_REVIEW');
      const colleague = await api.user(UserRole.WARD_OFFICER, { wardId: ward.id });
      assert.equal(ok(await api.call(colleague, 'GET', `/reviews/duplicates/${fresh.trackingId}`)).data.canDecide, false);
      refused(await decide(colleague, fresh.incidentId, old.incidentId, 'JOIN'), 403, 'FORBIDDEN');
      await api.prisma.user.update({ where: { id: colleague.id }, data: { active: false } });
    });

    await check('joining leaves no empty open problem, and the citizen can follow it', async () => {
      const before = await api.prisma.incident.findUniqueOrThrow({ where: { id: old.incidentId } });
      const results = await Promise.all([decide(officer, fresh.incidentId, old.incidentId, 'JOIN'), decide(officer, fresh.incidentId, old.incidentId, 'JOIN')]);
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 409], 'two clicks join once');
      const [source, target] = await Promise.all([fresh.incidentId, old.incidentId].map((id) => api.prisma.incident.findUniqueOrThrow({ where: { id }, include: { reports: true } })));
      assert.deepEqual([source.status, source.reportCount, source.reports.length], ['DUPLICATE', 0, 0]);
      assert.deepEqual([target.reportCount, target.reports.length, target.beforePhotoUrls.length], [2, 2, before.beforePhotoUrls.length + 1]);
      assert.equal(await api.prisma.incident.count({ where: { id: { in: incidentIds }, status: { notIn: ['DUPLICATE', 'REJECTED', 'RESOLVED'] }, reports: { none: {} } } }), 0);
      const events = (await api.prisma.auditLog.findMany({ where: { incidentId: { in: [fresh.incidentId, old.incidentId] } } })).map((row) => row.eventType);
      assert.ok(events.includes('JOINED_AS_DUPLICATE') && events.includes('DUPLICATE_ADDED'));
      assert.equal((await tasks(officer)).counts.same, 0);
      await drain();
      // Both the report and links sent before the join lead to the open problem.
      for (const id of [fresh.reportId, fresh.incidentId]) {
        const report = ok(await api.call(citizen, 'GET', `/reports/${id}`)).report;
        assert.deepEqual([report.id === fresh.reportId, report.joinedTrackingId, report.updates.some((item: any) => item.type === 'REPORT_JOINED')], [true, old.trackingId, true]);
      }
      assert.ok(!ok(await api.call(citizen, 'GET', `/reports/${old.reportId}`)).report.updates.some((item: any) => item.type === 'REPORT_JOINED'), 'the first report was not joined to anything');
      assert.equal(await api.prisma.notification.count({ where: { userId: citizen.id, type: 'REPORT_JOINED' } }), 1);
      const page = ok(await api.call(officer, 'GET', `/reviews/duplicates/${fresh.trackingId}`)).data;
      assert.deepEqual([page.open, page.joined.trackingId], [false, old.trackingId]);
    });

    await check('a join can be undone, and then everything is as before', async () => {
      refused(await undo(officer, fresh.incidentId, 'No'), 400, 'VALIDATION_ERROR');
      refused(await undo(otherOfficer, fresh.incidentId), 404, 'NOT_FOUND');
      ok(await undo(officer, fresh.incidentId));
      refused(await undo(officer, fresh.incidentId), 404, 'NOT_FOUND');
      const [source, target] = await Promise.all([fresh.incidentId, old.incidentId].map((id) => api.prisma.incident.findUniqueOrThrow({ where: { id }, include: { reports: true } })));
      assert.deepEqual([source.status, source.reportCount, source.reports.map((report) => report.id)], ['AI_REVIEW', 1, [fresh.reportId]]);
      assert.deepEqual([target.reportCount, target.reports.map((report) => report.id), target.beforePhotoUrls.length], [1, [old.reportId], 1]);
      assert.equal((await tasks(officer)).counts.same, 1, 'the question is open again');
      const report = ok(await api.call(citizen, 'GET', `/reports/${old.incidentId}`)).report;
      assert.equal(report.id, old.reportId);
      assert.ok(ok(await api.call(boss, 'GET', `/incidents/${fresh.incidentId}/audit/integrity`)).data.integrity.valid);
    });

    await check('a different problem is not asked about again, and work in progress is not joined away', async () => {
      ok(await decide(officer, fresh.incidentId, old.incidentId, 'DIFFERENT', 'Two holes, one on each side.'));
      assert.equal((await tasks(officer)).counts.same, 0);
      assert.equal(await status(fresh.incidentId), 'AI_REVIEW');
      assert.equal(ok(await api.call(officer, 'GET', `/reviews/duplicates/${fresh.incidentId}`)).data.matches[0].ruledOut, true, 'it can still be corrected');
      await api.prisma.incident.update({ where: { id: fresh.incidentId }, data: { status: 'IN_PROGRESS' } });
      refused(await decide(officer, fresh.incidentId, old.incidentId, 'JOIN'), 409, 'INVALID_STATE');
      await api.prisma.incident.update({ where: { id: fresh.incidentId }, data: { status: 'AI_REVIEW' } });
    });

    await check('undoing asks for the later join first', async () => {
      const latest = await send(near(first, 40), { title: 'Third hole' });
      ok(await decide(officer, latest.incidentId, fresh.incidentId, 'JOIN'));
      ok(await decide(officer, fresh.incidentId, old.incidentId, 'JOIN'));
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: old.incidentId } })).reportCount, 3);
      refused(await undo(officer, latest.incidentId), 409, 'INVALID_STATE');
      ok(await undo(officer, fresh.incidentId));
      ok(await undo(officer, latest.incidentId));
      assert.equal(await api.prisma.incident.count({ where: { id: { in: [old.incidentId, fresh.incidentId, latest.incidentId] }, status: 'AI_REVIEW', reportCount: 1 } }), 3);
    });

    await check('closing without a repair needs a reason that the citizen can read', async () => {
      const spare = await send(third, { title: 'Not a public road' });
      const close = (reason?: string) => api.call(officer, 'POST', `/incidents/${spare.incidentId}/transition`, { to: 'REJECTED', idempotencyKey: crypto.randomUUID(), ...(reason ? { reason } : {}) });
      refused(await close(), 400, 'REASON_REQUIRED');
      refused(await close('No'), 400, 'REASON_REQUIRED');
      assert.equal(await status(spare.incidentId), 'AI_REVIEW');
      ok(await close('This is a private road.'));
      assert.equal(ok(await api.call(citizen, 'GET', `/reports/${spare.reportId}`)).report.closedReason, 'This is a private road.');
    });

    await check('the overview counts what the queue shows', async () => {
      await api.prisma.incident.update({ where: { id: old.incidentId }, data: { slaDeadline: new Date(Date.now() - 3_600_000), priority: 'CRITICAL' } });
      const overview = ok(await api.call(officer, 'GET', '/incidents/overview')).data;
      for (const view of ['all', 'triage', 'unassigned', 'risk', 'verify', 'closed']) assert.equal((await queue(officer, `view=${view}`)).pagination.total, overview.views[view], view);
      assert.deepEqual([overview.overdue, overview.criticalUnassigned, overview.due[0].id, overview.area], [1, 1, old.incidentId, { type: 'ward', name: ward.name }]);
      assert.equal(overview.byType.reduce((sum: number, row: any) => sum + row.count, 0), overview.views.all);
    });
  } finally {
    await pool.end();
    await api.stop(incidentIds);
  }
  if (failed) { console.log(`\n${failed} check(s) failed.`); process.exit(1); }
  console.log('\nOfficial workspace checks passed.');
}

main().catch((error) => { console.error(error); process.exit(1); });
