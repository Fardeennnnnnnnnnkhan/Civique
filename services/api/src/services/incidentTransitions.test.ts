import assert from 'assert';
import { IncidentStatus } from '@prisma/client';
import { assertGenericTransitionAllowed, isValidIncidentTransition } from './incidentTransitions';

assert.strictEqual(isValidIncidentTransition(IncidentStatus.REPORTED, IncidentStatus.AI_REVIEW), true);
assert.strictEqual(isValidIncidentTransition(IncidentStatus.AI_REVIEW, IncidentStatus.RESOLVED), false);
assert.strictEqual(isValidIncidentTransition(IncidentStatus.RESOLVED, IncidentStatus.REOPENED), true);
assert.strictEqual(isValidIncidentTransition(IncidentStatus.REJECTED, IncidentStatus.OPEN), false);

// The generic command must never stand in for evidence, assignment, or a citizen decision.
const allowedTargets: IncidentStatus[] = ['AI_REVIEW', 'OPEN', 'REJECTED', 'ESCALATED'];
for (const from of Object.values(IncidentStatus)) for (const to of Object.values(IncidentStatus)) {
  const allowed = allowedTargets.includes(to) && !(to === 'OPEN' && (from === 'REPORTED' || from === 'AI_REVIEW'));
  if (allowed) assert.doesNotThrow(() => assertGenericTransitionAllowed(from, to));
  else assert.throws(() => assertGenericTransitionAllowed(from, to), { code: 'DEDICATED_COMMAND_REQUIRED' }, `${from} -> ${to} must be refused`);
}
console.log('Incident transition state-machine checks passed');
