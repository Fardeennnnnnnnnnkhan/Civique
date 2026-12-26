import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../db';
import { can, Permission } from '../services/rbac';
import { needsTwoStepSetup, readCookie, userForAccessToken } from '../services/accountAccess';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string | null;
    role: UserRole;
  };
}

const presentedToken = (req: Request) => {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : readCookie(req.headers.cookie, 'civique_access');
};

const deny = (res: Response, status: number, code: string, message: string) => res.status(status).json({ success: false, error: { code, message } });

function authenticate({ beforeTwoStep, beforeNewPassword = false }: { beforeTwoStep: boolean; beforeNewPassword?: boolean }) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const token = presentedToken(req);
    if (!token) return deny(res, 401, 'UNAUTHORIZED', 'Access token required');
    if (!process.env.JWT_ACCESS_SECRET) return deny(res, 500, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured');
    try {
      const user = await userForAccessToken(token);
      if (!user) return deny(res, 403, 'FORBIDDEN', 'User is suspended or does not exist');
      if (!req.headers.authorization && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const csrf = readCookie(req.headers.cookie, 'civique_csrf');
        if (!csrf || csrf !== req.headers['x-csrf-token']) return deny(res, 403, 'CSRF_REQUIRED', 'CSRF token required');
      }
      if (!beforeNewPassword && user.mustChangePassword) return deny(res, 403, 'PASSWORD_CHANGE_REQUIRED', 'Choose your own password before you continue.');
      if (!beforeTwoStep && needsTwoStepSetup(user)) return deny(res, 403, 'TWO_STEP_SETUP_REQUIRED', 'Set up two-step sign-in before you continue.');
      req.user = { id: user.id, email: user.email, role: user.role };
    } catch (error) {
      const expired = error instanceof jwt.TokenExpiredError;
      if (!expired && !(error instanceof jwt.JsonWebTokenError)) return next(error);
      return deny(res, expired ? 401 : 403, expired ? 'ACCESS_TOKEN_EXPIRED' : 'FORBIDDEN', expired ? 'Access token expired' : 'Invalid access token');
    }
    next();
  };
}

export const authenticateJWT = authenticate({ beforeTwoStep: false });
/** Only for the few account routes an official needs while setting up two-step sign-in. */
export const authenticateBeforeTwoStep = authenticate({ beforeTwoStep: true });
/** Only for asking who is signed in, and for replacing a temporary password. */
export const authenticateBeforeNewPassword = authenticate({ beforeTwoStep: true, beforeNewPassword: true });

/** For public routes that show officials more. Anything short of full access is treated as a visitor. */
export async function identifyUser(req: AuthenticatedRequest): Promise<void> {
  const token = presentedToken(req);
  if (!token) return;
  try {
    const user = await userForAccessToken(token);
    if (user && !user.mustChangePassword && !needsTwoStepSetup(user)) req.user = { id: user.id, email: user.email, role: user.role };
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) throw error;
  }
}

/** Protects state-changing endpoints that authenticate with a browser cookie. */
export function requireCookieCsrf(req: Request, res: Response, next: NextFunction) {
  const cookieHeader = req.headers.cookie || '';
  const hasBrowserSession = /(?:^|;\s*)civique_(?:access|refresh)=/.test(cookieHeader);
  if (!hasBrowserSession) return next();
  const csrfCookie = cookieHeader.match(/(?:^|;\s*)civique_csrf=([^;]+)/)?.[1];
  const csrfHeader = req.headers['x-csrf-token'];
  if (!csrfCookie || typeof csrfHeader !== 'string' || csrfCookie !== csrfHeader) {
    return res.status(403).json({ success: false, error: { code: 'CSRF_REQUIRED', message: 'CSRF token required' } });
  }
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required'
        }
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      console.warn(JSON.stringify({ module: 'authorization', operation: 'role_check', status: 'DENIED', userId: req.user.id, role: req.user.role, method: req.method, route: req.baseUrl + req.path }));
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Insufficient permissions'
        }
      });
    }

    next();
  };
}

export function requirePermission(permission: Permission) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    let allowed = await can(req.user.role, permission);
    try {
      const rows = await prisma.$queryRaw<Array<{ allowed: boolean }>>`SELECT EXISTS (SELECT 1 FROM user_role_assignments ura JOIN role_permissions rp ON rp.role_id=ura.role_id JOIN permissions p ON p.id=rp.permission_id WHERE ura.user_id=${req.user.id}::uuid AND ura.status='ACTIVE' AND ura.starts_at<=NOW() AND (ura.expires_at IS NULL OR ura.expires_at>NOW()) AND p.key=${permission}) OR EXISTS (SELECT 1 FROM delegations d WHERE d.delegatee_id=${req.user.id}::uuid AND d.permission=${permission} AND d.starts_at<=NOW() AND d.expires_at>NOW() AND d.revoked_at IS NULL) AS allowed`;
      allowed = allowed || Boolean(rows[0]?.allowed);
    } catch { /* additive migration not applied: retain legacy compatibility policy */ }
    if (!allowed) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Permission denied.' } });
    next();
  };
}

/** For addresses that a field worker also uses for their own jobs: officials need the right, the worker does not. */
export function officialNeeds(permission: Permission) {
  const check = requirePermission(permission);
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => (req.user?.role === UserRole.FIELD_WORKER ? next() : check(req, res, next));
}
