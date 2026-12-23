import { startApi } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { IncidentStatus, PriorityLevel, UserRole } from '@prisma/client';

/** Regression cover for the three access holes closed before the UI rebuild. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  try {
    const [ward, otherWard] = await api.prisma.ward.findMany({ take: 2, orderBy: { id: 'asc' }, include: { zone: true } });
    assert.ok(ward && otherWard, 'seeded wards are required');
    const scope = { cityId: ward.zone.cityId, zoneId: ward.zoneId, wardId: ward.id };
    const officer = await api.user(UserRole.WARD_OFFICER, scope);
    const outsider = await api.user(UserRole.WARD_OFFICER, { cityId: otherWard.zone.cityId, zoneId: otherWard.zoneId, wardId: otherWard.id });
    const superAdmin = await api.user(UserRole.SUPER_ADMIN);
    const worker = await api.user(UserRole.FIELD_WORKER, scope);
    const makeIncident = async (status: IncidentStatus) => {
      const incident = await api.prisma.incident.create({ data: { publicTrackingId: `CIV-ACCESS-${crypto.randomUUID()}`, category: 'POTHOLE', status, priority: PriorityLevel.MEDIUM, latitude: 22.7, longitude: 75.8, ...scope, beforePhotoUrls: [] } });
      incidentIds.push(incident.id);
      return incident;
    };
    const statusOf = async (id: string) => (await api.prisma.incident.findUniqueOrThrow({ where: { id } })).status;

    // 1. The unscoped legacy commands no longer exist, even for a Super Admin.
    const open = await makeIncident(IncidentStatus.OPEN);
    assert.equal((await api.call(superAdmin, 'POST', `/incidents/${open.id}/legacy-assign`, { assignedTo: worker.id })).status, 404);
    assert.equal((await api.call(superAdmin, 'PATCH', `/incidents/${open.id}/legacy-status`, { status: 'RESOLVED' })).status, 404);
    const untouched = await api.prisma.incident.findUniqueOrThrow({ where: { id: open.id } });
    assert.equal(untouched.status, IncidentStatus.OPEN);
    assert.equal(untouched.assignedTo, null);

    // 2. The generic command cannot replace evidence, verification, or the citizen's decision.
    const transition = (actor: typeof officer, id: string, to: string) => api.call(actor, 'POST', `/incidents/${id}/transition`, { to, idempotencyKey: crypto.randomUUID() });
    const refused: Array<[IncidentStatus, IncidentStatus]> = [
      ['AI_REVIEW', 'OPEN'], ['OPEN', 'ACKNOWLEDGED'], ['OPEN', 'ASSIGNED'], ['OPEN', 'DUPLICATE'], ['ASSIGNED', 'IN_PROGRESS'],
      ['IN_PROGRESS', 'RESOLUTION_SUBMITTED'], ['RESOLUTION_SUBMITTED', 'AI_VERIFICATION'], ['AI_VERIFICATION', 'CITIZEN_CONFIRMATION'],
      ['AI_VERIFICATION', 'REOPENED'], ['CITIZEN_CONFIRMATION', 'RESOLVED'], ['CITIZEN_CONFIRMATION', 'DISPUTED'], ['RESOLVED', 'REOPENED'],
    ];
    for (const [from, to] of refused) {
      const incident = await makeIncident(from);
      const result = await transition(superAdmin, incident.id, to);
      assert.equal(result.status, 409, `${from} -> ${to} returned ${result.status}`);
      assert.equal(result.body.error.code, 'DEDICATED_COMMAND_REQUIRED');
      assert.equal(await statusOf(incident.id), from);
      assert.equal(await api.prisma.auditLog.count({ where: { incidentId: incident.id } }), 0);
    }
    const reopened = await makeIncident(IncidentStatus.REOPENED);
    assert.equal((await transition(outsider, reopened.id, 'OPEN')).status, 403, 'another ward must be refused');
    assert.equal((await transition(worker, reopened.id, 'OPEN')).status, 403, 'field workers have their own commands');
    assert.equal((await transition(officer, reopened.id, 'OPEN')).status, 200, 'states without a dedicated command still work');

    // The two workbench buttons that used /transition now use these commands.
    assert.equal((await api.call(outsider, 'POST', `/incidents/${open.id}/acknowledge`)).status, 403);
    assert.equal((await api.call(officer, 'POST', `/incidents/${open.id}/acknowledge`)).status, 200);
    assert.equal(await statusOf(open.id), IncidentStatus.ACKNOWLEDGED);
    assert.equal((await api.call(officer, 'POST', `/incidents/${open.id}/assign-worker`, { workerId: worker.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() })).status, 200);
    assert.equal((await api.call(worker, 'POST', `/incidents/${open.id}/start`)).status, 200);
    assert.equal(await statusOf(open.id), IncidentStatus.IN_PROGRESS);
    assert.equal((await api.prisma.workOrder.findUniqueOrThrow({ where: { incidentId: open.id } })).status, 'IN_PROGRESS');

    // 3. Revoking a priority override is scoped, audited, and recalculates priority.
    const prioritised = await makeIncident(IncidentStatus.OPEN);
    const override = await api.call(officer, 'POST', `/incidents/${prioritised.id}/priority-override`, { level: 'CRITICAL', reason: 'School entrance' });
    assert.equal(override.status, 200, JSON.stringify(override.body));
    const revoke = (actor: typeof officer, id = override.body.data.overrideId) => api.call(actor, 'POST', `/incidents/priority-overrides/${id}/revoke`, { reason: 'Hazard fenced off' });
    assert.equal((await revoke(outsider)).status, 404, 'another ward must not learn that the override exists');
    assert.equal((await revoke(officer, 'not-a-uuid')).status, 404);
    assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: prioritised.id } })).priority, PriorityLevel.CRITICAL);
    assert.equal(await api.prisma.auditLog.count({ where: { incidentId: prioritised.id, eventType: 'PRIORITY_OVERRIDE_REVOKED' } }), 0);

    // Two simultaneous revocations: exactly one wins.
    const attempts = await Promise.all([revoke(officer), revoke(officer)]);
    assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), [200, 404]);
    const recalculated = await api.prisma.incident.findUniqueOrThrow({ where: { id: prioritised.id } });
    assert.notEqual(recalculated.priority, PriorityLevel.CRITICAL);
    assert.ok(recalculated.priorityScore < 75);
    const entries = await api.prisma.auditLog.findMany({ where: { incidentId: prioritised.id, eventType: 'PRIORITY_OVERRIDE_REVOKED' } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].actor, officer.id);
    const integrity = await api.call(superAdmin, 'GET', `/incidents/${prioritised.id}/audit/integrity`);
    assert.equal(integrity.body.data.integrity.valid, true, JSON.stringify(integrity.body));
  } finally {
    await api.stop(incidentIds);
  }
  console.log('Incident access regression checks passed');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
