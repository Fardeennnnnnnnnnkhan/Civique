import { Router, Response } from 'express';
import { z } from 'zod';
import { TOPICS, choicesOf, cityAlertsOf } from '@civique/notices';
import { prisma } from '../db';
import { AuthenticatedRequest, authenticateJWT } from '../middleware/auth';
import { mailIsReady } from '../services/accountEmails';
import { notificationLink } from '../services/notificationPolicy';

const router = Router();

/** What this person wants to hear about. Staff choose per topic; citizens choose their two kinds of email under /account. */
const preferencesOf = async (userId: string) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, cityId: true, notificationPreferences: { select: { choices: true } } } });
  // What the city switched off for staff. A personal choice cannot bring it back, so the page says so.
  const { staff } = cityAlertsOf(user.cityId ? (await prisma.citySettings.findUnique({ where: { cityId: user.cityId }, select: { alerts: true } }))?.alerts : null);
  const [{ oversight }] = await prisma.$queryRaw<Array<{ oversight: boolean }>>`SELECT oversight_notifications oversight FROM users WHERE id=${userId}::uuid`;
  return { choices: choicesOf(user.notificationPreferences?.choices), emailReady: mailIsReady(), city: staff, oversight: user.role === 'SUPER_ADMIN' ? oversight : null };
};
router.get('/preferences', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json({ success: true, data: { preferences: await preferencesOf(req.user!.id) } }); }
  catch (error) { console.error('Failed to read notification choices:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Unable to load your choices.' } }); }
});

const choice = z.object({ app: z.boolean(), email: z.boolean() }).partial().strict();
const preferencesBody = z.object({ choices: z.object({ work: choice, deadline: choice, hold: choice, answer: choice, digest: choice }).partial().strict().optional(), oversight: z.boolean().optional() }).strict();
router.patch('/preferences', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const body = preferencesBody.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Check your choices and try again.' } });
  const { choices, oversight } = body.data;
  if (oversight !== undefined && req.user!.role !== 'SUPER_ADMIN') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only super administrators can configure platform oversight.' } });
  try {
    const userId = req.user!.id;
    if (choices) {
      const now = (await prisma.notificationPreference.findUnique({ where: { userId }, select: { choices: true } }))?.choices as Record<string, object> | null;
      const next = Object.fromEntries(TOPICS.map((topic) => [topic, { ...choicesOf(now)[topic], ...choices[topic] }]));
      await prisma.notificationPreference.upsert({ where: { userId }, update: { choices: next }, create: { userId, choices: next } });
    }
    if (oversight !== undefined) await prisma.$executeRaw`UPDATE users SET oversight_notifications=${oversight} WHERE id=${userId}::uuid`;
    return res.json({ success: true, data: { preferences: await preferencesOf(userId) } });
  } catch (error) { console.error('Failed to save notification choices:', error); return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Your choices could not be saved.' } }); }
});

/**
 * GET /api/v1/notifications
 * Retrieve all in-app notifications for the authenticated user, sorted by date.
 */
router.get('/', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = req.user!;

    const limitValue = Number(req.query.limit); const limit = Number.isFinite(limitValue) ? Math.min(Math.max(Math.trunc(limitValue), 1), 50) : 20;
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
    const notifications = await prisma.notification.findMany({
      where: { userId: actor.id, ...(req.query.unread === 'true' ? { read: false } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: {
        incident: {
          select: {
            id: true,
            publicTrackingId: true,
            category: true,
            status: true,
            ward: { select: { name: true } }
          }
        }
      }
    });

    const hasMore = notifications.length > limit; const page = notifications.slice(0, limit); const unreadCount = await prisma.notification.count({ where: { userId: actor.id, read: false } });
    return res.json({
      success: true,
      data: {
        notifications: page.map((notification) => ({
          ...notification,
          link: notificationLink(actor.role, notification.type, notification.incidentId),
        })),
        unreadCount,
        pagination: { limit, hasMore, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null }
      }
    });
  } catch (error: any) {
    console.error('Failed to query notifications:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while querying notifications.'
      }
    });
  }
});

router.get('/unread-count', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  const unreadCount = await prisma.notification.count({ where: { userId: req.user!.id, read: false } });
  return res.json({ success: true, data: { unreadCount } });
});

/**
 * POST /api/v1/notifications/:id/read
 * Marks a single notification as read.
 */
router.post('/:id/read', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const actor = req.user!;

    const notification = await prisma.notification.findUnique({
      where: { id }
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Notification not found.'
        }
      });
    }

    if (notification.userId !== actor.id) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'You are not authorized to modify this notification.'
        }
      });
    }

    const updated = await prisma.notification.update({
      where: { id },
      data: { read: true }
    });

    return res.json({
      success: true,
      data: {
        notification: updated
      }
    });
  } catch (error: any) {
    console.error('Failed to mark notification as read:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while marking notification as read.'
      }
    });
  }
});

/**
 * POST /api/v1/notifications/read-all
 * Marks all notifications for the user as read.
 */
router.post('/read-all', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = req.user!;

    await prisma.notification.updateMany({
      where: { 
        userId: actor.id,
        read: false
      },
      data: { read: true }
    });

    return res.json({
      success: true,
      message: 'All notifications marked as read.'
    });
  } catch (error: any) {
    console.error('Failed to mark all notifications as read:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while marking all notifications as read.'
      }
    });
  }
});

export default router;
