import assert from 'assert';
import { IncidentStatus, UserRole } from '@prisma/client';
import { stageOf, stepsOf } from './citizenReport';

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const event = (eventType: string, at: number, actorRole: UserRole | null = UserRole.WARD_OFFICER) => ({ eventType, actorRole, reason: null, reportId: null, createdAt: day(at) });
const incident = (status: IncidentStatus, change: object = {}) => ({ status, slaBreached: false, slaDeadline: null, ...change });
const states = (stage: Parameters<typeof stepsOf>[0], events: ReturnType<typeof event>[]) => stepsOf(stage, day(1), events).map((step) => step.state).join(' ');

assert.strictEqual(stageOf(incident('OPEN'), [event('CLASSIFICATION_ACCEPTED', 2, null)]), 'review', 'The AI accepting a type is not an official accepting the report');
assert.strictEqual(stageOf(incident('OPEN'), [event('CLASSIFICATION_ACCEPTED', 2)]), 'accepted');
assert.strictEqual(stageOf(incident('ASSIGNED', { slaDeadline: day(5) }), [], day(4)), 'assigned');
assert.strictEqual(stageOf(incident('ASSIGNED', { slaDeadline: day(5) }), [], day(6)), 'late');
assert.strictEqual(stageOf(incident('ESCALATED'), []), 'escalated');
assert.strictEqual(stageOf(incident('ESCALATED', { slaBreached: true }), []), 'lateEscalated');
assert.strictEqual(stageOf(incident('CITIZEN_CONFIRMATION', { slaBreached: true }), []), 'confirm', 'A finished repair is not shown as late');
for (const status of Object.values(IncidentStatus)) assert.ok(stageOf(incident(status), []), `${status} needs a stage`);

assert.strictEqual(states('review', []), 'done current next next next');
assert.strictEqual(states('assigned', [event('WORKER_ASSIGNED', 3)]), 'done done done current next');
assert.strictEqual(states('fixed', []), 'done done done done done');
assert.strictEqual(states('rejected', [event('REPORT_CLOSED', 2)]), 'done done');
const again = stepsOf('reopened', day(1), [event('WORKER_ASSIGNED', 2), event('RESOLUTION_SUBMITTED', 3, UserRole.FIELD_WORKER), event('CITIZEN_DISPUTED', 4, UserRole.CITIZEN)]);
assert.deepStrictEqual(again.map((step) => [step.state, step.at?.getUTCDate() ?? null]), [['done', 1], ['done', 2], ['current', null], ['next', null], ['next', null]]);
console.log('Citizen report progress checks passed');
