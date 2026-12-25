import type { NextFunction, Response } from 'express';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { identifyUser } from '../middleware/auth';
import type { AuthenticatedRequest } from '../middleware/auth';
import { readCookie } from './accountAccess';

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
  const city = await prisma.city.findFirst({ where: cityId ? { id: cityId } : { active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
  const saved = city && await prisma.citySettings.findUnique({ where: { cityId: city.id } });
  const [names] = city ? await prisma.$queryRaw<Array<{ hi: string | null }>>`SELECT display_name_hi hi FROM tenant_settings WHERE city_id=${city.id}::uuid` : [];
  return { cityId: city?.id ?? null, city: city?.name ?? null, cityHi: names?.hi ?? null, supportEmail: saved?.supportEmail ?? null, keepMonths: saved?.keepMonths ?? null, features: featuresOf(saved?.features) };
}

export const openCities = () => prisma.$queryRaw<Array<{ id: string; name: string; nameHi: string | null }>>`SELECT c.id,c.name,t.display_name_hi "nameHi" FROM cities c LEFT JOIN tenant_settings t ON t.city_id=c.id WHERE c.active ORDER BY c.created_at,c.id`;
export const cityBySlug = async (slug: string) => (await prisma.$queryRaw<Array<{ id: string }>>`SELECT c.id FROM cities c JOIN tenant_settings t ON t.city_id=c.id WHERE c.active AND t.slug=${slug.toLowerCase()}`)[0]?.id ?? null;
export const workingCity = async (userId: string) => (await prisma.$queryRaw<Array<{ id: string | null }>>`SELECT working_city_id id FROM users WHERE id=${userId}::uuid`)[0]?.id ?? null;
/**
 * The city that this request is about. Officials: their own. A super admin: the one they work on.
 * Everyone else: the one they chose, or else the first one.
 */
export async function cityOf(req: AuthenticatedRequest): Promise<string | null> {
  if (!req.user) await identifyUser(req);
  if (req.user && req.user.role !== UserRole.CITIZEN) {
    const own = req.user.role === UserRole.SUPER_ADMIN ? await workingCity(req.user.id) : (await prisma.user.findUnique({ where: { id: req.user.id }, select: { cityId: true } }))?.cityId;
    if (own) return own;
  }
  const chosen = readCookie(req.headers.cookie, 'civique_city'), cities = await openCities();
  return (cities.find((city) => city.id === chosen) ?? cities[0])?.id ?? null;
}

/** A part that is off answers as if it did not exist, also to someone who knows the address. */
export const featureGate = (feature: Feature) => async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { features } = await siteOf(await cityOf(req));
    return features[feature] ? next() : res.status(404).json({ success: false, error: { code: 'FEATURE_OFF', message: 'This part of Civique is switched off in this city.' } });
  } catch (error) { return next(error); }
};
