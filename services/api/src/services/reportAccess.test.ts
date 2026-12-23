import assert from 'node:assert/strict';
import { IncidentStatus } from '@prisma/client';
import { canLinkTo } from '../utils/duplicate';
import { simplifyLine } from '../utils/geofence';
import { parseFollowUpAnswers } from './followUpAnswers';
import { hashSecretCode, secretCodeFor, storedGuestKey } from './reportAccess';

process.env.MFA_ENCRYPTION_KEY = '1'.repeat(64);
const key = '2f1c6c1e-6f0a-4c53-9d52-3b8d4f0f8a11';
const code = secretCodeFor(key);
assert.match(code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
assert.equal(secretCodeFor(key), code, 'a retry shows the same code');
assert.notEqual(secretCodeFor(key.replace('2f', '3f')), code);
assert.equal(hashSecretCode('CIV-IND-1', ` ${code.toLowerCase().replace('-', ' ')}`), hashSecretCode('CIV-IND-1', code), 'spaces and small letters are forgiven');
assert.notEqual(hashSecretCode('CIV-IND-1', code), hashSecretCode('CIV-IND-2', code), 'a code belongs to one report');
assert.ok(!storedGuestKey(key).includes(key));

const answer = { id: 'size', question: 'How big is it?', answer: 'About a car tyre' };
assert.deepEqual(parseFollowUpAnswers(undefined), []);
assert.deepEqual(parseFollowUpAnswers(JSON.stringify([{ ...answer, extra: 'dropped' }])), [answer]);
for (const bad of ['{', '{}', '[1]', JSON.stringify([{ ...answer, answer: '' }]), JSON.stringify(Array(6).fill(answer)), JSON.stringify([{ ...answer, answer: 'x'.repeat(241) }])]) assert.equal(parseFollowUpAnswers(bad), null, bad.slice(0, 40));

const here = { category: 'POTHOLE', cityId: 'indore', latitude: 22.72, longitude: 75.86 };
const open = { ...here, status: IncidentStatus.OPEN };
assert.equal(canLinkTo(open, here, 100), true);
for (const change of [{ category: 'GARBAGE' }, { cityId: 'other' }, { cityId: null }, { latitude: 22.7215 }, { status: IncidentStatus.RESOLVED }]) assert.equal(canLinkTo({ ...open, ...change }, here, 100), false, JSON.stringify(change));
assert.equal(canLinkTo({ ...open, category: 'OTHERS' }, { ...here, category: 'OTHER' }, 100), true);

assert.deepEqual(simplifyLine([[0, 0], [1, 0.0001], [2, 0], [2, 2]], 0.001), [[0, 0], [2, 0], [2, 2]]);
console.log('Report access, answers and duplicate rules passed.');
