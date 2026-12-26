const BROWSERS: Array<[RegExp, string]> = [[/Edg(A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari']];
const SYSTEMS: Array<[RegExp, string]> = [[/Android/, 'Android'], [/iPhone|iPod/, 'iPhone'], [/iPad/, 'iPad'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']];

/** "Chrome on Android". Enough to recognise your own phone; the full browser signature is not kept with the session. */
export function deviceLabel(userAgent?: string | null): string | null {
  const find = (list: Array<[RegExp, string]>) => list.find(([pattern]) => pattern.test(userAgent ?? ''))?.[1];
  const browser = find(BROWSERS), system = find(SYSTEMS);
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? null;
}
