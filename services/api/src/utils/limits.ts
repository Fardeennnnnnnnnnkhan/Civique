import { ipKeyGenerator } from 'express-rate-limit';
import type { AuthenticatedRequest } from '../middleware/auth';

/** Counts per person where we know them: many phones share one internet address. Guests are counted per address. */
export const perPerson = (req: AuthenticatedRequest) => req.user?.id ?? ipKeyGenerator(req.ip ?? '');
