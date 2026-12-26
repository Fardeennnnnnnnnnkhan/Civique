import { Router, Response } from 'express';
import { prisma } from '../db';
import reportIntake from './reportIntake';
import { Prisma, UserRole } from '@prisma/client';
import { createSignedMediaUrl } from '../utils/supabase';
import { AuthenticatedRequest, authenticateJWT } from '../middleware/auth';
import { evaluateModelCanary, getActiveAiModel } from '../services/aiIntakePolicy';
import { incidentScope } from '../utils/scope';
import { withoutReporter } from '../utils/reporterPrivacy';
import { citizenReport, citizenReports } from '../services/citizenReport';

const router = Router();
router.use(reportIntake);

// GET /api/v1/reports
// Fetches reports (Scoped to CITIZEN to view their own, and official roles to view all)
router.get('/ai-status', authenticateJWT, async (_req: AuthenticatedRequest, res: Response) => {
  const model = getActiveAiModel();
  return res.json({ success: true, data: { model, canary: evaluateModelCanary(model), guarantees: ['advisory_only', 'human_override_required_for_uncertain_results', 'submission_never_blocked_by_ai'] } });
});

router.get('/', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const actor = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    if (!actor) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Active account required.' } });
    // Citizens see their own reports, without the names, priorities and AI details that officials work with.
    if (user.role === UserRole.CITIZEN) return res.json({ success: true, reports: await citizenReports(user.id) });
    const where: Prisma.ReportWhereInput = { incident: { is: incidentScope(actor) } };

    const reports = await prisma.report.findMany({
      where,
      include: {
        incident: {
          include: {
            ward: true,
            worker: {
              select: {
                id: true,
                email: true
              }
            },
            assignee: {
              select: {
                id: true,
                email: true,
                role: true
              }
            }
          }
        },
        aiAnalyses: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, provider: true, model: true, promptVersion: true, schemaVersion: true, category: true, confidence: true, result: true, status: true, createdAt: true }
        }
      },
      orderBy: {
        createdAt: 'desc'
      },
      // No page lists reports for officials any more; the queue has paging and filters.
      take: 100
    }) as any[];

    if (reports.length) {
      const details = await prisma.$queryRaw<Array<{ id: string; title: string }>>`SELECT id,title FROM reports WHERE id=ANY(${reports.map((report) => report.id)}::uuid[])`;
      const titleMap = new Map(details.map((row) => [row.id, row.title]));
      reports.forEach((report) => { report.title = titleMap.get(report.id) || 'Civic issue report'; });
    }

    const deptIds = reports
      .map(r => r.incident?.departmentId)
      .filter(id => !!id) as string[];

    if (deptIds.length > 0) {
      const depts = await prisma.department.findMany({
        where: { id: { in: deptIds } }
      });
      const deptMap = new Map(depts.map(d => [d.id, d]));
      reports.forEach(r => {
        if (r.incident && r.incident.departmentId) {
          r.incident.department = deptMap.get(r.incident.departmentId);
        }
      });
    }

    return res.json({
      success: true,
      reports: reports.map(({ photoUrl: _privateStoragePath, ...report }) => withoutReporter(report))
    });
  } catch (error: any) {
    console.error('Failed to query reports:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while fetching reports.',
      }
    });
  }
});

// GET /api/v1/reports/:id/timeline — append-only, citizen-safe lifecycle history.
router.get('/:id/timeline', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    if (!actor) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Active account required.' } });
    let report = await prisma.report.findFirst({ where: { id: req.params.id, ...(actor.role === UserRole.CITIZEN ? { submitterRef: actor.id } : { incident: { is: incidentScope(actor) } }) }, select: { id: true, incidentId: true } });
    // Notification links historically contain the Incident ID. Resolve that
    // form as well as the canonical Report ID so official and citizen links
    // both open the same timeline safely.
    if (!report) {
      const incident = await prisma.incident.findFirst({
        where: actor.role === UserRole.CITIZEN
          ? { id: req.params.id, reports: { some: { submitterRef: actor.id } } }
          : { id: req.params.id, ...incidentScope(actor) },
        select: { id: true, reports: { where: actor.role === UserRole.CITIZEN ? { submitterRef: actor.id } : undefined, orderBy: { createdAt: 'asc' }, take: 1, select: { id: true } } },
      });
      if (incident?.reports[0]) report = { id: incident.reports[0].id, incidentId: incident.id };
    }
    if (!report?.incidentId) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report was not found.' } });
    const events = await prisma.$queryRawUnsafe<Array<{ id: string; sequence: bigint; eventType: string; lifecycleState: string | null; actorRole: string | null; actorLabel: string | null; metadata: unknown; createdAt: Date }>>(`SELECT id,sequence,event_type "eventType",lifecycle_state "lifecycleState",actor_role "actorRole",actor_label "actorLabel",metadata,created_at "createdAt" FROM incident_timeline_events WHERE incident_id=$1::uuid ${actor.role === UserRole.CITIZEN ? "AND visibility='CITIZEN'" : ''} ORDER BY sequence`, report.incidentId);
    const forCitizen = actor.role === UserRole.CITIZEN;
    return res.json({ success: true, data: { events: events.map(({ metadata, actorLabel, ...event }) => ({ ...event, ...(forCitizen ? {} : { metadata, actorLabel }), sequence: event.sequence.toString() })) } });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: error.message || 'Unable to load timeline.' } });
  }
});

// POST /api/v1/reports/:id/retry-analysis
router.post('/:id/retry-analysis', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    if (!actor) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Active account required.' } });
    const report = await prisma.report.findFirst({ where: { id: req.params.id, ...(actor.role === UserRole.CITIZEN ? { submitterRef: actor.id } : { incident: { is: incidentScope(actor) } }) }, include: { aiAnalyses: { orderBy: { createdAt: 'desc' }, take: 1 } } });
    if (!report) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report was not found.' } });
    const latest = report.aiAnalyses[0];
    if (latest && !['PENDING', 'FAILED', 'RETRY_WAIT', 'REVIEW_REQUIRED'].includes(latest.status)) return res.status(409).json({ success: false, error: { code: 'ANALYSIS_NOT_RETRYABLE', message: 'The latest analysis is not retryable.' } });
    const job = await prisma.job.findUnique({ where: { idempotencyKey: `report-classification:${report.id}` } });
    if (job?.status === 'RUNNING') return res.status(202).json({ success: true, data: { status: 'RUNNING' } });
    await prisma.job.upsert({ where: { idempotencyKey: `report-classification:${report.id}` }, create: { type: 'REPORT_CLASSIFICATION', payload: { reportId: report.id }, idempotencyKey: `report-classification:${report.id}`, maxAttempts: 12 }, update: { status: 'QUEUED', availableAt: new Date(), attempts: 0, lastError: null, completedAt: null } });
    if (latest) await prisma.$executeRaw`UPDATE ai_analyses SET status='PENDING',failure_code=NULL WHERE id=${latest.id}::uuid`;
    return res.status(202).json({ success: true, data: { status: 'QUEUED' } });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: error.message || 'Unable to retry analysis.' } });
  }
});

/** An official can join a report to another problem, or undo that. Links sent before then still name the old problem. */
async function movedReport(incidentId: string, userId: string) {
  const [moved] = await prisma.$queryRaw<Array<{ id: string }>>`SELECT r.id FROM duplicate_decisions d JOIN reports r ON r.id=d.report_id WHERE ${incidentId}::uuid IN (d.source_incident_id,d.incident_id) AND d.decision<>'NOT_DUPLICATE' AND r.submitter_ref=${userId}::uuid ORDER BY d.created_at DESC LIMIT 1`;
  return moved ? citizenReport({ id: moved.id, submitterRef: userId }, userId) : null;
}

// GET /api/v1/reports/:id
// Fetches a single report by ID
router.get('/:id', authenticateJWT, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const actor = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, role: true, cityId: true, zoneId: true, wardId: true, departmentId: true } });
    if (!actor) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Active account required.' } });
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report was not found.' } });
    // Notifications link to the problem, not to the report, so either id works.
    if (user.role === UserRole.CITIZEN) {
      const own = await citizenReport({ submitterRef: user.id, OR: [{ id }, { incidentId: id }] }, user.id) ?? await movedReport(id, user.id);
      return own ? res.json({ success: true, report: own }) : res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report was not found.' } });
    }
    const accessWhere: Prisma.ReportWhereInput = { incident: { is: incidentScope(actor) } };

    let report = await prisma.report.findFirst({
      where: { id, ...accessWhere },
      include: {
        aiAnalyses: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, provider: true, model: true, promptVersion: true, schemaVersion: true, category: true, confidence: true, result: true, status: true, createdAt: true }
        },
        incident: {
          include: {
            ward: true,
            worker: {
              select: {
                id: true,
                email: true
              }
            },
            assignee: {
              select: {
                id: true,
                email: true,
                role: true
              }
            }
          }
        }
      }
    }) as any;

    if (!report) {
      // If not found as a report ID, check if the ID belongs to an incident
      const incident = await prisma.incident.findFirst({
        where: { id, ...incidentScope(actor) },
        include: {
          ward: true,
          worker: {
            select: {
              id: true,
              email: true
            }
          },
          assignee: {
            select: {
              id: true,
              email: true,
              role: true
            }
          },
          reports: {
            orderBy: {
              createdAt: 'asc'
            }
          }
        }
      }) as any;

      if (incident && incident.reports.length > 0) {
        const firstReport = incident.reports[0];
        report = {
          ...firstReport,
          incident: {
            id: incident.id,
            publicTrackingId: incident.publicTrackingId,
            category: incident.category,
            status: incident.status,
            priority: incident.priority,
            latitude: incident.latitude,
            longitude: incident.longitude,
            createdAt: incident.createdAt,
            resolvedAt: incident.resolvedAt,
            resolvedNotes: incident.resolvedNotes,
            ward: incident.ward,
            worker: incident.worker,
            assignee: incident.assignee,
            departmentId: incident.departmentId
          }
        };
      }
    }

    // Populate department details manually
    if (report && report.incident && report.incident.departmentId) {
      const dept = await prisma.department.findUnique({
        where: { id: report.incident.departmentId }
      });
      report.incident.department = dept;
    }

    if (!report) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Report with ID ${id} was not found.`,
        }
      });
    }

    report.photoUrl = await createSignedMediaUrl(report.photoUrl).catch(() => null);
    const workflow = await prisma.$queryRaw<Array<{ title: string; triageOwnerId: string | null; triageOwnerEmail: string | null }>>`
      SELECT r.title,i.triage_owner_id "triageOwnerId",u.email "triageOwnerEmail"
      FROM reports r LEFT JOIN incidents i ON i.id=r.incident_id LEFT JOIN users u ON u.id=i.triage_owner_id WHERE r.id=${report.id}::uuid`;
    report.title = workflow[0]?.title || 'Civic issue report';
    if (report.incident) report.incident.triageOwner = workflow[0]?.triageOwnerId ? { id: workflow[0].triageOwnerId, email: workflow[0].triageOwnerEmail, role: 'WARD_OFFICER' } : null;

    return res.json({
      success: true,
      report: withoutReporter(report)
    });
  } catch (error: any) {
    console.error('Failed to fetch report detail:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: error.message || 'An unexpected error occurred while fetching report details.',
      }
    });
  }
});

export default router;
