import type { NextFunction, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import type { AuthenticatedRequest } from '../middleware/auth';

/** Parts of Civique beside the way from report to repair. Each is off until the city admin switches it on. */
export const FEATURES = ['health', 'assets', 'predictions', 'socio', 'integrations'] as const;
export type Feature = (typeof FEATURES)[number];
export type Features = Record<Feature, boolean>;
export const featuresOf = (saved: Prisma.JsonValue | null | undefined): Features => {
  const own = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return Object.fromEntries(FEATURES.map((key) => [key, own[key] === true])) as Features;
};

/** What every visitor may know about this city: how to reach someone, how long data stays, and which parts exist. */
export async function siteOf(cityId?: string | null) {
  const city = await prisma.city.findFirst({ where: { active: true, ...(cityId ? { id: cityId } : {}) }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
  const saved = city && await prisma.citySettings.findUnique({ where: { cityId: city.id } });
  return { cityId: city?.id ?? null, city: city?.name ?? null, supportEmail: saved?.supportEmail ?? null, keepMonths: saved?.keepMonths ?? null, features: featuresOf(saved?.features) };
}

/** A part that is off answers as if it did not exist, also to someone who knows the address. */
export const featureGate = (feature: Feature) => async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { features } = await siteOf(typeof req.query.cityId === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.cityId) ? req.query.cityId : null);
    return features[feature] ? next() : res.status(404).json({ success: false, error: { code: 'FEATURE_OFF', message: 'This part of Civique is switched off in this city.' } });
  } catch (error) { return next(error); }
};
