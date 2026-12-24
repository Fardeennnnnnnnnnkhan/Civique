import { photo, pointsInside, providers, startApi, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { composeAccountEmail, parseAccountEmail } from '../../services/worker/src/accountEmail';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { processResolutionVerification } from '../../services/worker/src/resolutionVerification';

/** Module 3: guests and account holders see the same accurate progress, and nothing they should not see. */
async function main() {
  const api = await startApi();
  const pool = createPool();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.body; };
  try {
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} } }, orderBy: { id: 'asc' }, include: { zone: true } });
    const department = await api.prisma.department.findFirstOrThrow({ where: { cityId: ward.zone.cityId } });
    const [first, second, third] = await pointsInside(ward.id, ward.boundary, 3);
    const citizen = await api.user(UserRole.CITIZEN);
    const stranger = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, { wardId: ward.id });
    const worker = await api.user(UserRole.FIELD_WORKER, { wardId: ward.id, departmentId: department.id });
    const send = async (actor: typeof citizen | null, at: { lat: number; lng: number }, change: Record<string, string> = {}) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ description: 'A deep hole beside the school gate.', category: 'POTHOLE', latitude: String(at.lat), longitude: String(at.lng), consentVersion: 'civique-report-consent-v1', ...change })) data.set(key, value);
      const body = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(body.data.incidentId);
      return body.data;
    };
    const guest = await send(null, first, { contactEmail: 'follow@example.invalid' });
    const mine = await send(citizen, { lat: first.lat + 0.0001, lng: first.lng }, { duplicateIncidentId: guest.incidentId });
    const id = guest.incidentId as string;
    const track = (secretCode = guest.secretCode, trackingNumber = guest.trackingId) => api.call(null, 'POST', '/reports/track', { trackingNumber, secretCode });
    const drain = async () => { for (let count = 0; count < 400 && await processOneOutboxEvent(pool); count += 1); };
    /** Both people look, and must be told the same. */
    const bothSee = async (stage: string) => {
      const [asGuest, asCitizen] = [ok(await track()).data.report, ok(await api.call(citizen, 'GET', `/reports/${mine.reportId}`)).report];
      const progress = (report: any) => ({ stage: report.stage, targetDate: report.targetDate, answerBy: report.answerBy, department: report.department, steps: report.steps.slice(1), updates: report.updates.filter((item: any) => item.type !== 'REPORT_RECEIVED') });
      assert.deepEqual(progress(asGuest), progress(asCitizen));
      assert.equal(asGuest.stage, stage);
      assert.equal(ok(await api.call(citizen, 'GET', '/reports')).reports.find((item: any) => item.id === mine.reportId).stage, stage, 'the list agrees');
      const text = JSON.stringify([asGuest, asCitizen]);
      for (const secret of [worker.id, officer.id, 'worker-', 'field_worker', 'example.invalid', 'confidence', 'priority', 'latitude', 'metadata']) assert.ok(!text.toLowerCase().includes(secret), `leaks ${secret}`);
      return { asGuest, asCitizen };
    };

    await check('a new report says it is waiting for an official', async () => {
      const { asGuest, asCitizen } = await bothSee('review');
      assert.equal(asGuest.reportCount, 2);
      assert.ok(asGuest.photoUrl && !asGuest.repairPhotoUrl);
      assert.equal(asCitizen.joinedTrackingId, guest.trackingId);
      assert.ok(!('id' in asGuest) && !('incidentId' in asGuest) && asGuest.emailUpdates === true);
      assert.equal(asGuest.updates.filter((item: any) => item.type === 'REPORT_RECEIVED').length, 1, 'another person joining is not an update to your report');
    });
    await check('the code is forgiving about spacing, and an account id for the problem also works', async () => {
      ok(await track(` ${guest.secretCode.toLowerCase().replace('-', ' ')} `, ` ${guest.trackingId.toLowerCase()} `));
      ok(await api.call(citizen, 'GET', `/reports/${id}`));
      assert.equal((await api.call(stranger, 'GET', `/reports/${mine.reportId}`)).status, 404);
      assert.equal((await api.call(stranger, 'GET', `/reports/${id}`)).status, 404);
      assert.equal((await api.call(citizen, 'GET', '/reports/not-an-id')).status, 404);
    });
    await check('a wrong code, an unknown number and an account report all get the same answer', async () => {
      const answers = [await track('AAAA-2222'), await track(guest.secretCode, 'CIV-IND-999999999'), await track('AAAA-2222', mine.trackingId)];
      for (const answer of answers) { assert.equal(answer.status, 404); assert.deepEqual(answer.body, answers[0].body); }
    });

    await check('each step shows to both, without names', async () => {
      ok(await api.call(officer, 'POST', `/incidents/${id}/confirm-classification`, { category: 'POTHOLE', reason: 'Visible in the photo' }));
      await bothSee('accepted');
      ok(await api.call(officer, 'POST', `/incidents/${id}/acknowledge`));
      ok(await api.call(officer, 'POST', `/incidents/${id}/route`, { departmentId: department.id, reason: 'Road surface' }));
      const { asGuest } = await bothSee('accepted');
      assert.ok(asGuest.department);
      const crew = (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).departmentId;
      if (crew !== department.id) await api.prisma.user.update({ where: { id: worker.id }, data: { departmentId: crew } });
      ok(await api.call(officer, 'POST', `/incidents/${id}/assign-worker`, { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() }));
      await bothSee('assigned');
      const deadline = (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).slaDeadline;
      await api.prisma.incident.update({ where: { id }, data: { slaDeadline: new Date(Date.now() - 60_000) } });
      await bothSee('late');
      await api.prisma.incident.update({ where: { id }, data: { slaDeadline: deadline } });
      ok(await api.call(worker, 'POST', `/incidents/${id}/start`));
      await bothSee('repairing');
    });
    await check('the repair photo shows only after it is checked', async () => {
      const form = new FormData();
      form.set('photo', await photo(), 'repaired.jpg');
      for (const [key, value] of Object.entries({ resolvedNotes: 'Filled and compacted the pothole.', latitude: String(first.lat), longitude: String(first.lng), idempotencyKey: crypto.randomUUID() })) form.set(key, value);
      const { submissionId } = ok(await api.call(worker, 'POST', `/incidents/${id}/resolution-submissions`, form)).data;
      assert.equal((await bothSee('checking')).asGuest.repairPhotoUrl, null);
      const job = await api.prisma.job.findUniqueOrThrow({ where: { idempotencyKey: `resolution-verification:${submissionId}` } });
      await assert.rejects(() => processResolutionVerification(pool, { id: job.id, type: job.type, payload: job.payload, attempts: 1, max_attempts: job.maxAttempts }), /ML_VERIFICATION/);
      ok(await api.call(officer, 'POST', `/incidents/${id}/verification-review`, { outcome: 'APPROVE', reason: 'Repair is visible' }));
      const { asGuest, asCitizen } = await bothSee('confirm');
      assert.ok(asGuest.repairPhotoUrl && asGuest.answerBy);
      // Since Module 8 a guest answers too, with the number and code.
      assert.deepEqual([asCitizen.canAnswer, asGuest.canAnswer], [true, true]);
      assert.ok(!('incidentId' in asGuest) && !('id' in asGuest));
    });
    await check('sending a repair back starts the steps again, and confirming finishes them', async () => {
      ok(await api.call(citizen, 'POST', `/incidents/${id}/confirm-resolution`, { action: 'DISPUTE', notes: 'The hole is still open.', idempotencyKey: crypto.randomUUID() }));
      const { asGuest } = await bothSee('reopened');
      assert.equal(asGuest.steps[3].state, 'next');
      assert.equal(asGuest.repairPhotoUrl, null);
      await api.prisma.incident.update({ where: { id }, data: { status: 'CITIZEN_CONFIRMATION' } });
      ok(await api.call(citizen, 'POST', `/incidents/${id}/confirm-resolution`, { action: 'CONFIRM', idempotencyKey: crypto.randomUUID() }));
      const done = await bothSee('fixed');
      assert.deepEqual([done.asCitizen.fixedBy, done.asGuest.fixedBy], ['you', 'reporter']);
      assert.equal(done.asCitizen.canAppeal, true);
      assert.ok(done.asGuest.steps.every((step: any) => step.state === 'done'));
    });

    const closed = await send(citizen, second);
    await check('a report closed without a repair says so, and why', async () => {
      ok(await api.call(officer, 'POST', `/incidents/${closed.incidentId}/transition`, { to: 'REJECTED', reason: 'This road belongs to the highway authority.', idempotencyKey: crypto.randomUUID() }));
      const report = ok(await api.call(citizen, 'GET', `/reports/${closed.reportId}`)).report;
      assert.deepEqual([report.stage, report.closedReason, report.steps.length], ['rejected', 'This road belongs to the highway authority.', 2]);
      assert.equal(report.updates[0].type, 'REPORT_CLOSED');
    });

    await check('account emails follow the two switches', async () => {
      await drain();
      const jobs = () => api.prisma.job.findMany({ where: { type: 'ACCOUNT_EMAIL', payload: { path: ['to'], equals: `citizen-0-${api.run}@example.invalid` } } });
      const before = await jobs();
      const answer = before.filter((job) => /tell us if it is really fixed/.test((job.payload as any).line));
      assert.equal(answer.length, 1);
      const message = composeAccountEmail(parseAccountEmail(answer[0].payload), { WEB_APP_URL: 'http://web.invalid' } as unknown as NodeJS.ProcessEnv);
      assert.ok(message.text.includes(`http://web.invalid/report/${mine.reportId}`), message.text);
      assert.ok(before.some((job) => /closed your report/.test((job.payload as any).line)));
      ok(await api.call(citizen, 'PATCH', '/account', { emailProgress: false }));
      const quiet = await send(citizen, third);
      ok(await api.call(officer, 'POST', `/incidents/${quiet.incidentId}/transition`, { to: 'REJECTED', reason: 'Sent as a test.', idempotencyKey: crypto.randomUUID() }));
      await drain();
      assert.equal((await jobs()).length, before.length);
      assert.ok(await api.prisma.notification.findFirst({ where: { userId: citizen.id, incidentId: quiet.incidentId } }), 'the notice inside Civique still arrives');
      const notices = await api.prisma.notification.findMany({ where: { userId: citizen.id } });
      assert.ok(notices.some((notice) => notice.title === `Your report ${mine.trackingId}`), 'a joined report keeps its own number');
      assert.ok(notices.length && notices.every((notice) => notice.title.startsWith('Your report ') && !/lifecycle|owner|POTHOLE/.test(notice.message)), JSON.stringify(notices.map((notice) => notice.message)));
    });
    await check('a guest can change or stop their emails, only with the code', async () => {
      const change = (secretCode: string, email: string) => api.call(null, 'POST', '/reports/track/email', { trackingNumber: guest.trackingId, secretCode, email });
      const stored = async () => (await api.prisma.reportAccess.findUniqueOrThrow({ where: { reportId: guest.reportId } })).contactEmail;
      assert.equal((await change(guest.secretCode, 'nope')).status, 400);
      assert.equal((await change('AAAA-2222', 'thief@example.invalid')).status, 404);
      ok(await change(guest.secretCode, 'New@Example.invalid'));
      assert.equal(await stored(), 'new@example.invalid');
      assert.equal(ok(await change(guest.secretCode, '')).data.emailUpdates, false);
      assert.equal(await stored(), null);
    });

    await check('name and account settings are saved, and only known ones', async () => {
      const { account } = ok(await api.call(citizen, 'PATCH', '/account', { displayName: ' Asha <b> ', emailAction: false })).data;
      assert.deepEqual([account.displayName, account.emailProgress, account.emailAction], ['Asha <b>', false, false]);
      assert.equal((await api.call(citizen, 'PATCH', '/account', { role: 'SUPER_ADMIN' })).status, 400);
      assert.equal((await api.call(null, 'GET', '/account')).status, 401);
    });
    await check('a copy of my data holds my reports and photos, not anyone else\'s', async () => {
      const page = ok(await api.call(citizen, 'GET', '/account/copy')) as string;
      for (const part of [mine.trackingId, closed.trackingId, 'Asha &#60;b&#62;', 'data:image/', 'You confirmed a repair', '</html>']) assert.ok(page.includes(part), `missing ${part}`);
      for (const secret of [guest.secretCode, 'follow@example.invalid', 'worker-', 'ward_officer', worker.id]) assert.ok(!page.includes(secret), `leaks ${secret}`);
      assert.ok(!page.includes(`Report ${guest.trackingId}`));
      assert.equal((await api.call(officer, 'GET', '/account/copy')).status, 403);
    });
    await check('deleting an account removes the person and keeps the problem', async () => {
      assert.equal((await api.call(officer, 'POST', '/account/delete', { confirm: 'DELETE' })).status, 403);
      assert.equal((await api.call(citizen, 'POST', '/account/delete', { confirm: 'yes' })).status, 400);
      ok(await api.call(citizen, 'POST', '/account/delete', { confirm: 'DELETE' }));
      const row = await api.prisma.user.findUniqueOrThrow({ where: { id: citizen.id } });
      assert.deepEqual([row.email, row.displayName, row.passwordHash, row.active], [null, null, null, false]);
      assert.ok(row.deletedAt);
      const report = await api.prisma.report.findUniqueOrThrow({ where: { id: mine.reportId } });
      assert.equal(report.submitterRef, null);
      assert.equal(await api.prisma.notification.count({ where: { userId: citizen.id } }), 0);
      assert.equal(await api.prisma.job.count({ where: { type: 'ACCOUNT_EMAIL', payload: { path: ['to'], equals: `citizen-0-${api.run}@example.invalid` } } }), 0);
      assert.equal((await api.call(citizen, 'GET', '/account')).status, 403, 'an access token issued before the deletion is worthless');
      const { verifyAuditChain } = await import('../../services/api/src/utils/audit');
      const [head] = await api.prisma.$queryRaw<any[]>`SELECT head_hash "headHash",head_sequence "headSequence" FROM audit_chain_heads WHERE incident_id=${id}::uuid`;
      assert.equal(verifyAuditChain(await api.prisma.auditLog.findMany({ where: { incidentId: id }, orderBy: { chainSequence: 'asc' } }) as any, head).valid, true);
      ok(await track());
    });
    // Last, because it uses up this connection's tries.
    await check('guessing codes is stopped after ten wrong answers', async () => {
      let last = await track('AAAA-2222');
      for (let count = 0; count < 12 && last.status === 404; count += 1) last = await track('AAAA-2222');
      assert.equal(last.status, 429);
      assert.equal(last.body.error.code, 'TOO_MANY_TRIES');
    });
  } finally {
    await pool.end();
    await api.prisma.job.deleteMany({ where: { type: 'ACCOUNT_EMAIL', payload: { path: ['to'], string_ends_with: 'example.invalid' }, status: 'QUEUED' } });
    await api.prisma.resolutionDecision.deleteMany({ where: { incidentId: { in: incidentIds } } });
    await api.stop(incidentIds);
  }
  if (failed) { console.error(`\nTracking FAILED (${failed})`); process.exitCode = 1; } else console.log('\nTracking passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
