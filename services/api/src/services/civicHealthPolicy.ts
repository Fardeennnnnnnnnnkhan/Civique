/**
 * One number for a ward, from 0 to 100, and what it is made of. The names of the parts are the ones that saved
 * policies already use; what they measure is written beside each. A part without enough problems behind it is left
 * out, and the others count more, instead of a guess standing in for it.
 */
export const CIVIC_HEALTH_VERSION = 'm19-v2';
export const HEALTH_PARTS = ['unresolvedBurden', 'slaCompliance', 'resolutionQuality', 'severityRisk', 'recurrence', 'citizenConfirmation'] as const;
export type HealthPart = (typeof HEALTH_PARTS)[number];
export type HealthWeights = Record<HealthPart, number>;
export const DEFAULT_HEALTH_WEIGHTS: Readonly<HealthWeights> = { unresolvedBurden: 0.2, severityRisk: 0.15, slaCompliance: 0.2, recurrence: 0.15, resolutionQuality: 0.2, citizenConfirmation: 0.1 };
export const MINIMUM = 5;

/** `reported`: every checked problem of the period. `fixed`: those of them that are fixed. */
export type HealthInput = { reported: number; fixed: number; timed: number; onTime: number; medianHours: number | null; dangerousOpen: number; openedAgain: number; confirmed: number };
export type HealthLevel = 'good' | 'fair' | 'poor';
export type HealthResult = { score: number | null; level: HealthLevel | null; parts: Record<HealthPart, number | null> };

const share = (part: number, whole: number) => (whole >= MINIMUM ? Math.round((part / whole) * 100) : null);
/** A day or less is full marks, ten days or more is none. */
const speed = (hours: number) => Math.round(Math.max(0, Math.min(100, 100 - ((hours - 24) / 216) * 100)));
export const levelOf = (score: number): HealthLevel => (score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor');

export function calculateCivicHealth(input: HealthInput, weights: HealthWeights = DEFAULT_HEALTH_WEIGHTS): HealthResult {
  const parts: HealthResult['parts'] = {
    unresolvedBurden: share(input.fixed, input.reported), slaCompliance: share(input.onTime, input.timed), resolutionQuality: input.fixed >= MINIMUM && input.medianHours !== null ? speed(input.medianHours) : null,
    severityRisk: share(input.reported - input.dangerousOpen, input.reported), recurrence: share(input.fixed - input.openedAgain, input.fixed), citizenConfirmation: share(input.confirmed, input.fixed),
  };
  if (input.reported < MINIMUM) return { score: null, level: null, parts: Object.fromEntries(HEALTH_PARTS.map((part) => [part, null])) as HealthResult['parts'] };
  const counted = HEALTH_PARTS.filter((part) => parts[part] !== null), weight = counted.reduce((sum, part) => sum + weights[part], 0);
  // With less than half of the weight measured, the number would say more than anyone knows.
  if (weight < 0.5) return { score: null, level: null, parts };
  const score = Math.round(counted.reduce((sum, part) => sum + parts[part]! * weights[part], 0) / weight);
  return { score, level: levelOf(score), parts };
}
/** Whole percent, all parts named, a hundred together. */
export const areWeights = (value: unknown): value is HealthWeights => {
  if (!value || typeof value !== 'object') return false;
  const own = value as Record<string, unknown>;
  return Object.keys(own).length === HEALTH_PARTS.length && HEALTH_PARTS.every((part) => typeof own[part] === 'number' && (own[part] as number) >= 0 && (own[part] as number) <= 1) && Math.abs(HEALTH_PARTS.reduce((sum, part) => sum + (own[part] as number), 0) - 1) < 0.001;
};
