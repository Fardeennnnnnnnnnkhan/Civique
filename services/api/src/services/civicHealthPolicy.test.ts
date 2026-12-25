import assert from 'node:assert/strict';
import { DEFAULT_HEALTH_WEIGHTS, areWeights, calculateCivicHealth } from './civicHealthPolicy';

const ward = { reported: 20, fixed: 15, timed: 20, onTime: 18, medianHours: 24, dangerousOpen: 1, openedAgain: 0, confirmed: 12 };
const none = calculateCivicHealth({ ...ward, reported: 4 });
assert.deepEqual([none.score, none.level, Object.values(none.parts).every((part) => part === null)], [null, null, true], 'four problems say nothing');
const good = calculateCivicHealth(ward);
assert.deepEqual(good.parts, { unresolvedBurden: 75, slaCompliance: 90, resolutionQuality: 100, severityRisk: 95, recurrence: 100, citizenConfirmation: 80 });
assert.deepEqual([good.score, good.level], [90, 'good']);
// Nothing was fixed: speed, lasting repairs and confirmations are unknown, not zero and not a hundred.
const open = calculateCivicHealth({ ...ward, fixed: 0, onTime: 0, medianHours: null, confirmed: 0 });
assert.deepEqual([open.parts.resolutionQuality, open.parts.recurrence, open.parts.citizenConfirmation], [null, null, null]);
assert.deepEqual([open.score, open.level], [26, 'poor']);
assert.equal(calculateCivicHealth({ ...ward, fixed: 0, timed: 0, onTime: 0, medianHours: null, confirmed: 0 }).score, null, 'too little is measured');
assert.equal(calculateCivicHealth({ ...ward, medianHours: 240 }).parts.resolutionQuality, 0);
// Nobody confirmed anything, although repairs were closed.
assert.equal(calculateCivicHealth({ ...ward, confirmed: 0 }).parts.citizenConfirmation, 0);
assert.ok(areWeights(DEFAULT_HEALTH_WEIGHTS) && !areWeights({ ...DEFAULT_HEALTH_WEIGHTS, recurrence: 0.5 }) && !areWeights({ unresolvedBurden: 1 }) && !areWeights({ ...DEFAULT_HEALTH_WEIGHTS, recurrence: -0.05, slaCompliance: 0.4 }));
console.log('Civic health scoring tests passed.');
