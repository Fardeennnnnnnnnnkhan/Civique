import { Pool, PoolClient } from 'pg';
import { logEvent } from './log';
import { retryDelaySeconds } from './queue';

type Outbox = { id: string; topic: string; payload: Record<string, unknown>; attempts: number };

/**
 * An event that fails this often, over about 8 minutes, is set aside: it keeps `published_at` NULL and its `last_error`.
 * Set `attempts` back to 0 to try it again.
 */
export const MAX_OUTBOX_ATTEMPTS = 10;

/** When a failed event may be tried again. Kept in memory: a restart only shortens the wait, never the attempt limit. */
const retryAt = new Map<string, number>();

/** What people who reported a problem hear, by email and inside Civique, and when. Internal steps are left out. */
const REPORTER_NEWS: Record<string, string> = {
  REPORT_RECEIVED: 'We have your report. An official will check it.',
  INCIDENT_ACKNOWLEDGED: 'An official accepted the problem you reported. A field worker comes next.',
  WORKER_ASSIGNED: 'A field worker has been assigned to the problem you reported.',
  WORK_STARTED: 'A field worker is repairing the problem you reported.',
  AWAITING_CITIZEN_CONFIRMATION: 'The problem you reported has been repaired. You can now see the photo of the repair.',
  CITIZEN_CONFIRMED: 'The problem you reported is fixed and closed.',
  CITIZEN_DISPUTED: 'The repair was not good enough. The problem you reported is open again.',
  INCIDENT_REOPENED: 'The problem you reported is open again.',
  REPORT_JOINED: 'Someone reported the same problem before you. An official added your report to theirs, so both move together.',
  REPORT_SEPARATED: 'An official looked again. Your report is now followed on its own.',
  REPORT_CLOSED: 'An official closed your report without a repair. Open it to see why.',
};

/**
 * Publishes the oldest event that is due. Returns false when there is none.
 * A failing event is recorded and returns true, so it never holds up the events and jobs behind it.
 */
export async function processOneOutboxEvent(pool: Pool): Promise<boolean> {
  for (const [id, at] of retryAt) if (at <= Date.now()) retryAt.delete(id);
  const client = await pool.connect();
  let event: Outbox | undefined;
  try {
    await client.query('BEGIN');
    const selected = await client.query<Outbox>(`SELECT id, topic, payload, attempts FROM outbox_events WHERE published_at IS NULL AND topic='lifecycle.notification' AND attempts < $1 AND id <> ALL($2::uuid[]) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`, [MAX_OUTBOX_ATTEMPTS, [...retryAt.keys()]]);
    event = selected.rows[0];
    if (!event) { await client.query('COMMIT'); return false; }
    // On failure only the work below is undone. The row stays locked until its attempt is recorded.
    await client.query('SAVEPOINT publish');
    const incidentId = String(event.payload.incidentId || '');
    const eventType = String(event.payload.eventType || '');
    const incidentResult = await client.query<{ public_tracking_id: string; category: string; triage_owner_id: string | null; department_id: string | null; city_id: string | null }>(`SELECT public_tracking_id,category,triage_owner_id,department_id,city_id FROM incidents WHERE id=$1::uuid`, [incidentId]);
    if (!incidentResult.rowCount) throw new Error('OUTBOX_INCIDENT_NOT_FOUND');
    const incident = incidentResult.rows[0];
    // Only the reporter hears that a report arrived. Later steps concern everyone who reported this problem.
    const onlyReport = ['REPORT_RECEIVED', 'REPORT_JOINED', 'REPORT_SEPARATED'].includes(eventType) ? String(event.payload.reportId || '') || null : null;
    const citizens = await client.query<{ id: string; number: string }>(`SELECT DISTINCT ON (r.submitter_ref) r.submitter_ref id,COALESCE(a.tracking_number,$2::text) number FROM reports r LEFT JOIN report_access a ON a.report_id=r.id
      WHERE r.incident_id=$1::uuid AND r.submitter_ref IS NOT NULL AND ($3::uuid IS NULL OR r.id=$3::uuid) ORDER BY r.submitter_ref,r.created_at`, [incidentId, incident.public_tracking_id, onlyReport]);
    const heads = incident.department_id ? await client.query<{ id: string }>(`SELECT id FROM users WHERE role='DEPARTMENT_HEAD' AND active=true AND department_id=$1::uuid`, [incident.department_id]) : { rows: [] as { id: string }[] };
    const workers = await client.query<{ id: string }>(`SELECT assigned_to AS id FROM incidents WHERE id=$1::uuid AND assigned_to IS NOT NULL`, [incidentId]);
    const oversight = await client.query<{ id: string }>(`SELECT id FROM users WHERE role='SUPER_ADMIN' AND active=true AND oversight_notifications=true`);
    const recipientIds = new Set<string>();
    const add = (rows: Array<{ id: string }>) => rows.forEach((row) => recipientIds.add(row.id));
    // The triage owner must see every newly received report, including reports
    // linked to an existing Incident. Previously only WARD_OWNER_ASSIGNED was
    // routed to the owner, so duplicate/corroborating reports notified the
    // citizen but silently skipped the responsible Ward Officer.
    const ownerEvents = new Set(['REPORT_RECEIVED','WARD_OWNER_ASSIGNED','AI_REVIEW_REQUIRED','CLASSIFICATION_ACCEPTED','DEPARTMENT_ROUTED','WORKER_ASSIGNED','WORK_STARTED','WORK_ON_HOLD','WORK_RESUMED','RESOLUTION_SUBMITTED','VERIFICATION_REVIEW_REQUIRED','CITIZEN_CONFIRMED','CITIZEN_DISPUTED','INCIDENT_REOPENED','SLA_WARNING','SLA_ESCALATED']);
    const headEvents = new Set(['DEPARTMENT_ROUTED','WORKER_ASSIGNED','RESOLUTION_SUBMITTED','CITIZEN_CONFIRMED','CITIZEN_DISPUTED','INCIDENT_REOPENED']);
    const workerEvents = new Set(['WORKER_ASSIGNED','WORK_PLAN_CHANGED','WORK_ON_HOLD','WORK_RESUMED','CITIZEN_CONFIRMED','CITIZEN_DISPUTED','INCIDENT_REOPENED']);
    const news = REPORTER_NEWS[eventType];
    if (news) add(citizens.rows);
    const reporters = new Map(citizens.rows.map((row) => [row.id, row.number]));
    if (ownerEvents.has(eventType) && incident.triage_owner_id) recipientIds.add(incident.triage_owner_id);
    if (headEvents.has(eventType)) add(heads.rows);
    if (workerEvents.has(eventType)) add(workers.rows);
    if (['WARD_OWNER_ASSIGNED','CITIZEN_DISPUTED','INCIDENT_REOPENED'].includes(eventType)) add(oversight.rows);
    if (eventType === 'WARD_OWNER_UNASSIGNED') {
      const admins = incident.city_id ? await client.query<{ id: string }>(`SELECT id FROM users WHERE active=true AND role='CITY_ADMIN' AND city_id=$1::uuid`, [incident.city_id]) : { rows: [] as { id: string }[] };
      add(admins.rows); add(oversight.rows);
    }
    for (const userId of recipientIds) {
      const plain = news && reporters.has(userId);
      const title = plain ? `Your report ${reporters.get(userId)}` : titleFor(eventType, incident.public_tracking_id);
      const message = plain ? news : messageFor(eventType, incident.public_tracking_id, incident.category);
      const key = `lifecycle:${event.id}:${userId}`;
      const inserted = await client.query<{ id: string }>(`INSERT INTO notifications (user_id,title,message,type,incident_id,idempotency_key) VALUES ($1::uuid,$2,$3,$4,$5::uuid,$6) ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id`, [userId, title, message, eventType, incidentId, key]);
      const notificationId = inserted.rows[0].id;
      await client.query(`INSERT INTO delivery_attempts (notification_id,channel,status,attempt_count,sent_at) VALUES ($1::uuid,'IN_APP','SENT',1,NOW()) ON CONFLICT (notification_id,channel) DO NOTHING`, [notificationId]);
      await client.query(`INSERT INTO realtime_events (event_type,entity_id,payload,audience_user_id,is_public) VALUES ('notification:received',$1::uuid,$2::jsonb,$3::uuid,false)`, [incidentId, JSON.stringify({ notificationId, title, message, type: eventType, incidentId }), userId]);
      await client.query(`SELECT pg_notify('civique_realtime',$1)`, [JSON.stringify({ room: `user:${userId}`, event: 'notification:received', payload: { notificationId, title, message, type: eventType, incidentId } })]);
    }
    const line = REPORTER_NEWS[eventType];
    if (line) {
      await client.query(`INSERT INTO jobs (type,payload,idempotency_key,max_attempts,updated_at)
        SELECT 'ACCOUNT_EMAIL',jsonb_build_object('template','REPORT_UPDATE','to',a.contact_email,'trackingNumber',a.tracking_number,'line',$2::text),'report-email:'||$3::text||':'||a.report_id,10,NOW()
        FROM report_access a JOIN reports r ON r.id=a.report_id WHERE r.incident_id=$1::uuid AND a.contact_email IS NOT NULL AND ($4::uuid IS NULL OR r.id=$4::uuid)
        ON CONFLICT (idempotency_key) DO NOTHING`, [incidentId, line, event.id, onlyReport]);
      // Account holders choose which of these they want. One email each, even with several reports of the same problem.
      const wanted = eventType === 'AWAITING_CITIZEN_CONFIRMATION' ? 'email_action' : 'email_progress';
      await client.query(`INSERT INTO jobs (type,payload,idempotency_key,max_attempts,updated_at)
        SELECT DISTINCT ON (u.id) 'ACCOUNT_EMAIL',jsonb_build_object('template','REPORT_UPDATE','to',u.email,'trackingNumber',COALESCE(a.tracking_number,i.public_tracking_id),'reportId',r.id,'line',$2::text),'account-report-email:'||$3::text||':'||u.id,10,NOW()
        FROM reports r JOIN incidents i ON i.id=r.incident_id JOIN users u ON u.id=r.submitter_ref LEFT JOIN report_access a ON a.report_id=r.id LEFT JOIN notification_preferences p ON p.user_id=u.id
        WHERE r.incident_id=$1::uuid AND u.active AND u.email IS NOT NULL AND u.email_verified_at IS NOT NULL AND COALESCE(p.${wanted},true) AND ($4::uuid IS NULL OR r.id=$4::uuid)
        ORDER BY u.id,r.created_at ON CONFLICT (idempotency_key) DO NOTHING`, [incidentId, eventType === 'AWAITING_CITIZEN_CONFIRMATION' ? 'The problem you reported has been repaired. Please check it and tell us if it is really fixed.' : line, event.id, onlyReport]);
    }
    await client.query(`UPDATE outbox_events SET published_at=NOW(), attempts=attempts+1, last_error=NULL WHERE id=$1::uuid`, [event.id]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    try {
      if (event) { await recordFailure(client, event, error); return true; }
    } catch { /* The database itself is failing, so the attempt does not count. Report the first error. */ }
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

async function recordFailure(client: PoolClient, event: Outbox, error: unknown): Promise<void> {
  const failure = error instanceof Error ? error : new Error(String(error));
  const attempt = event.attempts + 1;
  const setAside = attempt >= MAX_OUTBOX_ATTEMPTS;
  await client.query('ROLLBACK TO SAVEPOINT publish');
  await client.query(`UPDATE outbox_events SET attempts=$2, last_error=$3 WHERE id=$1::uuid`, [event.id, attempt, `${failure.name}: ${failure.message}`.replace(/[\r\n\t]+/g, ' ').slice(0, 1000)]);
  await client.query('COMMIT');
  if (!setAside) retryAt.set(event.id, Date.now() + retryDelaySeconds(attempt) * 1000);
  logEvent({ module: 'outbox', operation: 'publish', eventId: event.id, attempt, status: setAside ? 'DEAD_LETTER' : 'RETRY_WAIT', errorType: failure.name });
}

function titleFor(type: string, trackingId: string) {
  const names: Record<string, string> = { REPORT_RECEIVED: 'Report received', WARD_OWNER_ASSIGNED: 'Ward owner assigned', AI_REVIEW_REQUIRED: 'AI review required', CLASSIFICATION_ACCEPTED: 'Classification accepted', DEPARTMENT_ROUTED: 'Department routed', WORKER_ASSIGNED: 'Worker assigned', WORK_STARTED: 'Work started', WORK_ON_HOLD: 'Job on hold', WORK_RESUMED: 'Job goes on', WORK_PLAN_CHANGED: 'New plan for your job', RESOLUTION_SUBMITTED: 'Resolution submitted', VERIFICATION_REVIEW_REQUIRED: 'Verification review required', AWAITING_CITIZEN_CONFIRMATION: 'Please review the resolution', CITIZEN_CONFIRMED: 'Resolution confirmed', CITIZEN_DISPUTED: 'Resolution disputed', INCIDENT_REOPENED: 'Incident reopened', REPORT_CLOSED: 'Report closed' };
  return `${names[type] || 'Incident updated'} · ${trackingId}`;
}
function messageFor(type: string, trackingId: string, category: string) { return `${trackingId} (${category}) has a new lifecycle event: ${type.replaceAll('_', ' ').toLowerCase()}.`; }
