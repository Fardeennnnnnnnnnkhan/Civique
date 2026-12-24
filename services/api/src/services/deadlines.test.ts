import assert from 'node:assert/strict';
import { addHours, clockMs, stepsDue } from './deadlines';

const rules = { policyId: null, warningHours: 4, zoneLateHours: 24, cityLateHours: 48, stopOnDaysOff: true, holidays: ['2027-01-26'] };
const at = (text: string) => new Date(`${text}:00+05:30`);
const same = (left: Date, right: Date) => assert.equal(left.toISOString(), right.toISOString());

// Saturday 10:00 plus 24 hours: Sunday does not count.
same(addHours(at('2027-01-02T10:00'), 24, true, rules), at('2027-01-04T10:00'));
same(addHours(at('2027-01-02T10:00'), 24, false, rules), at('2027-01-03T10:00'));
// Republic Day is a holiday in these rules, and a problem reported on it starts to count at midnight.
same(addHours(at('2027-01-25T20:00'), 6, true, rules), at('2027-01-27T02:00'));
same(addHours(at('2027-01-26T15:00'), 5, true, rules), at('2027-01-27T05:00'));
// There and back gives the same number of hours, also half hours.
assert.equal(clockMs(at('2027-01-02T10:00'), at('2027-01-04T10:00'), true, rules), 24 * 3_600_000);
assert.equal(clockMs(at('2027-01-04T10:00'), at('2027-01-02T10:00'), true, rules), -24 * 3_600_000);
same(addHours(at('2027-01-04T10:00'), 1.5, true, rules), at('2027-01-04T11:30'));

const deadline = at('2027-01-02T10:00');
assert.deepEqual(stepsDue(deadline, at('2027-01-02T05:59'), true, rules), []);
assert.deepEqual(stepsDue(deadline, at('2027-01-02T06:00'), true, rules), ['WARN']);
assert.deepEqual(stepsDue(deadline, deadline, true, rules), ['DUE']);
assert.deepEqual(stepsDue(deadline, at('2027-01-03T12:00'), true, rules), ['DUE'], 'Sunday does not make it later');
assert.deepEqual(stepsDue(deadline, at('2027-01-03T12:00'), false, rules), ['DUE', 'ZONE']);
assert.deepEqual(stepsDue(deadline, at('2027-01-04T10:00'), true, rules), ['DUE', 'ZONE']);
assert.deepEqual(stepsDue(deadline, at('2027-01-05T10:00'), true, rules), ['DUE', 'ZONE', 'CITY']);
console.log('Deadline rules tests passed.');
