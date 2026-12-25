import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { supabase } from '../utils/supabase';
import { recordAdminEvent } from './adminHistory';

/**
 * After a problem has been closed for as long as the city decided, what could point to a person goes: photos, words,
 * names, contacts and the exact place. The problem itself stays, with its type, ward and dates, so figures and the
 * history keep fitting. Nothing is erased while the city has not decided.
 */
const CLOSED: IncidentStatus[] = ['RESOLVED', 'REJECTED', 'DUPLICATE'];
const BATCH = 25, BUCKET = 'report-images';
export const cutOff = (months: number, now = new Date()) => { const at = new Date(now); at.setUTCMonth(at.getUTCMonth() - months); return at; };
/** Closed for that long, and quiet for that long: an answer or a new decision starts the time again. */
const due = (cityId: string, before: Date): Prisma.IncidentWhereInput => ({ cityId, erasedAt: null, status: { in: CLOSED }, createdAt: { lt: before }, OR: [{ resolvedAt: null }, { resolvedAt: { lt: before } }], timelineEvents: { none: { createdAt: { gte: before } } }, reports: { none: { createdAt: { gte: before } } } });
export const countDue = (cityId: string, months: number, now = new Date()) => prisma.incident.count({ where: due(cityId, cutOff(months, now)) });

/** Storage paths only. A full address belongs to something else and is left alone. */
const paths = (...values: unknown[]) => [...new Set(values.flat().filter((value): value is string => typeof value === 'string' && value.length > 0 && !/^[a-z]+:\/\//i.test(value)))];
async function eraseIncident(id: string, before: Date): Promise<boolean> {
  const incident = await prisma.incident.findUnique({ where: { id }, include: { reports: { include: { mediaAssets: true } }, resolutionSubmissions: true, resolutionDecisions: true } });
  if (!incident) return false;
  const appeals = await prisma.$queryRaw<Array<{ photo_path: string | null }>>`SELECT photo_path FROM resolution_appeals WHERE incident_id=${id}::uuid`;
  const files = paths(incident.beforePhotoUrls, incident.afterPhotoUrls, incident.reports.map((report) => report.photoUrl), incident.reports.flatMap((report) => report.mediaAssets.map((asset) => asset.storagePath)), incident.resolutionSubmissions.flatMap((item) => [item.evidencePath, item.evidenceOriginalPath]), incident.resolutionDecisions.map((item) => item.photoPath), appeals.map((item) => item.photo_path));
  // Files first. When that fails nothing is marked, and the next run tries again.
  if (files.length) { const { error } = await supabase.storage.from(BUCKET).remove(files); if (error) throw new Error(`Storage: ${error.message}`); }
  const now = new Date(), reportIds = incident.reports.map((report) => report.id), rough = (value: number) => Number(value.toFixed(2));
  await prisma.$transaction(async (tx) => {
    // Someone may have answered since the list was made.
    const { count } = await tx.incident.updateMany({ where: { AND: [{ id }, due(incident.cityId!, before)] }, data: { erasedAt: now, latitude: rough(incident.latitude), longitude: rough(incident.longitude), beforePhotoUrls: [], afterPhotoUrls: [], resolvedNotes: null } });
    if (!count) throw Object.assign(new Error('Changed in the meantime'), { code: 'CHANGED' });
    await tx.mediaAsset.deleteMany({ where: { reportId: { in: reportIds } } });
    for (const report of incident.reports) await tx.report.update({ where: { id: report.id }, data: { erasedAt: now, photoUrl: '', title: 'Erased', description: null, voiceTranscript: null, citizenName: null, citizenPhone: null, landmark: null, followUpAnswers: Prisma.DbNull, imageHash: null, latitude: rough(report.latitude), longitude: rough(report.longitude), submitterRef: null, anonymousToken: null } });
    await tx.$executeRaw`UPDATE report_access SET contact_email=NULL,code_hash=NULL WHERE report_id=ANY(${reportIds}::uuid[])`;
    await tx.aiAnalysis.updateMany({ where: { reportId: { in: reportIds } }, data: { result: {} } });
    await tx.resolutionSubmission.updateMany({ where: { incidentId: id }, data: { evidencePath: '', evidenceOriginalPath: null } });
    await tx.resolutionDecision.updateMany({ where: { incidentId: id }, data: { photoPath: null, notes: null, citizenId: null } });
    await tx.$executeRaw`UPDATE resolution_appeals SET photo_path=NULL,reason='',citizen_id=NULL WHERE incident_id=${id}::uuid`;
    await tx.$executeRaw`UPDATE socio_comments SET body='',status='DELETED' WHERE post_id IN (SELECT id FROM socio_posts WHERE incident_id=${id}::uuid)`;
    await tx.$executeRaw`UPDATE socio_moderation_cases SET before=before-'text' WHERE before ? 'text' AND (post_id IN (SELECT id FROM socio_posts WHERE incident_id=${id}::uuid) OR comment_id IN (SELECT m.id FROM socio_comments m JOIN socio_posts p ON p.id=m.post_id WHERE p.incident_id=${id}::uuid))`;
    await tx.$executeRaw`UPDATE socio_posts SET redacted_text='',visibility='WITHDRAWN',revoked_at=COALESCE(revoked_at,NOW()) WHERE incident_id=${id}::uuid`;
    await tx.notification.deleteMany({ where: { incidentId: id } });
    // Words of citizens in the progress of the problem. The sealed history cannot be changed, and says so on the privacy page.
    await tx.$executeRaw`UPDATE incident_timeline_events SET metadata=metadata-'notes'-'reason' WHERE incident_id=${id}::uuid AND actor_role IS NOT DISTINCT FROM 'CITIZEN'::"UserRole" AND metadata IS NOT NULL`;
  }, { maxWait: 15_000, timeout: 30_000 });
  return true;
}

/** Runs by the clock. A little at a time, so people never wait for it. */
export async function eraseOldData(now = new Date()): Promise<{ erased: number; failed: number }> {
  const result = { erased: 0, failed: 0 };
  for (const { cityId, keepMonths } of await prisma.citySettings.findMany({ where: { keepMonths: { not: null } }, select: { cityId: true, keepMonths: true } })) {
    const before = cutOff(keepMonths!, now);
    let erased = 0;
    for (const { id } of await prisma.incident.findMany({ where: due(cityId, before), orderBy: { createdAt: 'asc' }, take: BATCH, select: { id: true } })) {
      try { if (await eraseIncident(id, before)) erased += 1; } catch (error) { if ((error as { code?: string }).code !== 'CHANGED') { result.failed += 1; console.error('[Retention] Will be tried again:', (error as Error).message); } }
    }
    result.erased += erased;
    if (erased) await prisma.$transaction((tx) => recordAdminEvent(tx, { cityId, area: 'settings', action: 'OLD_DATA_ERASED', actorId: null, actorRole: null, details: { problems: erased } }));
    // Where someone signed in from is personal as well.
    await prisma.securityEvent.updateMany({ where: { createdAt: { lt: before }, user: { cityId }, OR: [{ ipAddress: { not: null } }, { userAgent: { not: null } }] }, data: { ipAddress: null, userAgent: null } });
  }
  return result;
}
