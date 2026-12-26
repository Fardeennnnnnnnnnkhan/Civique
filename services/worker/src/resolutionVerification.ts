import { mlHeaders } from './ml';
import { appendAudit } from '@civique/audit';
import { Pool } from 'pg';
import { Job } from './queue';

export const SURE = 0.8;
type Opinion = { outcome?: unknown; confidence?: unknown; same_place?: unknown; after_issue_visible?: unknown; authenticity?: { verdict?: unknown } };
/** One doubt in its own answer is enough for a person to look. */
export const isSure = (ai: Opinion) => ai.outcome === 'VERIFIED' && Number(ai.confidence) >= SURE && ai.same_place !== 'NO' && ai.same_place !== 'UNSURE' && ai.after_issue_visible !== true && ai.authenticity?.verdict !== 'SUSPICIOUS';

function objectUrl(path: string) { const base = process.env.SUPABASE_URL?.replace(/\/$/, ''); if (!base) throw new Error('SUPABASE_URL_NOT_CONFIGURED'); return `${base}/storage/v1/object/authenticated/report-images/${path.split('/').map(encodeURIComponent).join('/')}`; }
async function download(path: string): Promise<Buffer> { const key = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY_NOT_CONFIGURED'); const response = await fetch(objectUrl(path), { headers: { apikey: key, Authorization: `Bearer ${key}` } }); if (!response.ok) throw new Error(`STORAGE_DOWNLOAD_${response.status}`); return Buffer.from(await response.arrayBuffer()); }

export async function processResolutionVerification(pool: Pool, job: Job): Promise<void> {
  const payload = job.payload as { submissionId?: string };
  if (!payload?.submissionId) throw new Error('INVALID_RESOLUTION_VERIFICATION_PAYLOAD');
  const rowResult = await pool.query<{ id: string; incident_id: string; category: string; before_path: string; after_path: string; notes: string; place_check: string | null; distance_meters: number | null; capture_at: Date; assigned_to: string; worker_id: string }>(`
    SELECT rs.id,rs.incident_id,i.category,r.photo_url before_path,rs.evidence_path after_path,rs.notes,rs.place_check,rs.distance_meters,rs.capture_at,i.assigned_to,rs.worker_id
    FROM resolution_submissions rs JOIN incidents i ON i.id=rs.incident_id JOIN reports r ON r.incident_id=i.id
    WHERE rs.id=$1::uuid AND rs.verification_status='PENDING' ORDER BY r.created_at LIMIT 1`, [payload.submissionId]);
  const row = rowResult.rows[0]; if (!row) return;
  const [before, after] = await Promise.all([download(row.before_path), download(row.after_path)]);
  const url = `${process.env.ML_SERVICE_URL?.replace(/\/$/, '')}/api/v1/verify/resolution`; if (!process.env.ML_SERVICE_URL) throw new Error('ML_SERVICE_URL_NOT_CONFIGURED');
  const form = new FormData(); form.append('before', new Blob([before]), 'before.webp'); form.append('after', new Blob([after]), 'after.webp'); form.append('category', row.category); form.append('notes', row.notes);
  const response = await fetch(url, { method: 'POST', body: form, headers: mlHeaders(), signal: AbortSignal.timeout(Number(process.env.ML_TIMEOUT_MS || 60_000)) });
  const ai = await response.json() as any; if (!response.ok || ai.success !== true) throw new Error(`ML_VERIFICATION_${ai.error || response.status}`);
  const gpsOk = row.place_check === 'NEAR';
  const provenanceOk = row.assigned_to === row.worker_id;
  // The AI may only pass on a repair it is sure of. A person decides about everything else, also when the AI would refuse it.
  const passed = isSure(ai) && gpsOk && provenanceOk;
  const outcome = passed ? 'VERIFIED' : 'REVIEW_REQUIRED';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // An official may have decided while the AI was looking. That decision stays.
    await client.query('SELECT id FROM incidents WHERE id=$1::uuid FOR UPDATE', [row.incident_id]);
    const saved = await client.query(`UPDATE resolution_submissions SET verification_status=$2,verification_result=$3::jsonb,verified_at=NOW() WHERE id=$1::uuid AND verification_status='PENDING'`, [row.id, outcome, JSON.stringify({ ai, rules: { gpsOk, provenanceOk, placeCheck: row.place_check, distanceMeters: row.distance_meters } })]);
    if (!saved.rowCount) { await client.query('ROLLBACK'); return; }
    const status = passed ? 'CITIZEN_CONFIRMATION' : 'AI_VERIFICATION';
    await client.query(`UPDATE incidents SET status=$2::"IncidentStatus",citizen_confirmation_deadline=CASE WHEN $2='CITIZEN_CONFIRMATION' THEN NOW()+INTERVAL '48 hours' ELSE NULL END WHERE id=$1::uuid AND status='AI_VERIFICATION'`, [row.incident_id, status]);
    const eventType = passed ? 'AWAITING_CITIZEN_CONFIRMATION' : 'VERIFICATION_REVIEW_REQUIRED';
    await appendAudit((sql, values) => client.query(sql, values).then((result) => result.rows), { incidentId: row.incident_id, eventType: passed ? 'RESOLUTION_AI_VERIFIED' : 'RESOLUTION_AI_UNSURE', actor: 'M16_VERIFICATION_WORKER', metadata: { submissionId: row.id, advice: String(ai.outcome), confidence: ai.confidence ?? null, modelVersion: ai.model_version ?? null, placeCheck: row.place_check, newStatus: status } });
    const correlation = `resolution-verification:${row.id}:${outcome}`;
    await client.query(`INSERT INTO incident_timeline_events (incident_id,event_type,lifecycle_state,actor_label,metadata,correlation_id) VALUES ($1::uuid,$2,$3::"IncidentStatus",'Civique verification',$4::jsonb,$5) ON CONFLICT (correlation_id) DO NOTHING`, [row.incident_id,eventType,status,JSON.stringify({ outcome, confidence: ai.confidence, rationale: ai.rationale }),correlation]);
    await client.query(`INSERT INTO outbox_events (topic,payload,idempotency_key) VALUES ('lifecycle.notification',$1::jsonb,$2) ON CONFLICT (idempotency_key) DO NOTHING`, [JSON.stringify({ incidentId: row.incident_id,eventType,state:status,correlationId:correlation }),`notify:${correlation}`]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
