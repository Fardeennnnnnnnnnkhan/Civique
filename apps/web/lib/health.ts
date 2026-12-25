export const HEALTH_PARTS = ['unresolvedBurden', 'slaCompliance', 'resolutionQuality', 'severityRisk', 'recurrence', 'citizenConfirmation'] as const;
export type HealthPart = (typeof HEALTH_PARTS)[number];
export type Weights = Record<HealthPart, number>;
export type Health = { score: number | null; level: 'good' | 'fair' | 'poor' | null; reported: number | null; parts: Record<HealthPart, number | null> };
export type Ward = Health & { id: string; name: string; number: string | null };
type Base = { period: { days: 30 | 90; from: string; to: string; sliceDays: number }; minimum: number; weights: Weights; city: Health };
export type CityHealth = Base & { name: string | null; wards: Ward[] };
export type WardHealth = Base & { ward: Ward; history: Array<{ day: string; score: number }> };
