import assert from 'node:assert/strict';
import { checkForecast, expectNext, rangeOf, trendOf } from './forecastPolicy';

assert.equal(expectNext([]), 0);
assert.equal(expectNext([4, 4, 4]), 4);
assert.ok(expectNext([0, 0, 10]) > 10 / 3 && expectNext([0, 0, 10]) < 10, 'newer weeks count more, but not alone');
assert.deepEqual(rangeOf(0, 1), { low: 0, high: 1 });
const calm = Array.from({ length: 9 }, () => Array(12).fill(5)), odd = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 200];
assert.equal(checkForecast([...calm, odd]).spread, 1.28, 'one odd ward does not widen the range of the others');
const narrow = rangeOf(10, 1), wide = rangeOf(10, 4);
assert.ok(narrow.low > 0 && wide.low < narrow.low && wide.high > narrow.high, 'jumpy counts give a wider range');
// Counts that jump up and down: the average is better than repeating the last week.
const jumpy = checkForecast([[8, 2, 9, 1, 8, 2, 9, 1, 8, 2, 9, 1]]);
assert.ok(jumpy.passed && jumpy.error < jumpy.plainError);
// A steady climb: repeating the last week is better, so the calculation has to keep quiet.
const climb = checkForecast([[2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]]);
assert.ok(!climb.passed && climb.error > climb.plainError);
assert.equal(checkForecast([]).passed, false, 'nothing was tested');
assert.equal(jumpy.ranges, 4);
assert.deepEqual([trendOf(10, 5), trendOf(5, 10), trendOf(6, 5), trendOf(1, 0)], ['more', 'fewer', 'same', 'same']);
console.log('Forecast calculation tests passed.');
