import { STAFF_EVENTS, choicesOf, cityAlertsOf, citySends, reporterLine, staffTitle } from '@civique/notices';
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
    // What was written with the step: a reason, a citizen's words, or a new date. Only staff get it.
    const written = await client.query<{ metadata: { reason?: unknown; notes?: unknown; dueAt?: unknown } | null }>(`SELECT metadata FROM incident_timeline_events WHERE correlation_id=$1`, [String(event.payload.correlationId || '')]);
    const metadata = written.rows[0]?.metadata ?? {};
    const words = [metadata.notes, metadata.reason].find((text): text is string => typeof text === 'string' && text.trim() !== '' && !/^([A-Z0-9_]+(:|$)|Matched |No active routing)/.test(text)) ?? null;
    const dueAt = typeof metadata.dueAt === 'string' ? metadata.dueAt : null;

    const rule = STAFF_EVENTS[eventType];
    const named = Array.isArray(event.payload.recipients) ? event.payload.recipients.filter((id): id is string => typeof id === 'string') : null;
    const to = (audience: 'owner' | 'heads' | 'worker' | 'admins' | 'oversight') => Boolean(rule && !named && rule.to.includes(audience));
    const staff = rule ? await client.query<{ id: string; role: string; email: string | null; locale: string; choices: unknown }>(`
      SELECT DISTINCT u.id,u.role::text,CASE WHEN u.email_verified_at IS NULL THEN NULL ELSE u.email END email,u.locale,p.choices
      FROM users u JOIN incidents i ON i.id=$1::uuid LEFT JOIN notification_preferences p ON p.user_id=u.id
      WHERE u.active AND u.role<>'CITIZEN' AND u.id IS DISTINCT FROM $2::uuid AND (u.id=ANY($3::uuid[]) OR ($4 AND u.id=i.triage_owner_id) OR ($5 AND u.id=i.assigned_to AND u.role='FIELD_WORKER')
        OR ($6 AND u.role='DEPARTMENT_HEAD' AND u.department_id=i.department_id) OR ($7 AND u.role='CITY_ADMIN' AND u.city_id=i.city_id) OR ($8 AND u.role='SUPER_ADMIN' AND u.oversight_notifications))`,
      [incidentId, typeof event.payload.actorId === 'string' ? event.payload.actorId : null, named ?? [], to('owner'), to('worker'), to('heads'), to('admins'), to('oversight')]) : { rows: [] };

    /** One notice in the app, and the live message that announces it. Sending the event twice does not tell anyone twice. */
    const tell = async (userId: string, title: string, message: string, data: Record<string, unknown>) => {
      const inserted = await client.query<{ id: string }>(`INSERT INTO notifications (user_id,title,message,type,incident_id,idempotency_key,data) VALUES ($1::uuid,$2,$3,$4,$5::uuid,$6,$7::jsonb) ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id`, [userId, title, message, eventType, incidentId, `lifecycle:${event!.id}:${userId}`, JSON.stringify(data)]);
      const notificationId = inserted.rows[0].id;
      const live = { notificationId, title, message, type: eventType, incidentId, category: incident.category, trackingId: incident.public_tracking_id, data };
      await client.query(`INSERT INTO delivery_attempts (notification_id,channel,status,attempt_count,sent_at) VALUES ($1::uuid,'IN_APP','SENT',1,NOW()) ON CONFLICT (notification_id,channel) DO NOTHING`, [notificationId]);
      await client.query(`INSERT INTO realtime_events (event_type,entity_id,payload,audience_user_id,is_public) VALUES ('notification:received',$1::uuid,$2::jsonb,$3::uuid,false)`, [incidentId, JSON.stringify(live), userId]);
      await client.query(`SELECT pg_notify('civique_realtime',$1)`, [JSON.stringify({ room: `user:${userId}`, event: 'notification:received', payload: { ...live, data: { ...data, words: typeof data.words === 'string' ? data.words.slice(0, 500) : null } } })]);
    };
    const mail = (key: string, payload: Record<string, unknown>) => client.query(`INSERT INTO jobs (type,payload,idempotency_key,max_attempts,updated_at) VALUES ('ACCOUNT_EMAIL',$1::jsonb,$2,10,NOW()) ON CONFLICT (idempotency_key) DO NOTHING`, [JSON.stringify(payload), key]);

    const city = cityAlertsOf((await client.query<{ alerts: unknown }>(`SELECT alerts FROM city_settings WHERE city_id=$1::uuid`, [incident.city_id])).rows[0]?.alerts);
    const cityStaff = citySends(city, 'staff', eventType), cityCitizens = citySends(city, 'citizens', eventType);
    for (const person of staff.rows) {
      const own = choicesOf(person.choices)[rule.topic];
      const choice = { app: own.app && cityStaff.app, email: own.email && cityStaff.email };
      const title = staffTitle(eventType, person.locale) ?? incident.public_tracking_id;
      if (choice.app) await tell(person.id, title, [incident.public_tracking_id, words && `“${words}”`].filter(Boolean).join(': '), { ...(words ? { words } : {}), ...(dueAt ? { dueAt } : {}) });
      if (choice.email && person.email) await mail(`staff-email:${event.id}:${person.id}`, { template: 'STAFF_NOTICE', to: person.email, locale: person.locale, role: person.role, trackingNumber: incident.public_tracking_id, incidentId, title, ...(words ? { line: words } : {}) });
    }

    if (reporterLine(eventType)) {
      const accounts = citizens.rows.length ? await client.query<{ id: string; locale: string }>(`SELECT id,locale FROM users WHERE id=ANY($1::uuid[])`, [citizens.rows.map((row) => row.id)]) : { rows: [] };
      const locales = new Map(accounts.rows.map((row) => [row.id, row.locale]));
      if (cityCitizens.app) for (const { id, number } of citizens.rows) await tell(id, `${locales.get(id) === 'hi' ? 'आपकी शिकायत' : 'Your report'} ${number}`, reporterLine(eventType, locales.get(id))!, { number });
      const guests = !cityCitizens.email ? { rows: [] } : await client.query<{ report_id: string; contact_email: string; tracking_number: string; locale: string }>(`SELECT a.report_id,a.contact_email,a.tracking_number,a.locale FROM report_access a JOIN reports r ON r.id=a.report_id WHERE r.incident_id=$1::uuid AND a.contact_email IS NOT NULL AND ($2::uuid IS NULL OR r.id=$2::uuid)`, [incidentId, onlyReport]);
      for (const guest of guests.rows) await mail(`report-email:${event.id}:${guest.report_id}`, { template: 'REPORT_UPDATE', to: guest.contact_email, trackingNumber: guest.tracking_number, locale: guest.locale, line: reporterLine(eventType, guest.locale) });
      // Account holders choose which of these they want. One email each, even with several reports of the same problem.
      const wanted = eventType === 'AWAITING_CITIZEN_CONFIRMATION' ? 'email_action' : 'email_progress';
      const holders = !cityCitizens.email ? { rows: [] } : await client.query<{ id: string; email: string; locale: string; number: string; report_id: string }>(`
        SELECT DISTINCT ON (u.id) u.id,u.email,u.locale,COALESCE(a.tracking_number,i.public_tracking_id) number,r.id report_id
        FROM reports r JOIN incidents i ON i.id=r.incident_id JOIN users u ON u.id=r.submitter_ref LEFT JOIN report_access a ON a.report_id=r.id LEFT JOIN notification_preferences p ON p.user_id=u.id
        WHERE r.incident_id=$1::uuid AND u.active AND u.email IS NOT NULL AND u.email_verified_at IS NOT NULL AND COALESCE(p.${wanted},true) AND ($2::uuid IS NULL OR r.id=$2::uuid) ORDER BY u.id,r.created_at`, [incidentId, onlyReport]);
      for (const holder of holders.rows) await mail(`account-report-email:${event.id}:${holder.id}`, { template: 'REPORT_UPDATE', to: holder.email, trackingNumber: holder.number, reportId: holder.report_id, locale: holder.locale, line: reporterLine(eventType, holder.locale) });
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
