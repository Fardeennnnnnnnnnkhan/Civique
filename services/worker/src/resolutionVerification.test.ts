import assert from 'node:assert/strict';
import { isSure } from './resolutionVerification';

const good = { outcome: 'VERIFIED', confidence: 0.9, same_place: 'YES', after_issue_visible: false, authenticity: { verdict: 'LIKELY_REAL' } };
assert.equal(isSure(good), true);
for (const doubt of [{ outcome: 'REVIEW_REQUIRED' }, { outcome: 'REJECTED' }, { confidence: 0.79 }, { confidence: undefined }, { same_place: 'NO' }, { same_place: 'UNSURE' }, { after_issue_visible: true }, { authenticity: { verdict: 'SUSPICIOUS' } }]) assert.equal(isSure({ ...good, ...doubt }), false, JSON.stringify(doubt));
console.log('Repair check rule tests passed.');
