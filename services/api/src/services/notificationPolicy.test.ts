import assert from 'node:assert/strict';
import { STAFF_EVENTS, choicesOf, reporterLine, staffTitle } from '@civique/notices';
import { notificationLink } from './notificationPolicy';

assert.equal(notificationLink('CITIZEN', 'WORK_STARTED', 'a'), '/report/a');
assert.equal(notificationLink('CITIZEN', 'AWAITING_CITIZEN_CONFIRMATION', 'a'), '/report/a?answer');
assert.equal(notificationLink('FIELD_WORKER', 'WORKER_ASSIGNED', 'a'), '/admin/worker?job=a');
assert.equal(notificationLink('WARD_OFFICER', 'RESOLUTION_SUBMITTED', 'a'), '/admin/incidents/a/repair');
assert.equal(notificationLink('WARD_OFFICER', 'WORK_ON_HOLD', null), null);

// Nobody can switch a deadline off in the app, and unknown choices do nothing.
assert.deepEqual(choicesOf({ deadline: { app: false, email: false }, work: { email: false }, digest: { app: true }, other: { app: true } }), { work: { app: true, email: false }, deadline: { app: true, email: false }, hold: { app: true, email: false }, answer: { app: true, email: false }, digest: { app: false, email: true } });
assert.deepEqual(choicesOf('nonsense').work, { app: true, email: true });
// Every event that staff hear about has words in both languages.
for (const type of Object.keys(STAFF_EVENTS)) for (const locale of ['en', 'hi']) assert.ok(staffTitle(type, locale), `${type} has no ${locale} title`);
// The steps that people who reported a problem hear about. Losing one would leave them without news.
for (const type of ['REPORT_RECEIVED', 'INCIDENT_ACKNOWLEDGED', 'WORKER_ASSIGNED', 'WORK_STARTED', 'AWAITING_CITIZEN_CONFIRMATION', 'CITIZEN_CONFIRMED', 'CITIZEN_DISPUTED', 'INCIDENT_REOPENED', 'REPORT_CLOSED', 'REPORT_JOINED', 'REPORT_SEPARATED']) for (const locale of ['en', 'hi']) assert.ok(reporterLine(type, locale), `${type} has no ${locale} line`);
assert.notEqual(reporterLine('WORK_STARTED', 'hi'), reporterLine('WORK_STARTED', 'en'));
assert.equal(reporterLine('WORK_ON_HOLD'), null);
console.log('Notification policy tests passed.');
