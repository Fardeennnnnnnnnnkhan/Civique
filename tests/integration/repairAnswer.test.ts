import { photo, pointsInside, providers, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processResolutionVerification } from '../../services/worker/src/resolutionVerification';
import { opinionOf } from '../../services/api/src/services/repairCheck';

/** Module 8: the AI only advises, an official checks the repair, and everyone who reported it can answer, with or without an account. */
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
  const form = (fields: Record<string, string>, file?: Blob) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); if (file) data.set('photo', file, 'photo.jpg'); return data; };
  try {
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true } });
    const scope = { cityId: ward.zone.cityId, zoneId: ward.zoneId, wardId: ward.id };
    const spots = await pointsInside(ward.id, ward.boundary, 6);
    const [citizen, stranger] = [await api.user(UserRole.CITIZEN), await api.user(UserRole.CITIZEN)];
    const officer = await api.user(UserRole.WARD_OFFICER, scope);
    const reader = await api.user(UserRole.WARD_OFFICER);
    const outside = await api.user(UserRole.WARD_OFFICER);
    const worker = await api.user(UserRole.FIELD_WORKER, scope);
    const boss = await api.user(UserRole.SUPER_ADMIN);
    const act = (id: string, command: string, body: Record<string, unknown> | FormData = {}, actor = officer) => api.call(actor, 'POST', `/incidents/${id}/${command}`, body);
    type Sent = { incidentId: string; reportId: string; trackingId: string; secretCode?: string };
    const send = async (spot: number, actor: Actor | null, extra: Record<string, string> = {}): Promise<Sent> => {
      const data = form({ title: `Hole ${spot}`, description: 'A deep hole beside the gate.', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1', ...extra });
      data.set('image', await photo(), 'photo.jpg');
      const { data: sent } = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      if (!incidentIds.includes(sent.incidentId)) incidentIds.push(sent.incidentId);
      return sent;
    };
    const repair = async (id: string, spot: number, file?: Blob) => {
      const assign = await act(id, 'assign-worker', { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() });
      ok(assign);
      ok(await act(id, 'start', {}, worker));
      const { submissionId } = ok(await act(id, 'resolution-submissions', form({ resolvedNotes: 'Filled and level.', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), idempotencyKey: crypto.randomUUID() }, file ?? await photo()), worker)).data;
      return submissionId as string;
    };
    const begin = async (sent: Sent) => { ok(await act(sent.incidentId, 'confirm-classification', { category: 'POTHOLE', reason: 'Visible in the photo' })); ok(await act(sent.incidentId, 'acknowledge')); };
    const ai = async (submissionId: string, answer: Record<string, unknown>) => {
      providers.verify = () => ({ success: true, confidence: 0.88, rationale: 'The hole is filled.', authenticity: { verdict: 'LIKELY_AUTHENTIC' }, ...answer });
      const row = await api.prisma.job.findUniqueOrThrow({ where: { idempotencyKey: `resolution-verification:${submissionId}` } });
      await processResolutionVerification(pool, { id: row.id, type: row.type, payload: row.payload, attempts: 1, max_attempts: row.maxAttempts });
    };
    const status = async (id: string) => (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).status;
    const checkOf = async (id: string, actor = officer) => ok(await api.call(actor, 'GET', `/incidents/${id}/repair-check`)).data.check;
    const audited = async (id: string) => (await api.prisma.auditLog.findMany({ where: { incidentId: id } })).map((row) => row.eventType);
    const guest = (sent: Sent, fields: Record<string, string>, file?: Blob) => api.call(null, 'POST', '/reports/track/answer', form({ trackingNumber: sent.trackingId, secretCode: sent.secretCode!, idempotencyKey: crypto.randomUUID(), ...fields }, file));
    const track = async (sent: Sent) => ok(await api.call(null, 'POST', '/reports/track', { trackingNumber: sent.trackingId, secretCode: sent.secretCode! })).data.report;
    const own = async (sent: Sent, actor = citizen) => ok(await api.call(actor, 'GET', `/reports/${sent.reportId}`)).report;

    const first = await send(0, citizen);
    await begin(first);
    await check('an AI that would refuse a repair only advises, and its words are audited', async () => {
      const submission = await repair(first.incidentId, 0);
      assert.deepEqual((await checkOf(first.incidentId)).opinion, { state: 'waiting' });
      await ai(submission, { outcome: 'REJECTED', confidence: 0.99, rationale: 'The hole is still open.' });
      assert.equal(await status(first.incidentId), 'AI_VERIFICATION');
      assert.ok((await audited(first.incidentId)).includes('RESOLUTION_AI_UNSURE'));
      const found = await checkOf(first.incidentId);
      assert.deepEqual(found.opinion, { state: 'notRepaired', confidence: 0.99, words: 'The hole is still open.' });
      assert.deepEqual([found.checks.place.state, found.checks.person.state, found.checks.time.state, found.checks.fresh.state], ['ok', 'ok', 'ok', 'ok']);
      assert.ok(found.before.photoUrl && found.after.photoUrl && found.mayDecide && found.open);
    });
    await check('only the official in charge decides, and the AI words stay with the decision', async () => {
      const body = { outcome: 'APPROVE', reason: 'Level with the road' };
      await api.prisma.user.update({ where: { id: reader.id }, data: scope });
      assert.equal((await checkOf(first.incidentId, reader)).mayDecide, false);
      refused(await act(first.incidentId, 'verification-review', body, reader), 403, 'FORBIDDEN');
      refused(await api.call(outside, 'GET', `/incidents/${first.incidentId}/repair-check`), 404, 'NOT_FOUND');
      refused(await api.call(citizen, 'GET', `/incidents/${first.incidentId}/repair-check`), 403, 'FORBIDDEN');
      const both = await Promise.all([officer, boss].map((actor) => act(first.incidentId, 'verification-review', body, actor)));
      assert.deepEqual(both.map((result) => result.status).sort(), [200, 409]);
      assert.equal((await checkOf(first.incidentId)).opinion.state, 'notRepaired');
      assert.equal((await checkOf(first.incidentId)).open, false);
      // New reports are shared between a ward's officers. The rest of this suite needs one.
      await api.prisma.user.update({ where: { id: reader.id }, data: { wardId: null } });
    });
    await check('an answer needs the reporter, a category from the list and enough words', async () => {
      const report = await own(first);
      assert.equal(report.canAnswer, true);
      assert.equal(report.repairNote, 'Filled and level.');
      const wrong = { action: 'DISPUTE', notes: 'The filling came out.', category: 'CAME_BACK', idempotencyKey: crypto.randomUUID() };
      refused(await act(first.incidentId, 'confirm-resolution', wrong, stranger), 404, 'NOT_FOUND');
      refused(await act(first.incidentId, 'confirm-resolution', wrong, officer), 403, 'FORBIDDEN');
      refused(await act(first.incidentId, 'confirm-resolution', { ...wrong, category: 'RUDE_WORDS' }, citizen), 400, 'VALIDATION_ERROR');
      refused(await act(first.incidentId, 'confirm-resolution', { ...wrong, notes: 'no' }, citizen), 400, 'VALIDATION_ERROR');
      refused(await act(first.incidentId, 'confirm-resolution', form({ ...wrong }, new Blob(['not a photo'], { type: 'image/jpeg' })), citizen), 400, 'INVALID_IMAGE_CONTENT');
      assert.equal(await status(first.incidentId), 'CITIZEN_CONFIRMATION');
    });
    await check('"not fixed" with a photo opens it again; staff see it without a name, the reporter sees the own words', async () => {
      const key = crypto.randomUUID();
      const data = async () => form({ action: 'DISPUTE', notes: 'The filling came out.', category: 'CAME_BACK', idempotencyKey: key }, await photo());
      ok(await act(first.incidentId, 'confirm-resolution', await data(), citizen));
      ok(await act(first.incidentId, 'confirm-resolution', await data(), citizen));
      assert.equal(await api.prisma.resolutionDecision.count({ where: { incidentId: first.incidentId } }), 1);
      assert.equal(await status(first.incidentId), 'REOPENED');
      const { incident } = ok(await api.call(officer, 'GET', `/incidents/${first.incidentId}`)).data;
      assert.deepEqual([incident.answer.kind, incident.answer.category, incident.answer.words], ['DISPUTE', 'CAME_BACK', 'The filling came out.']);
      assert.ok(incident.answer.photoUrl);
      assert.ok(!JSON.stringify(incident).includes(citizen.id));
      assert.deepEqual((await own(first)).yourAnswer, { category: 'CAME_BACK', words: 'The filling came out.' });
      ok(await act(first.incidentId, 'assign-worker', { workerId: worker.id, reason: 'Cut it square', idempotencyKey: crypto.randomUUID() }));
      const [job] = ok(await api.call(worker, 'GET', '/work-orders/open')).data.jobs;
      assert.deepEqual([job.state, job.back.byCitizen, job.back.category, Boolean(job.back.photoUrl)], ['returned', true, 'CAME_BACK', true]);
    });
    await check('a reused photo and a second attempt are pointed out', async () => {
      const same = await photo();
      ok(await act(first.incidentId, 'start', {}, worker));
      ok(await act(first.incidentId, 'resolution-submissions', form({ resolvedNotes: 'Second try, level.', idempotencyKey: crypto.randomUUID() }, same), worker));
      const other = await send(1, citizen);
      await begin(other);
      const submission = await repair(other.incidentId, 1, same);
      assert.equal((await checkOf(other.incidentId)).checks.fresh.state, 'bad');
      const again = await checkOf(first.incidentId);
      assert.deepEqual([again.attempt, again.answer.words, again.checks.place.state], [2, 'The filling came out.', 'ask']);
      ok(await act(other.incidentId, 'verification-review', { outcome: 'REJECT', reason: 'This is another road' }));
      // The AI answers late. The official's decision stays.
      await ai(submission, { outcome: 'VERIFIED' });
      assert.equal(await status(other.incidentId), 'REOPENED');
    });

    const visitor = await send(2, null, { contactEmail: 'guest@example.invalid' });
    await begin(visitor);
    await check('a guest answers with number and code; a sure AI hands the repair to them', async () => {
      await ai(await repair(visitor.incidentId, 2), { outcome: 'VERIFIED' });
      assert.equal(await status(visitor.incidentId), 'CITIZEN_CONFIRMATION');
      assert.ok((await audited(visitor.incidentId)).includes('RESOLUTION_AI_VERIFIED'));
      const report = await track(visitor);
      assert.deepEqual([report.canAnswer, report.id, report.incidentId], [true, undefined, undefined]);
      refused(await guest({ ...visitor, secretCode: 'WRONG-CODE-1234' }, { action: 'CONFIRM' }), 404, 'REPORT_NOT_FOUND');
      refused(await guest(visitor, { action: 'DISPUTE', notes: 'no' }), 400, 'VALIDATION_ERROR');
      ok(await guest(visitor, { action: 'CONFIRM' }));
      assert.equal(await status(visitor.incidentId), 'RESOLVED');
      const closed = await track(visitor);
      assert.deepEqual([closed.fixedBy, closed.canAppeal, closed.canAnswer], ['you', true, false]);
      refused(await guest(visitor, { action: 'DISPUTE', notes: 'Changed my mind' }), 409, 'INVALID_STATE');
    });
    await check('a guest opens it again within 7 days, not later', async () => {
      await api.prisma.incident.update({ where: { id: visitor.incidentId }, data: { resolvedAt: new Date(Date.now() - 8 * 86_400_000) } });
      refused(await guest(visitor, { action: 'APPEAL', notes: 'It broke again today.', category: 'CAME_BACK' }), 409, 'APPEAL_WINDOW_EXPIRED');
      assert.equal((await track(visitor)).canAppeal, false);
      await api.prisma.incident.update({ where: { id: visitor.incidentId }, data: { resolvedAt: new Date() } });
      ok(await guest(visitor, { action: 'APPEAL', notes: 'It broke again today.', category: 'CAME_BACK' }, await photo()));
      assert.equal(await status(visitor.incidentId), 'REOPENED');
      assert.deepEqual((await track(visitor)).yourAnswer, { category: 'CAME_BACK', words: 'It broke again today.' });
      assert.equal(ok(await api.call(boss, 'GET', `/incidents/${visitor.incidentId}/audit/integrity`)).data.integrity.valid, true);
    });
    await check('someone else who reported it sees that it was answered, not what was said', async () => {
      const twin = await send(2, citizen, { duplicateIncidentId: visitor.incidentId });
      assert.equal(twin.incidentId, visitor.incidentId);
      const report = await own(twin);
      assert.equal(report.yourAnswer, null);
      assert.ok(!JSON.stringify(report).includes('broke again'));
      const open = JSON.stringify(ok(await api.call(null, 'GET', `/incidents/public/${visitor.incidentId}`)));
      for (const word of ['broke again', 'CAME_BACK', 'answers/']) assert.ok(!open.includes(word));
    });
    await check('the AI opinion is never made up', async () => {
      assert.deepEqual(opinionOf(null, false), { state: 'waiting' });
      assert.deepEqual(opinionOf(null, true), { state: 'off' });
      assert.deepEqual(opinionOf({ ai: { outcome: 'REJECTED', confidence: 0.95, rationale: 'The same photo twice.', authenticity: { verdict: 'SUSPICIOUS' } } }, true), { state: 'notRepaired', confidence: 0.95, words: 'The same photo twice.' });
      assert.deepEqual(opinionOf({ ai: { outcome: 'REVIEW_REQUIRED', confidence: 0.6 } }, true), { state: 'unsure', confidence: null, words: null });
      assert.deepEqual(opinionOf({ ai: { outcome: 'VERIFIED', confidence: 7, authenticity: { verdict: 'SUSPICIOUS' } } }, true), { state: 'unsure', confidence: null, words: null });
    });
  } finally {
    await pool.end();
    for (const table of ['resolution_appeals', 'resolution_decisions', 'resolution_submissions', 'work_orders']) await api.prisma.$executeRawUnsafe(`DELETE FROM ${table} WHERE incident_id=ANY($1::uuid[])`, incidentIds);
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nRepair answer FAILED (${failed})` : '\nRepair answer passed');
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
