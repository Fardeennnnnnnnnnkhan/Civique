import assert from 'node:assert/strict';
import { calculatePriority, evaluateIncidentPriority } from './priorityEngine';

const critical = calculatePriority({ category: 'SEWAGE', severity: 'CRITICAL', hazard: true, sensitiveLocation: true, reportCount: 8, corroboratedReports: 5, slaHoursRemaining: 0 });
assert.equal(critical.level, 'CRITICAL');
assert.ok(critical.signals.some((signal) => signal.key === 'PUBLIC_HAZARD'));
const ordinary = calculatePriority({ category: 'GARBAGE', severity: 'LOW' });
assert.equal(ordinary.level, 'LOW');
const same = calculatePriority({ category: 'POTHOLE', severity: 'HIGH', reportCount: 2, corroboratedReports: 1 });
assert.deepEqual(same, calculatePriority({ category: 'POTHOLE', severity: 'HIGH', reportCount: 2, corroboratedReports: 1 }));

// Intake-time evaluation must match the explanation endpoint's inputs (shared helper).
const now = Date.parse('2026-12-03T00:00:00Z');
const intake = evaluateIncidentPriority({ category: 'POTHOLE', reportCount: 1, createdAt: new Date(now), slaDeadline: null }, { description: 'Hazard: open drain, risk of accident' }, true, now);
assert.equal(intake.score, 40);
assert.equal(intake.level, 'MEDIUM');
assert.ok(intake.signals.some((signal) => signal.key === 'PUBLIC_HAZARD'));
const plain = evaluateIncidentPriority({ category: 'POTHOLE', reportCount: 1, createdAt: new Date(now), slaDeadline: null }, { description: 'Small crack in the road' }, true, now);
assert.equal(plain.score, 20);
// A citizen's urgency may be on the row, but it never changes the score.
const urgent = { description: 'Small crack in the road', severity: 'CRITICAL' };
assert.deepEqual(evaluateIncidentPriority({ category: 'POTHOLE', reportCount: 1, createdAt: new Date(now), slaDeadline: null }, urgent, true, now), plain);
// Words about a danger count only after an official has read them.
const unread = evaluateIncidentPriority({ category: 'POTHOLE', reportCount: 1, createdAt: new Date(now), slaDeadline: null }, { description: 'Hazard: open drain, risk of accident' }, false, now);
assert.equal(unread.score, 20);
assert.equal(unread.signals.find((signal) => signal.key === 'PUBLIC_HAZARD')?.points, 0);
console.log('Priority engine policy tests passed.');
