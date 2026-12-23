import { ApiResult, photo, providers, startApi } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { createPool } from '../../services/worker/src/queue';
import { processOneOutboxEvent } from '../../services/worker/src/lifecycleOutbox';
import { processReportClassification } from '../../services/worker/src/reportClassification';
import { processResolutionVerification } from '../../services/worker/src/resolutionVerification';
import { resolveLocationToWard } from '../../services/api/src/utils/geofence';

/**
 * AGENTS.md section 32 golden workflow, over the real HTTP API and the real worker processors.
 * Only storage and ML are stubbed. Reporting uses a signed-in citizen: guest reporting is Module 2.
 */
type Scenario = {
  name: string;
  classification: null | { confidence: number; decision: string };
  verification: null | { outcome: string; confidence: number };
};
const scenarios: Scenario[] = [
  { name: 'AI confident', classification: { confidence: 0.93, decision: 'ACCEPT' }, verification: { outcome: 'VERIFIED', confidence: 0.91 } },
  { name: 'AI unsure, officer classifies', classification: { confidence: 0.45, decision: 'REVIEW_REQUIRED' }, verification: { outcome: 'VERIFIED', confidence: 0.91 } },
  { name: 'AI unavailable, officials decide', classification: null, verification: null },
];

function ok(result: ApiResult, status = 200) {
  assert.equal(result.status, status, `HTTP ${result.status}: ${JSON.stringify(result.body?.error ?? result.body)}`);
  return result.body;
}

async function main() {
  const api = await startApi();
  const pool = createPool();
  const incidentIds: string[] = [];
  const failures: string[] = [];
  try {
    // A ward without officers makes our officer the deterministic triage owner.
    const wards = await api.prisma.ward.findMany({ where: { users: { none: {} } }, include: { zone: true }, orderBy: { id: 'asc' } });
    const ward = wards[0];
    const department = await api.prisma.department.findFirstOrThrow({ where: { name: 'Public Works Department' } });
    const scope = { cityId: ward.zone.cityId, zoneId: ward.zoneId, wardId: ward.id };
    const citizen = await api.user(UserRole.CITIZEN);
    const officer = await api.user(UserRole.WARD_OFFICER, scope);
    const worker = await api.user(UserRole.FIELD_WORKER, { ...scope, departmentId: department.id });
    const auditor = await api.user(UserRole.SUPER_ADMIN);
    const points = await pointsInside(ward.id, ward.boundary, scenarios.length);

    for (const [index, scenario] of scenarios.entries()) {
      console.log(`\n${scenario.name}`);
      const point = points[index];
      let incidentId = '';
      let reportId = '';
      const status = async () => (await api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } })).status;
      const runJob = async (key: string, process: typeof processReportClassification | typeof processResolutionVerification) => {
        const job = await api.prisma.job.findUniqueOrThrow({ where: { idempotencyKey: key } });
        await process(pool, { id: job.id, type: job.type, payload: job.payload, attempts: 1, max_attempts: job.maxAttempts });
      };
      const check = async (name: string, work: () => Promise<void>) => {
        try { await work(); console.log(`  PASS  ${name}`); return true; }
        catch (error) {
          const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
          failures.push(`${scenario.name} > ${name}: ${reason}`);
          console.log(`  FAIL  ${name}\n        ${reason}`);
          return false;
        }
      };
      /** A failed step blocks every step after it. */
      const step = async (name: string, work: () => Promise<void>) => { if (!await check(name, work)) throw new Error('BLOCKED'); };

      providers.classify = scenario.classification && (() => ({ success: true, category: 'POTHOLE', engine: 'stub', model_version: 'golden-flow', issue: { evidence_quality: 'HIGH' }, authenticity: { verdict: 'LIKELY_AUTHENTIC', confidence: 0.9 }, ...scenario.classification }));
      providers.verify = scenario.verification && (() => ({ success: true, rationale: 'stub', authenticity: { verdict: 'LIKELY_AUTHENTIC' }, ...scenario.verification }));

      try {
        await step('citizen report creates an incident', async () => {
          const form = new FormData();
          form.set('image', await photo(), 'pothole.jpg');
          for (const [key, value] of Object.entries({ title: 'Deep pothole near the crossing', description: 'A deep pothole is damaging vehicles at the crossing.', category: 'POTHOLE', latitude: String(point.lat), longitude: String(point.lng), consentVersion: 'civique-report-consent-v1' })) form.set(key, value);
          const body = ok(await api.call(citizen, 'POST', '/reports', form, { 'idempotency-key': crypto.randomUUID() }), 201);
          ({ incidentId, reportId } = body.data);
          incidentIds.push(incidentId);
          assert.equal(body.data.ward.id, ward.id);
          assert.equal(await status(), 'AI_REVIEW');
        });
        if (scenario.classification) {
          await step('worker saves the AI classification', async () => {
            await runJob(`report-classification:${reportId}`, processReportClassification);
            assert.equal(await status(), scenario.classification!.decision === 'ACCEPT' ? 'OPEN' : 'AI_REVIEW');
          });
        } else {
          await step('an AI outage leaves the report intact for retry', async () => {
            await assert.rejects(() => runJob(`report-classification:${reportId}`, processReportClassification), /ML_SERVICE_503/);
            assert.equal(await status(), 'AI_REVIEW');
          });
        }
        if (await status() === 'AI_REVIEW') await step('officer confirms the category', async () => {
          ok(await api.call(officer, 'POST', `/incidents/${incidentId}/confirm-classification`, { category: 'POTHOLE', reason: 'Visible in the photo' }));
          assert.equal(await status(), 'OPEN');
        });
        await step('incident appears on the public map', async () => {
          const response = await api.call(citizen, 'GET', '/incidents?category=POTHOLE');
          assert.ok(JSON.stringify(ok(response)).includes(incidentId), 'incident is missing from the public list');
        });
        await step('officer sees it in the queue', async () => {
          assert.ok(JSON.stringify(ok(await api.call(officer, 'GET', '/incidents/admin-queue'))).includes(incidentId), 'incident is missing from the officer queue');
        });
        await step('officer acknowledges', async () => { ok(await api.call(officer, 'POST', `/incidents/${incidentId}/acknowledge`)); });
        await step('officer routes to a department', async () => {
          ok(await api.call(officer, 'POST', `/incidents/${incidentId}/route`, { reason: 'Road surface' }));
          assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } })).departmentId, department.id);
        });
        await step('officer assigns a field worker', async () => { ok(await api.call(officer, 'POST', `/incidents/${incidentId}/assign-worker`, { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() })); });
        await step('worker starts the job', async () => {
          ok(await api.call(worker, 'POST', `/incidents/${incidentId}/start`));
          assert.equal(await status(), 'IN_PROGRESS');
        });
        await step('worker submits evidence', async () => {
          const form = new FormData();
          form.set('photo', await photo(), 'repaired.jpg');
          for (const [key, value] of Object.entries({ resolvedNotes: 'Filled and compacted the pothole.', latitude: String(point.lat), longitude: String(point.lng), idempotencyKey: crypto.randomUUID() })) form.set(key, value);
          const body = ok(await api.call(worker, 'POST', `/incidents/${incidentId}/resolution-submissions`, form));
          assert.equal(await status(), 'AI_VERIFICATION');
          if (scenario.verification) await runJob(`resolution-verification:${body.data.submissionId}`, processResolutionVerification);
          else await assert.rejects(() => runJob(`resolution-verification:${body.data.submissionId}`, processResolutionVerification), /ML_VERIFICATION/);
        });
        if (!scenario.verification) await step('officer verifies the evidence', async () => { ok(await api.call(officer, 'POST', `/incidents/${incidentId}/verification-review`, { outcome: 'APPROVE', reason: 'Repair is visible' })); });
        await step('evidence reaches the citizen for a decision', async () => { assert.equal(await status(), 'CITIZEN_CONFIRMATION'); });
        await step('citizen confirms and the incident is resolved', async () => {
          ok(await api.call(citizen, 'POST', `/incidents/${incidentId}/confirm-resolution`, { action: 'CONFIRM', idempotencyKey: crypto.randomUUID() }));
          assert.equal(await status(), 'RESOLVED');
        });
        await check('citizen is notified at each stage', async () => {
          for (let processed = 0; processed < 200 && await processOneOutboxEvent(pool); processed += 1);
          const types = new Set((await api.prisma.notification.findMany({ where: { incidentId, userId: citizen.id } })).map((row) => row.type));
          for (const type of ['REPORT_RECEIVED', 'WORKER_ASSIGNED', 'WORK_STARTED', 'AWAITING_CITIZEN_CONFIRMATION']) assert.ok(types.has(type), `no ${type} notification`);
        });
        await check('audit chain is intact', async () => {
          assert.equal(ok(await api.call(auditor, 'GET', `/incidents/${incidentId}/audit/integrity`)).data.integrity.valid, true);
        });
        await check('every important change is in the audit chain', async () => {
          const recorded = new Set((await api.prisma.auditLog.findMany({ where: { incidentId } })).map((row) => row.eventType));
          const missing: string[] = [];
          for (const [label, events] of Object.entries({ classification: ['CLASSIFICATION_CONFIRMED', 'INCIDENT_AI_CLASSIFIED'], routing: ['DEPARTMENT_ROUTED'], assignment: ['WORKER_ASSIGNED'], verification: ['RESOLUTION_AI_VERIFIED', 'RESOLUTION_OFFICIALLY_VERIFIED'], 'citizen decision': ['CITIZEN_CONFIRMED'] })) if (!events.some((event) => recorded.has(event))) missing.push(label);
          assert.deepEqual(missing, [], `not audited: ${missing.join(', ')}`);
        });
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'BLOCKED') throw error;
        console.log('  ----  remaining steps blocked');
      }
    }
  } finally {
    await pool.end();
    await api.stop(incidentIds);
  }
  if (failures.length) {
    console.error(`\nGolden flow FAILED (${failures.length}):\n${failures.map((failure) => `- ${failure}`).join('\n')}`);
    process.exitCode = 1;
  } else console.log('\nGolden flow passed');
}

/** Points in the ward at least ~200m apart, so scenarios are not linked as duplicates. */
async function pointsInside(wardId: string, boundary: unknown, count: number) {
  const { type, coordinates } = boundary as { type: string; coordinates: any };
  const ring = (type === 'Polygon' ? coordinates[0] : coordinates[0][0]) as [number, number][];
  const lngs = ring.map((pair) => pair[0]);
  const lats = ring.map((pair) => pair[1]);
  const found: Array<{ lat: number; lng: number }> = [];
  for (let lat = Math.min(...lats); lat < Math.max(...lats) && found.length < count; lat += 0.002)
    for (let lng = Math.min(...lngs); lng < Math.max(...lngs) && found.length < count; lng += 0.002)
      if ((await resolveLocationToWard(lat, lng))?.wardId === wardId) found.push({ lat, lng });
  assert.equal(found.length, count, 'the test ward is too small for the scenarios');
  return found;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
