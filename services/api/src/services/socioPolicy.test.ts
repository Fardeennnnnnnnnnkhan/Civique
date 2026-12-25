import assert from 'node:assert/strict';
import { aliasProblem, decodeCursor, encodeCursor, textProblem } from './socioPolicy';

assert.equal(textProblem('The hole beside the temple is getting deeper.'), null);
assert.equal(textProblem('Too short'), 'SHORT');
assert.equal(textProblem('x'.repeat(601)), 'LONG');
for (const text of ['Please call me on 98260 12345 today', 'Write to asha@example.org about it', 'फ़ोन करें ९८२६० १२३४५ अभी', 'Number 9-8-2-6-0-1-2-3-4-5 is mine']) assert.equal(textProblem(text), 'CONTACT', text);
for (const text of ['See https://spam.example/x now please', 'Buy it at cheapthings.com today']) assert.equal(textProblem(text), 'LINK', text);
assert.equal(textProblem('It has been broken since 2024, near house 12 and 14.'), null, 'years and house numbers are fine');
for (const alias of ['Asha K', 'आशा', 'road_watcher-7']) assert.equal(aliasProblem(alias), null, alias);
for (const alias of ['A', ' Asha', 'a'.repeat(31), '<b>x</b>', 'me 9826012345']) assert.equal(aliasProblem(alias), 'ALIAS', alias);
for (const alias of ['IMC helpdesk', 'Civique team', 'Ward Officer', 'नगर निगम']) assert.equal(aliasProblem(alias), 'ALIAS_OFFICIAL', alias);
const at = new Date('2026-12-25T10:00:00.123Z'), id = '5f2c290a-8222-450a-b987-3a7ef9318626';
assert.deepEqual(decodeCursor(encodeCursor(at, id)), { at, id });
assert.equal(decodeCursor('nonsense'), null);
console.log('Community rule tests passed.');
