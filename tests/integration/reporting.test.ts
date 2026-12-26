import { photo, pointsInside, providers, startApi } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processAccountEmail } from '../../services/worker/src/accountEmail';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { processReportClassification } from '../../services/worker/src/reportClassification';

/** Module 2: a guest can report, with or without AI, and nothing is merged or rejected behind their back. */
const seen = (answer: Record<string, unknown>) => ({ success: true, category: 'POTHOLE', engine: 'stub', model_version: 'reporting', confidence: 0.93, decision: 'ACCEPT', review: 'AUTO_ACCEPT', issue: { evidence_quality: 'HIGH' }, authenticity: { verdict: 'LIKELY_REAL', confidence: 0.9, signals: [], limitations: [] }, ...answer });

async function main() {
  const api = await startApi();
  const pool = createPool();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : error}`); }
  };
  try {
    const ward = await api.prisma.ward.findFirstOrThrow({ where: { users: { none: {} } }, orderBy: { id: 'asc' } });
    const [first, second, third, fourth] = await pointsInside(ward.id, ward.boundary, 4);
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, { wardId: ward.id });
    const form = async (at: { lat: number; lng: number }, change: Record<string, string> = {}, image?: Blob) => {
      const data = new FormData();
      data.set('image', image ?? await photo(), 'private-name.jpg');
      for (const [key, value] of Object.entries({ description: 'A deep hole beside the school gate. Scooters swerve around it.', category: 'POTHOLE', latitude: String(at.lat), longitude: String(at.lng), consentVersion: 'civique-report-consent-v1', ...change })) data.set(key, value);
      return data;
    };
    const send = async (at: { lat: number; lng: number }, change: Record<string, string> = {}, key: string = crypto.randomUUID(), actor: typeof citizen | null = null) => {
      const result = await api.call(actor, 'POST', '/reports', await form(at, change), { 'idempotency-key': key });
      if (result.body.data?.incidentId) incidentIds.push(result.body.data.incidentId);
      return result;
    };
    const classify = async (reportId: string) => {
      const job = await api.prisma.job.findUniqueOrThrow({ where: { idempotencyKey: `report-classification:${reportId}` } });
      await processReportClassification(pool, { id: job.id, type: job.type, payload: job.payload, attempts: 1, max_attempts: 6 });
    };
    const incident = (id: string) => api.prisma.incident.findUniqueOrThrow({ where: { id } });
    const integrity = async (id: string) => {
      const { verifyAuditChain } = await import('../../services/api/src/utils/audit');
      const head = await api.prisma.$queryRaw<any[]>`SELECT head_hash "headHash",head_sequence "headSequence" FROM audit_chain_heads WHERE incident_id=${id}::uuid`;
      return verifyAuditChain(await api.prisma.auditLog.findMany({ where: { incidentId: id }, orderBy: { chainSequence: 'asc' } }) as any, head[0]);
    };

    const key = crypto.randomUUID();
    const answers = [{ id: 'size', question: 'How big is it?', answer: 'About a car tyre' }];
    let guest: any;
    await check('a guest report returns a tracking number and a secret code', async () => {
      const result = await send(first, { contactEmail: 'Guest@Example.invalid', landmark: 'School gate', followUpAnswers: JSON.stringify(answers) }, key);
      assert.equal(result.status, 201, JSON.stringify(result.body));
      guest = result.body.data;
      assert.match(guest.trackingId, /^CIV-IND-\d{6,}$/);
      assert.match(guest.secretCode, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      assert.equal(guest.ward.id, ward.id);
      const row = await api.prisma.report.findUniqueOrThrow({ where: { id: guest.reportId }, include: { access: true } });
      assert.equal(row.submitterRef, null);
      assert.equal(row.title, 'A deep hole beside the school gate.');
      assert.equal(row.access!.contactEmail, 'guest@example.invalid');
      const stored = JSON.stringify(row);
      assert.ok(!stored.includes(guest.secretCode) && !stored.includes(key), 'neither the code nor the key that rebuilds it is stored');
    });
    await check('sending again returns the same number and code, not a second report', async () => {
      const [again, twin] = await Promise.all([send(first, {}, key), send(first, {}, key)]);
      for (const result of [again, twin]) { assert.equal(result.status, 200); assert.equal(result.body.data.trackingId, guest.trackingId); assert.equal(result.body.data.secretCode, guest.secretCode); }
      const race = crypto.randomUUID();
      const both = await Promise.all([send(fourth, { category: 'SEWAGE' }, race), send(fourth, { category: 'SEWAGE' }, race)]);
      assert.deepEqual(both.map((result) => result.status).sort(), [200, 201], JSON.stringify(both.map((result) => result.body)));
      assert.equal(both[0].body.data.secretCode, both[1].body.data.secretCode);
      assert.equal(await api.prisma.report.count({ where: { incidentId: both[0].body.data.incidentId } }), 1);
    });
    await check('several people can report in one ward at the same moment', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => send(fourth, { category: 'WATER_LEAK' })));
      assert.deepEqual(results.map((result) => result.status), [201, 201, 201, 201, 201], JSON.stringify(results.map((result) => result.body.error)));
    });
    await check('unsafe or unclear senders are refused', async () => {
      assert.equal((await send(first, {}, 'guessable')).body.error.code, 'SUBMISSION_KEY_REQUIRED');
      assert.equal((await api.call(null, 'POST', '/reports?as=account', await form(first), { 'idempotency-key': crypto.randomUUID() })).status, 401, 'an ended session must not become a guest report');
      assert.equal((await send(first, {}, crypto.randomUUID(), officer)).status, 403);
      assert.equal((await send(first, { contactEmail: 'not an email' })).body.error.code, 'INVALID_EMAIL');
      assert.equal((await send(first, { followUpAnswers: '{' })).body.error.code, 'INVALID_AI_ANSWERS');
    });
    await check('a place outside the city is refused before the photo is stored', async () => {
      const before = providers.objects.size;
      const result = await send({ lat: 23.9, lng: 77.1 });
      assert.equal(result.status, 422);
      assert.equal(providers.objects.size, before);
    });

    await check('the draft AI call gets a photo without hidden details, and its advice comes back', async () => {
      const withPlace = await sharp({ create: { width: 200, height: 120, channels: 3, background: '#777' } }).jpeg().withExif({ IFD0: { Model: 'SecretPhone' }, IFD3: { GPSLatitude: '22/1 43/1 0/1' } }).toBuffer();
      assert.ok(withPlace.includes('SecretPhone'));
      let sentImage = Buffer.alloc(0), sentName = '';
      providers.classify = async (data) => { const file = data.get('image') as File; sentName = file.name; sentImage = Buffer.from(await file.arrayBuffer()); return seen({}); };
      const result = await api.call(null, 'POST', '/reports/classify-draft', await form(first, {}, new Blob([new Uint8Array(withPlace)], { type: 'image/jpeg' })));
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.data.category, 'POTHOLE');
      assert.equal(result.body.data.questions.length, 5);
      assert.deepEqual([result.body.data.builtIn, result.body.data.insights.confidence, result.body.data.insights.severity, result.body.data.insights.hazards], [true, 0.93, null, []], 'nothing is filled in for the model');
      const metadata = await sharp(sentImage).metadata();
      assert.ok(!metadata.exif && !sentImage.includes('SecretPhone') && sentName !== 'private-name.jpg');
    });
    await check('advice that this is not civic only means no suggestion', async () => {
      providers.classify = () => seen({ category: 'NOT_A_CIVIC_ISSUE', decision: 'REJECT' });
      const { insights, ...data } = (await api.call(null, 'POST', '/reports/classify-draft', await form(first))).body.data;
      assert.deepEqual(data, { available: true, category: null, questions: [] });
      assert.equal(insights.notCivic, true);
    });
    await check('the AI notes, its questions, the urgency and the answers reach the saved report', async () => {
      const issue = { evidence_quality: 'HIGH', title: 'Hole at a crossing', summary: 'A wide hole at a crossing. Two-wheelers go around it.', severity: 'HIGH', category_rationale: 'Dark hollow', visual_observations: ['Broken edge'], hazards: ['Fall risk'], impact: 'Slower traffic', recommended_action: 'Fill it', alternative_categories: [{ category: 'SEWAGE', confidence: 0.2, reason: 'Wet' }], internal_note: 'not for citizens' };
      const own = Array.from({ length: 6 }, (_, index) => ({ id: `q${index}`, prompt: `Image question number ${index}?`, options: ['Yes', 'No', 'Unsure'], reason: 'Why' }));
      let words = '', given = '';
      providers.classify = (data) => { words = String(data.get('description')); given = String(data.get('citizen_answers')); return seen({ issue, follow_up_questions: own }); };
      const draft = (await api.call(null, 'POST', '/reports/classify-draft', await form(second))).body.data;
      assert.deepEqual([draft.builtIn, draft.questions.length, draft.questions[0].reason], [false, 5, 'Why']);
      const { insights } = draft;
      assert.deepEqual([insights.title, insights.severity, insights.observations, insights.hazards, insights.impact, insights.action, insights.alternatives[0].category, insights.photo.verdict], [issue.title, 'HIGH', ['Broken edge'], ['Fall risk'], 'Slower traffic', 'Fill it', 'SEWAGE', 'LIKELY_REAL']);
      assert.ok(!JSON.stringify(draft).includes('not for citizens'));
      assert.equal((await api.call(null, 'POST', '/reports/classify-draft', await form(second, { language: 'hi' }))).body.data.builtIn, true, 'the model writes in English only');

      const chosen = draft.questions.map((question: any) => ({ id: question.id, question: question.prompt, answer: question.options[0] }));
      await api.call(null, 'POST', '/reports/classify-draft', await form(second, { followUpAnswers: JSON.stringify(chosen), description: 'Seen near the school.' }));
      assert.ok(words === 'Seen near the school.' && given.includes('Image question number 4?'), 'a second look gets the words and the answers');

      const { body, status } = await send(second, { category: 'TRAFFIC_SIGN', description: insights.summary, severity: 'CRITICAL', followUpAnswers: JSON.stringify(chosen) });
      assert.equal(status, 201, JSON.stringify(body));
      const saved = await api.prisma.report.findUniqueOrThrow({ where: { id: body.data.reportId } });
      assert.deepEqual([saved.description, saved.severity, saved.followUpAnswers], [issue.summary, 'CRITICAL', chosen]);
      const official = (await api.call(officer, 'GET', `/incidents/${body.data.incidentId}`)).body.data.incident.reports[0];
      assert.deepEqual([official.severity, official.followUpAnswers.length], ['CRITICAL', 5]);
      const twin = await send(third, { category: 'TRAFFIC_SIGN', description: insights.summary });
      const [urgent, unsure] = [await incident(body.data.incidentId), await incident(twin.body.data.incidentId)];
      assert.deepEqual([urgent.priority, urgent.priorityScore], [unsure.priority, unsure.priorityScore], 'the citizen does not set the priority');
      assert.equal((await api.prisma.report.findUniqueOrThrow({ where: { id: twin.body.data.reportId } })).severity, null, 'no choice is saved as no choice');
    });
    await check('every type has questions with the AI off', async () => {
      providers.classify = null;
      const { questions } = (await api.call(null, 'GET', '/reports/questions')).body.data;
      assert.equal(Object.keys(questions).length, 7);
      for (const [category, list] of Object.entries<any[]>(questions)) assert.ok(list.length >= 4 && list.length <= 5 && list.every((item) => item.options.length === 3), category);
      const chosen = questions.OTHERS.map((item: any) => ({ id: item.id, question: item.prompt, answer: item.options[1] }));
      const { body, status } = await send(fourth, { category: 'OTHERS', followUpAnswers: JSON.stringify(chosen), severity: 'LOW' });
      assert.equal(status, 201, JSON.stringify(body));
      assert.deepEqual((await api.prisma.report.findUniqueOrThrow({ where: { id: body.data.reportId } })).followUpAnswers, chosen);
    });

    await check('follow-up answers reach the AI, and a confident result is saved and audited', async () => {
      let received = '';
      providers.classify = (data) => { received = String(data.get('citizen_answers')); return seen({}); };
      await classify(guest.reportId);
      assert.deepEqual(JSON.parse(received), { 'How big is it?': 'About a car tyre' });
      assert.equal((await incident(guest.incidentId)).status, 'OPEN');
      assert.ok(await api.prisma.auditLog.findFirst({ where: { incidentId: guest.incidentId, eventType: 'INCIDENT_AI_CLASSIFIED' } }));
      assert.deepEqual((await integrity(guest.incidentId)).valid, true);
    });

    const near = { lat: first.lat + 0.0002, lng: first.lng };
    await check('nearby problems are offered without exact places, by type and distance', async () => {
      const ask = async (change: object) => (await api.call(null, 'POST', '/reports/nearby', { category: 'POTHOLE', latitude: near.lat, longitude: near.lng, ...change })).body.data.incidents;
      const [offer] = await ask({});
      // Measured from the public place, which is deliberately not the exact one.
      const { approximateCoordinate } = await import('../../services/api/src/utils/publicIncident');
      const { getDistanceInMeters } = await import('../../services/api/src/utils/duplicate');
      const place = await incident(guest.incidentId);
      const withinMeters = Math.max(50, Math.ceil(getDistanceInMeters(near.lat, near.lng, approximateCoordinate(place.latitude), approximateCoordinate(place.longitude)) / 50) * 50);
      assert.deepEqual(offer, { id: guest.incidentId, trackingId: guest.trackingId, category: 'POTHOLE', status: 'OPEN', withinMeters, reportCount: 1 });
      assert.equal((await ask({ category: 'GARBAGE' })).length, 0);
      assert.equal((await ask({ latitude: first.lat + 0.002 })).length, 0);
    });
    await check('a nearby report is not merged unless the reporter says so', async () => {
      const result = await send(near);
      assert.equal(result.status, 201);
      assert.notEqual(result.body.data.incidentId, guest.incidentId);
      assert.equal(result.body.data.joinedTrackingId, null);
    });
    await check('joining needs the same type and place, and gives its own number', async () => {
      for (const [at, change] of [[near, { category: 'GARBAGE' }], [second, {}]] as const) assert.equal((await send(at, { ...change, duplicateIncidentId: guest.incidentId })).body.error.code, 'INVALID_DUPLICATE_SELECTION');
      assert.equal((await send(near, { duplicateIncidentId: 'x' })).body.error.code, 'INVALID_DUPLICATE_SELECTION');
      const { body, status } = await send(near, { duplicateIncidentId: guest.incidentId });
      assert.equal(status, 201);
      assert.equal(body.data.incidentId, guest.incidentId);
      assert.equal(body.data.joinedTrackingId, guest.trackingId);
      assert.notEqual(body.data.trackingId, guest.trackingId);
      assert.equal((await incident(guest.incidentId)).reportCount, 2);
      providers.classify = () => seen({ decision: 'REJECT', category: 'NOT_A_CIVIC_ISSUE' });
      await classify(body.data.reportId);
      assert.equal((await incident(guest.incidentId)).status, 'OPEN', 'a joined photo must not change the problem');
      await assert.doesNotReject(async () => assert.equal((await integrity(guest.incidentId)).valid, true));
    });

    await check('AI may not reject a report alone', async () => {
      const { body } = await send(second);
      providers.classify = () => seen({ decision: 'REJECT', category: 'NOT_A_CIVIC_ISSUE' });
      await classify(body.data.reportId);
      const [row, report] = [await incident(body.data.incidentId), await api.prisma.report.findUniqueOrThrow({ where: { id: body.data.reportId } })];
      assert.equal(row.status, 'AI_REVIEW');
      assert.equal(row.category, 'POTHOLE');
      assert.deepEqual([report.submissionStatus, report.categoryConfirmed], ['REVIEW_REQUIRED', 'POTHOLE']);
      assert.ok(await api.prisma.auditLog.findFirst({ where: { incidentId: row.id, eventType: 'AI_REVIEW_REQUIRED' } }));
    });
    await check('with AI off, reporting still works and a later AI answer is saved', async () => {
      providers.classify = null;
      assert.deepEqual((await api.call(null, 'POST', '/reports/classify-draft', await form(third))).body.data, { available: false, category: null, questions: [], insights: null });
      const { body, status } = await send(third, { category: 'GARBAGE' });
      assert.equal(status, 201);
      await assert.rejects(() => classify(body.data.reportId), /ML_SERVICE_503/);
      await api.prisma.aiAnalysis.updateMany({ where: { reportId: body.data.reportId }, data: { status: 'RETRY_WAIT' } });
      providers.classify = () => seen({ category: 'GARBAGE' });
      await classify(body.data.reportId);
      assert.equal((await api.prisma.aiAnalysis.findFirstOrThrow({ where: { reportId: body.data.reportId } })).status, 'COMPLETED');
    });

    await check('a signed-in citizen gets a number, no code, and nothing private leaks into the list', async () => {
      const { body, status } = await send(third, { category: 'STREETLIGHT' }, crypto.randomUUID(), citizen);
      assert.equal(status, 201);
      assert.ok(body.data.trackingId && !('secretCode' in body.data));
      const list = JSON.stringify((await api.call(citizen, 'GET', '/reports')).body);
      assert.ok(list.includes(body.data.reportId) && !/codeHash|contactEmail/.test(list));
    });
    await check('a guest who left an address is emailed once per step, and the address is then dropped from the queue', async () => {
      for (let count = 0; count < 300 && await processOneOutboxEvent(pool); count += 1);
      const jobs = (await api.prisma.job.findMany({ where: { type: 'ACCOUNT_EMAIL', idempotencyKey: { endsWith: guest.reportId } } }));
      assert.equal(jobs.length, 1, 'the second report joining must not email the first guest that it was received');
      assert.deepEqual([(jobs[0].payload as any).to, (jobs[0].payload as any).trackingNumber], ['guest@example.invalid', guest.trackingId]);
      await processAccountEmail(pool, { id: jobs[0].id, type: jobs[0].type, payload: jobs[0].payload, attempts: 1, max_attempts: 10 });
      assert.ok(!JSON.stringify((await api.prisma.job.findUniqueOrThrow({ where: { id: jobs[0].id } })).payload).includes('guest@'));
      await api.prisma.job.delete({ where: { id: jobs[0].id } });
    });
    await check('one person who sends too much does not stop another on the same connection', async () => {
      const busy = await api.user(UserRole.CITIZEN), quiet = await api.user(UserRole.CITIZEN), empty = (who: typeof busy) => api.call(who, 'POST', '/reports', new FormData());
      const statuses: number[] = [];
      for (let index = 0; index < 31; index += 1) statuses.push((await empty(busy)).status);
      assert.deepEqual([statuses[0], statuses[30], (await empty(quiet)).status], [400, 429, 400]);
    });
    await check('ward outlines are light and place search stays inside the city', async () => {
      const wards = await api.call(null, 'GET', '/geography/wards');
      assert.ok(wards.body.data.wards.length >= 85 && JSON.stringify(wards.body).length < 120_000, `${JSON.stringify(wards.body).length} bytes`);
      const { resolveLocationToWard } = await import('../../services/api/src/utils/geofence');
      for (const item of wards.body.data.wards) assert.ok(await resolveLocationToWard(item.center[0], item.center[1]), `${item.name}: its centre is outside every ward`);
      const feature = (name: string, at: { lat: number; lng: number }) => ({ geometry: { coordinates: [at.lng, at.lat] }, properties: { name } });
      providers.places = () => ({ features: [feature('School gate', first), feature('Far away', { lat: 28.6, lng: 77.2 })] });
      assert.deepEqual((await api.call(null, 'POST', '/geography/search', { query: 'school' })).body.data.places.map((item: any) => [item.label, item.ward]), [['School gate', ward.name]]);
      providers.places = null;
      assert.equal((await api.call(null, 'POST', '/geography/search', { query: 'school' })).status, 503);
      console.log(`        ward outlines: ${Math.round(JSON.stringify(wards.body).length / 1024)} KB`);
    });
  } finally {
    await pool.end();
    await api.stop([...new Set(incidentIds)]);
  }
  if (failed) { console.error(`\nReporting FAILED (${failed})`); process.exitCode = 1; } else console.log('\nReporting passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
