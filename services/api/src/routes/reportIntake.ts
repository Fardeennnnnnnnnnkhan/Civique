import { perPerson } from '../utils/limits';
import crypto from 'crypto';
import { NextFunction, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { IncidentStatus, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { enqueueJob } from '../jobs/queue';
import { AuthenticatedRequest, authenticateJWT, identifyUser } from '../middleware/auth';
import { normalizeImageBuffer, uploadMiddleware } from '../middleware/upload';
import { askable, buildAdaptiveQuestions, builtInQuestions, describeInsights, normalizeAiQuestions } from '../services/aiIntakePolicy';
import { FollowUpAnswer, parseFollowUpAnswers } from '../services/followUpAnswers';
import { setClock } from '../services/deadlines';
import { persistIncidentPriority } from '../services/priorityEngine';
import { hashSecretCode, nextTrackingNumber, secretCodeFor, storedGuestKey } from '../services/reportAccess';
import { previewRouting, recordRoutingDecision } from '../services/routing';
import { isWorkflowSchemaCompatible } from '../services/schemaCompatibility';
import { CIVIQUE_TAXONOMY, ensureTaxonomyCategory } from '../services/taxonomy';
import { assignLeastLoadedWardOfficer } from '../services/triageAssignment';
import { emitLifecycle } from '../services/workflowEvents';
import { logIncidentChange } from '../utils/audit';
import { JOIN_METERS, canLinkTo, findNearbyIncidents } from '../utils/duplicate';
import { resolveLocationToWard } from '../utils/geofence';
import { classifyReportImage } from '../utils/ml';
import { broadcastIncident } from '../utils/socket';
import { supabase } from '../utils/supabase';

const router = Router();
const BUCKET = 'report-images';
const CONSENT_VERSION = 'civique-report-consent-v1';
const YEAR_MS = 365 * 86_400_000;

const fail = (res: Response, status: number, code: string, message: string) => res.status(status).json({ success: false, error: { code, message } });
const limiter = (minutes: number, max: number, message: string) => rateLimit({ windowMs: minutes * 60_000, max, keyGenerator: (req) => perPerson(req), standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message } } });

const reportLimiter = limiter(60, 30, 'Too many reports in one hour. Please try again later.');
const draftLimiter = limiter(15, 20, 'Too many photo checks in a short time. Please choose the type yourself.');
const nearbyLimiter = limiter(15, 40, 'Too many searches in a short time. Please try again shortly.');

/**
 * Guests and citizens may report. The web app adds `?as=account` when the person is signed in, so an expired
 * session is renewed instead of quietly turning their report into a guest report.
 */
async function guestOrCitizen(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const citizenOnly = () => req.user && req.user.role !== UserRole.CITIZEN ? fail(res, 403, 'CITIZEN_REQUIRED', 'Officials cannot send citizen reports. Sign out to report as a guest.') : next();
  if (req.query.as === 'account' || req.headers.authorization) return authenticateJWT(req, res, citizenOnly);
  try { await identifyUser(req); } catch (error) { return next(error); }
  // A cookie from another tab: the report belongs to that account, with the usual protection.
  if (req.user) { delete req.user; return authenticateJWT(req, res, citizenOnly); }
  next();
}

function receivePhoto(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  uploadMiddleware(req, res, (error: any) => {
    if (error?.message === 'LIMIT_UNSUPPORTED_FILE_TYPE') return fail(res, 400, 'INVALID_FILE_TYPE', 'Choose a JPG, PNG or WebP photo.');
    if (error?.code === 'LIMIT_FILE_SIZE') return fail(res, 400, 'FILE_TOO_LARGE', 'The photo is larger than 5 MB.');
    if (error) return fail(res, 400, 'UPLOAD_ERROR', 'The photo did not arrive complete. Please try again.');
    if (!req.file) return fail(res, 400, 'MISSING_FILE', 'Add a photo of the problem.');
    next();
  });
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
function pointFrom(body: Record<string, unknown>) {
  const latitude = Number.parseFloat(String(body.latitude)), longitude = Number.parseFloat(String(body.longitude));
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}
function categoryFrom(value: unknown) {
  const key = text(value).toUpperCase().replace(/^OTHERS$/, 'OTHER');
  return CIVIQUE_TAXONOMY[key] ? key : null;
}
/** The wizard asks for one description. Officials still need a short title for their lists. */
function titleFrom(description: string) {
  const first = description.split(/(?<=[.!?।])\s|\n/)[0].trim();
  const line = first.length >= 5 ? first : description.replace(/\s+/g, ' ');
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/\s+\S*$/, '')}…`;
}

const receiptFields = { access: { select: { trackingNumber: true } }, incident: { select: { id: true, status: true, publicTrackingId: true, ward: { select: { id: true, name: true } } } } } satisfies Prisma.ReportInclude;

/** The same answer for the first send and for every retry with the same key. */
async function receipt(storedKey: string, submissionKey: string, userId: string | null) {
  const report = await prisma.report.findUnique({ where: { idempotencyKey: storedKey }, include: receiptFields });
  if (!report) return null;
  if (report.submitterRef !== userId) return 'CONFLICT' as const;
  const trackingId = report.access?.trackingNumber ?? report.incident?.publicTrackingId;
  return {
    trackingId,
    ...(userId ? {} : { secretCode: secretCodeFor(submissionKey) }),
    reportId: report.id,
    incidentId: report.incident?.id,
    state: report.incident?.status,
    ward: report.incident?.ward ?? null,
    joinedTrackingId: report.incident && report.incident.publicTrackingId !== trackingId ? report.incident.publicTrackingId : null,
  };
}

// POST /api/v1/reports — one photo and its details, from a guest or a signed-in citizen.
router.post('/', guestOrCitizen, reportLimiter,
  async (_req, res, next) => (await isWorkflowSchemaCompatible().catch(() => false)) ? next() : fail(res, 503, 'SCHEMA_MIGRATION_REQUIRED', 'Reporting is not available right now. Please try again later.'),
  receivePhoto,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const userId = req.user?.id ?? null;
    const submissionKey = text(req.headers['idempotency-key']) || (userId ? crypto.randomUUID() : '');
    // A guest's key is what brings the secret code back after a lost reply, so it must be hard to guess.
    if (!userId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(submissionKey)) return fail(res, 400, 'SUBMISSION_KEY_REQUIRED', 'Please reload the page and send your report again.');
    if (submissionKey.length > 200) return fail(res, 400, 'SUBMISSION_KEY_INVALID', 'Please reload the page and send your report again.');
    const storedKey = userId ? submissionKey : storedGuestKey(submissionKey);

    const prior = await receipt(storedKey, submissionKey, userId);
    if (prior === 'CONFLICT') return fail(res, 409, 'IDEMPOTENCY_KEY_CONFLICT', 'This report was already sent from another account.');
    if (prior) return res.status(200).json({ success: true, data: { ...prior, idempotentReplay: true } });

    const point = pointFrom(body), category = categoryFrom(body.category), answers = parseFollowUpAnswers(body.followUpAnswers);
    const description = text(body.description), title = text(body.title) || titleFrom(description), landmark = text(body.landmark), contactEmail = userId ? '' : text(body.contactEmail).toLowerCase();
    if (!point) return fail(res, 400, 'VALIDATION_ERROR', 'Choose where the problem is.');
    if (description.length < 10 || description.length > 2000) return fail(res, 400, 'VALIDATION_ERROR', 'Describe the problem in 10 to 2000 characters.');
    if (title.length < 5 || title.length > 120) return fail(res, 400, 'VALIDATION_ERROR', 'The title must have 5 to 120 characters.');
    if (landmark.length > 200 || text(body.citizenName).length > 120 || text(body.citizenPhone).length > 20) return fail(res, 400, 'VALIDATION_ERROR', 'One of the details is too long.');
    if (contactEmail && (contactEmail.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(contactEmail))) return fail(res, 400, 'INVALID_EMAIL', 'Check the email address, or leave it empty.');
    if (!answers) return fail(res, 400, 'INVALID_AI_ANSWERS', 'Please answer the questions again.');
    if (body.consentVersion !== CONSENT_VERSION) return fail(res, 400, 'CONSENT_VERSION_INVALID', 'Agree to the use of your photo and location first.');
    if (!category || !(await ensureTaxonomyCategory(prisma, category))?.active) return fail(res, 400, 'INVALID_CATEGORY', 'Choose the type of problem.');
    for (const value of [body.deviceTimestamp, body.gpsTimestamp].filter(Boolean)) {
      const at = new Date(String(value)).getTime();
      if (Number.isNaN(at) || at > Date.now() + 5 * 60_000 || at < Date.now() - 30 * 86_400_000) return fail(res, 400, 'INVALID_CAPTURE_TIME', 'The time of the photo or location is not valid.');
    }

    const uploaded: string[] = [];
    try {
      const place = await resolveLocationToWard(point.latitude, point.longitude);
      if (!place) return fail(res, 422, 'GEOGRAPHY_OUT_OF_BOUNDS', 'This spot is outside the area Civique covers. Move the pin inside the city.');
      let image: Awaited<ReturnType<typeof normalizeImageBuffer>>;
      try { image = await normalizeImageBuffer(req.file!.buffer, req.file!.mimetype); }
      catch { return fail(res, 400, 'INVALID_IMAGE_CONTENT', 'We could not open this photo. Please choose another one.'); }

      const stem = crypto.randomBytes(24).toString('hex');
      const originalPath = `reports/original/${stem}.${image.original.mimeType.split('/')[1].replace('jpeg', 'jpg')}`;
      const photoPath = `reports/normalized/${stem}.webp`;
      const store = async (path: string, data: Buffer, contentType: string) => {
        const { error } = await supabase.storage.from(BUCKET).upload(path, data, { contentType, upsert: false });
        if (error) throw new Error(`STORAGE_UPLOAD_FAILED: ${error.message}`);
        uploaded.push(path);
      };
      const stored = await Promise.allSettled([store(originalPath, req.file!.buffer, image.original.mimeType), store(photoPath, image.buffer, image.mimeType)]);
      const broken = stored.find((result) => result.status === 'rejected');
      if (broken?.status === 'rejected') throw broken.reason;

      const joinId = text(body.duplicateIncidentId);
      const created = await prisma.$transaction(async (tx) => {
        const trackingNumber = await nextTrackingNumber(tx, place.cityName);
        const where = { cityId: place.cityId, zoneId: place.zoneId, wardId: place.wardId };
        let incidentId: string;
        if (joinId) {
          // Only the reporter can say it is the same problem. The server still checks that it can be.
          const [locked] = /^[0-9a-f-]{36}$/i.test(joinId) ? await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM incidents WHERE id=${joinId}::uuid FOR UPDATE` : [];
          const target = locked && await tx.incident.findUnique({ where: { id: locked.id } });
          if (!target?.isPublic || !canLinkTo(target, { category, cityId: place.cityId, ...point }, JOIN_METERS)) throw new Error('INVALID_DUPLICATE_SELECTION');
          incidentId = target.id;
          await tx.incident.update({ where: { id: incidentId }, data: { reportCount: { increment: 1 }, beforePhotoUrls: { push: photoPath } } });
        } else {
          const routing = await previewRouting(tx, { category, cityId: place.cityId, wardId: place.wardId });
          const department = routing.department ?? await tx.department.findFirst({ where: { cityId: place.cityId, name: 'General Administration' } });
          const incident = await tx.incident.create({
            data: {
              publicTrackingId: trackingNumber, category, status: IncidentStatus.AI_REVIEW, priority: 'MEDIUM', ...point, ...where,
              departmentId: department?.id ?? null,
              reportCount: 1, beforePhotoUrls: [photoPath],
            },
          });
          incidentId = incident.id;
          await setClock(tx, incident, { start: incident.createdAt });
          await recordRoutingDecision(tx, { incidentId, category, cityId: place.cityId, wardId: place.wardId, previousDepartmentId: null }, routing);
          const owner = await assignLeastLoadedWardOfficer(tx, { incidentId, wardId: place.wardId, assignedById: userId });
          await emitLifecycle(tx, { incidentId, eventType: owner.officerId ? 'WARD_OWNER_ASSIGNED' : 'WARD_OWNER_UNASSIGNED', state: IncidentStatus.AI_REVIEW, actorRole: UserRole.CITIZEN, actorLabel: 'Civique routing', metadata: { officerId: owner.officerId, reason: owner.reason }, correlationId: `ward-owner:${incidentId}` });
        }

        const report = await tx.report.create({
          data: {
            incidentId, submitterRef: userId, photoUrl: photoPath, title, description, ...point,
            categorySuggested: category, categoryConfirmed: category,
            captureMethod: body.captureMethod === 'CAMERA_LIVE' ? 'CAMERA_LIVE' : 'UPLOAD',
            deviceTimestamp: body.deviceTimestamp ? new Date(String(body.deviceTimestamp)) : null,
            gpsTimestamp: body.gpsTimestamp ? new Date(String(body.gpsTimestamp)) : null,
            citizenName: text(body.citizenName) || null, citizenPhone: text(body.citizenPhone) || null, landmark: landmark || null,
            severity: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(text(body.severity)) ? text(body.severity) : null,
            followUpAnswers: answers.length ? answers : undefined,
            consentVersion: CONSENT_VERSION, consentedAt: new Date(), idempotencyKey: storedKey, submissionStatus: 'RECEIVED',
            access: { create: { trackingNumber, codeHash: userId ? null : hashSecretCode(trackingNumber, secretCodeFor(submissionKey)), contactEmail: contactEmail || null, locale: body.language === 'hi' ? 'hi' : 'en' } },
          },
        });
        await logIncidentChange(tx, incidentId, joinId ? 'REPORT_JOINED_BY_REPORTER' : 'INCIDENT_CREATED', userId ?? 'GUEST', { reportId: report.id, trackingNumber, category, wardId: place.wardId, aiStatus: 'PENDING' });
        await tx.aiAnalysis.create({ data: { reportId: report.id, provider: 'pending', model: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b', promptVersion: 'm13-v2', schemaVersion: 'm13-v2', result: { citizenCategory: category }, status: 'PENDING' } });
        const keep = { reportId: report.id, isPrivate: true, retentionUntil: new Date(Date.now() + YEAR_MS) };
        const original = await tx.mediaAsset.create({ data: { ...keep, storagePath: originalPath, sha256: image.original.sha256, mimeType: image.original.mimeType, byteSize: req.file!.size, width: image.original.width, height: image.original.height } });
        await tx.mediaAsset.create({ data: { ...keep, storagePath: photoPath, sha256: image.sha256, mimeType: image.mimeType, byteSize: image.buffer.length, width: image.width, height: image.height, kind: 'NORMALIZED', sourceAssetId: original.id, normalizedAt: new Date() } });
        await enqueueJob(tx, { type: 'REPORT_CLASSIFICATION', payload: { reportId: report.id }, idempotencyKey: `report-classification:${report.id}`, maxAttempts: 12 });
        const { status } = await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { status: true } });
        await emitLifecycle(tx, { incidentId, reportId: report.id, eventType: 'REPORT_RECEIVED', state: status, actorRole: UserRole.CITIZEN, actorLabel: 'Citizen', metadata: { trackingId: trackingNumber, wardId: place.wardId }, correlationId: `report-received:${report.id}` });
        await persistIncidentPriority(tx, incidentId);
        return { incidentId };
      }, { maxWait: 10_000, timeout: 45_000 });

      void prisma.incident.findUnique({ where: { id: created.incidentId }, include: { ward: true, reports: true } })
        .then((incident) => { if (incident) broadcastIncident(joinId ? 'incident:updated' : 'incident:created', incident); })
        .catch((error) => console.error('Live update for a new report failed:', error));
      return res.status(201).json({ success: true, data: await receipt(storedKey, submissionKey, userId) });
    } catch (error: any) {
      if (uploaded.length) await supabase.storage.from(BUCKET).remove(uploaded).catch((cleanup) => console.error('Uploaded photo was not removed:', cleanup));
      // Two copies of the same send can arrive together. The second one gets the first one's receipt.
      if (error?.code === 'P2002') {
        const twin = await receipt(storedKey, submissionKey, userId);
        if (twin && twin !== 'CONFLICT') return res.status(200).json({ success: true, data: { ...twin, idempotentReplay: true } });
      }
      if (error?.message === 'INVALID_DUPLICATE_SELECTION') return fail(res, 400, 'INVALID_DUPLICATE_SELECTION', 'That problem is closed or is not the same type and place. Send yours as a new report.');
      console.error('Report submission failed:', error);
      if (error?.code === 'P2028' || /Transaction API error|Transaction not found/i.test(String(error?.message))) return fail(res, 503, 'REPORT_PERSISTENCE_TIMEOUT', 'The report was not saved in time. Please send it again.');
      return fail(res, 500, 'REPORT_SUBMISSION_FAILED', 'Your report was not saved. Please send it again.');
    }
  });

// POST /api/v1/reports/classify-draft — advice while the person is still writing. Never blocks or decides anything.
router.post('/classify-draft', guestOrCitizen, draftLimiter, receivePhoto, async (req, res) => {
  let image: Awaited<ReturnType<typeof normalizeImageBuffer>>;
  // The copy sent to the AI provider is redrawn without the camera's hidden details such as place and phone model.
  try { image = await normalizeImageBuffer(req.file!.buffer, req.file!.mimetype); }
  catch { return fail(res, 400, 'INVALID_IMAGE_CONTENT', 'We could not open this photo. Please choose another one.'); }
  const answers: FollowUpAnswer[] | null = parseFollowUpAnswers(req.body.followUpAnswers);
  if (!answers) return fail(res, 400, 'INVALID_AI_ANSWERS', 'Please answer the questions again.');
  const result = await classifyReportImage(image.buffer, 'report.webp', image.mimeType, text(req.body.description).slice(0, 2000), Object.fromEntries(answers.map((item) => [item.question, item.answer])));
  const insights = describeInsights(result);
  const category = result.decision === 'REJECT' ? null : categoryFrom(result.category);
  const offered = category && await prisma.category.findUnique({ where: { key: category }, select: { active: true, aiSuggests: true } });
  if (!category || category === 'OTHER' || (offered && !(offered.active && offered.aiSuggests))) return res.json({ success: true, data: { available: Boolean(insights), category: null, questions: [], insights } });
  // The model writes its questions in English. Other languages get Civique's own, which the web app translates.
  const own = req.body.language && req.body.language !== 'en' ? [] : normalizeAiQuestions(result.followUpQuestions, result.decision ?? 'REVIEW_REQUIRED');
  const questions = (own.length ? own : buildAdaptiveQuestions({ category })).map(askable);
  return res.json({ success: true, data: { available: true, category, questions, builtIn: !own.length, insights } });
});

// GET /api/v1/reports/questions — Civique's own questions for every type. They do not depend on the AI.
router.get('/questions', (_req, res) => res.set('Cache-Control', 'public, max-age=3600').json({ success: true, data: { questions: builtInQuestions() } }));

// POST /api/v1/reports/nearby — open problems close to the pin, for "Is it one of these?". POST keeps the place out of addresses and logs.
router.post('/nearby', nearbyLimiter, async (req, res) => {
  const point = pointFrom(req.body ?? {}), category = categoryFrom(req.body?.category);
  if (!point || !category) return fail(res, 400, 'VALIDATION_ERROR', 'A type and a place are required.');
  try {
    const place = await resolveLocationToWard(point.latitude, point.longitude);
    const found = place ? await findNearbyIncidents(prisma, { category, cityId: place.cityId, ...point }) : [];
    // Distances are rounded up to 50 m: the public map never gives an exact spot, so this must not either.
    return res.json({ success: true, data: { incidents: found.slice(0, 3).map((item) => ({ id: item.id, trackingId: item.publicTrackingId, category: item.category, status: item.status, withinMeters: Math.max(50, Math.ceil(item.distanceMeters / 50) * 50), reportCount: item.reportCount })) } });
  } catch (error) {
    console.error('Nearby search failed:', error);
    return fail(res, 500, 'NEARBY_UNAVAILABLE', 'We could not check for similar reports.');
  }
});

export default router;
