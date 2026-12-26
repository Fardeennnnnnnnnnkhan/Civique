/**
 * How many problems to expect in the next seven days. It is a plain calculation from the past weeks, tested against
 * weeks it did not know. When it is no better than repeating last week, it says nothing.
 */
export const FORECAST_VERSION = 'm21-weekly-v2';
export const WEEKS = 12, HELD_OUT = 4, ENOUGH = 30, SHOWN = 5;
/** Newer weeks count more. Each week further back counts 0.8 of the one after it. */
const FADE = 0.8;

/** `weeks`: counts per week, oldest first. */
export function expectNext(weeks: number[]): number {
  let sum = 0, weight = 0;
  for (let index = 0; index < weeks.length; index += 1) { const share = FADE ** (weeks.length - 1 - index); sum += weeks[index] * share; weight += share; }
  return weight ? sum / weight : 0;
}
/** Eight of ten weeks should fall in here. `spread`: how far, in units of the usual jump of a count. Pure chance would need 1.28. */
export const CHANCE = 1.28;
export function rangeOf(expected: number, spread: number): { low: number; high: number } {
  const reach = Math.max(CHANCE, spread) * Math.sqrt(Math.max(expected, 0.5));
  return { low: Math.max(0, Math.floor(expected - reach)), high: Math.ceil(expected + reach) };
}

export type Check = { weeks: number; error: number; plainError: number; inRange: number; ranges: number; passed: boolean; spread: number };
/** Predicts each of the last weeks from the weeks before it only, and compares with what came. */
export function checkForecast(series: number[][]): Check {
  let error = 0, plain = 0, count = 0, inRange = 0, ranges = 0;
  const seen: Array<[number, number]> = [], misses: number[] = [];
  for (const weeks of series) for (let step = HELD_OUT; step >= 1; step -= 1) {
    const past = weeks.slice(0, weeks.length - step), came = weeks[weeks.length - step], expected = expectNext(past);
    error += Math.abs(came - expected); plain += Math.abs(came - (past.at(-1) ?? 0)); count += 1;
    misses.push(Math.abs(came - expected) / Math.sqrt(Math.max(expected, 0.5)));
    seen.push([expected, came]);
  }
  // As wide as it had to be for eight of ten tested weeks. One odd ward cannot stretch it for all the others.
  const spread = Math.max(CHANCE, misses.sort((a, b) => a - b)[Math.ceil(misses.length * 0.8) - 1] ?? CHANCE);
  for (const [expected, came] of seen) { const { low, high } = rangeOf(expected, spread); ranges += 1; if (came >= low && came <= high) inRange += 1; }
  const round = (value: number) => Math.round((count ? value / count : 0) * 10) / 10;
  return { weeks: HELD_OUT, error: round(error), plainError: round(plain), inRange, ranges, passed: count > 0 && error <= plain, spread: Math.round(spread * 100) / 100 };
}
export type Trend = 'more' | 'same' | 'fewer';
/** Only a clear step counts as a change. */
export const trendOf = (expected: number, last: number): Trend => (expected - last >= Math.max(2, last * 0.25) ? 'more' : last - expected >= Math.max(2, last * 0.25) ? 'fewer' : 'same');
