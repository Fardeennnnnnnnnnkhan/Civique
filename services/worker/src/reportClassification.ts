import { mlHeaders } from './ml';
import crypto from 'crypto';
import { Pool, PoolClient } from 'pg';
import { appendAudit } from '@civique/audit';
import { Job } from './queue';

type ReportClassificationPayload = { reportId: string };
type PendingReport = {
  id: string;
  incident_id: string | null;
  description: string | null;
  citizen_category: string | null;
  storage_path: string;
  mime_type: string;
  follow_up_answers?: Array<{ question: string; answer: string }> | null;
};
type Classification = {
  category: string;
  confidence: number;
  engine: string;
  modelVersion: string;
  raw: Record<string, unknown>;
  summary?: string;
  issue?: Record<string, unknown>;
  authenticity?: { verdict?: string; confidence?: number; signals?: string[]; limitations?: string[] };
  review?: string;
  decision?: 'ACCEPT' | 'REJECT' | 'REVIEW_REQUIRED';
  civicRelevance?: Record<string, unknown>;
  followUpQuestions?: unknown[];
};

const reportIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseReportClassificationPayload(payload: unknown): ReportClassificationPayload {
  if (!payload || typeof payload !== 'object' || !('reportId' in payload) || typeof payload.reportId !== 'string' || !reportIdPattern.test(payload.reportId)) {
    throw new Error('INVALID_REPORT_CLASSIFICATION_PAYLOAD');
  }
  return { reportId: payload.reportId };
}

function storageObjectUrl(path: string) {
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  if (!base) throw new Error('SUPABASE_URL_NOT_CONFIGURED');
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `${base}/storage/v1/object/authenticated/report-images/${encodedPath}`;
}

async function downloadPrivateEvidence(report: PendingReport): Promise<Buffer> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY_NOT_CONFIGURED');
  const response = await fetch(storageObjectUrl(report.storage_path), { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } });
  if (!response.ok) throw new Error(`STORAGE_DOWNLOAD_${response.status}`);
  const contentType = response.headers.get('content-type')?.split(';', 1)[0];
  if (contentType && contentType !== report.mime_type) throw new Error('STORAGE_MIME_MISMATCH');
  return Buffer.from(await response.arrayBuffer());
}

/** The citizen's own words for each question, so the model reads the question together with its answer. */
export const answersForModel = (report: Pick<PendingReport, 'follow_up_answers'>) => Object.fromEntries((report.follow_up_answers ?? []).map((item) => [item.question, item.answer]));

async function classify(report: PendingReport, image: Buffer): Promise<Classification> {
  const serviceUrl = process.env.ML_SERVICE_URL?.replace(/\/$/, '');
  if (!serviceUrl) throw new Error('ML_SERVICE_URL_NOT_CONFIGURED');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(30_000, Number(process.env.ML_TIMEOUT_MS || 60_000)));
  try {
    const form = new FormData();
    form.append('image', new Blob([image], { type: report.mime_type }), `report-${report.id}`);
    form.append('description', report.description || '');
    form.append('citizen_answers', JSON.stringify(answersForModel(report)));
    const response = await fetch(`${serviceUrl}/api/v1/classify/category`, { method: 'POST', body: form, headers: mlHeaders(), signal: controller.signal });
    if (!response.ok) throw new Error(`ML_SERVICE_${response.status}`);
    const raw = await response.json() as Record<string, unknown>;
    if (raw.success !== true || typeof raw.category !== 'string' || typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence)) throw new Error('ML_RESPONSE_INVALID');
    return {
      category: raw.category.toUpperCase(),
      confidence: Math.min(1, Math.max(0, raw.confidence)),
      engine: typeof raw.engine === 'string' ? raw.engine : 'unknown',
      modelVersion: typeof raw.model_version === 'string' ? raw.model_version : process.env.GROQ_MODEL || 'unknown',
      raw,
      summary: typeof raw.summary === 'string' ? raw.summary : undefined,
      issue: raw.issue && typeof raw.issue === 'object' ? raw.issue as Record<string, unknown> : undefined,
      authenticity: raw.authenticity && typeof raw.authenticity === 'object' ? raw.authenticity as Classification['authenticity'] : undefined,
      review: typeof raw.review === 'string' ? raw.review : undefined,
      decision: raw.decision === 'ACCEPT' || raw.decision === 'REJECT' || raw.decision === 'REVIEW_REQUIRED' ? raw.decision : undefined,
      civicRelevance: raw.civic_relevance && typeof raw.civic_relevance === 'object' ? raw.civic_relevance as Record<string, unknown> : undefined,
      followUpQuestions: Array.isArray(raw.follow_up_questions) ? raw.follow_up_questions : [],
    };
  } finally {
    clearTimeout(timeout);
  }
}

function auditClassification(client: PoolClient, incidentId: string, reportId: string, classification: Classification, category: string, newStatus: 'OPEN' | 'AI_REVIEW') {
  return appendAudit((sql, values) => client.query(sql, values).then((result) => result.rows), {
    incidentId,
    eventType: newStatus === 'OPEN' ? 'INCIDENT_AI_CLASSIFIED' : 'AI_REVIEW_REQUIRED',
    actor: 'M13_CLASSIFICATION_WORKER',
    metadata: { reportId, suggestedCategory: classification.category, confirmedCategory: category, confidence: classification.confidence, advice: classification.decision, engine: classification.engine, modelVersion: classification.modelVersion, newStatus },
  });
}

export type ReportClassificationDependencies = {
  download: (report: PendingReport) => Promise<Buffer>;
  classify: (report: PendingReport, image: Buffer) => Promise<Classification>;
};

export async function processReportClassification(pool: Pool, job: Job, dependencies: ReportClassificationDependencies = { download: downloadPrivateEvidence, classify }): Promise<void> {
  const { reportId } = parseReportClassificationPayload(job.payload);
  const pending = await pool.query<PendingReport>(`
    SELECT r.id, r.incident_id, r.description, r.category_confirmed AS citizen_category, r.follow_up_answers, m.storage_path, m.mime_type
    FROM reports r JOIN media_assets m ON m.report_id = r.id
    WHERE r.id=$1 AND r.category_confidence IS NULL
    ORDER BY CASE m.kind WHEN 'NORMALIZED' THEN 0 ELSE 1 END, m.created_at ASC LIMIT 1
  `, [reportId]);
  const report = pending.rows[0];
  if (!report) return;

  const image = await dependencies.download(report);
  const requestHash = crypto.createHash('sha256').update(image).update(report.description || '').update(JSON.stringify(answersForModel(report))).digest('hex');
  const startedAt = Date.now();
  const classification = await dependencies.classify(report, image);
  const latencyMs = Date.now() - startedAt;
  const taxonomy = await pool.query<{ key: string; suggests: boolean }>('SELECT key,active AND ai_suggests suggests FROM categories');
  // The AI suggests only what the city allows. The citizen's own choice counts even if that type was turned off since.
  const known = new Set(taxonomy.rows.map((row) => row.key)), allowed = new Set(taxonomy.rows.filter((row) => row.suggests || row.key === 'OTHER').map((row) => row.key));
  // The model may advise that this is not a civic problem. Only an official can reject it.
  const advisesReject = classification.decision === 'REJECT' || classification.category === 'NOT_A_CIVIC_ISSUE';
  const normalizedAiCategory = advisesReject ? 'OTHER' : classification.category === 'OTHERS' && allowed.has('OTHER') ? 'OTHER' : classification.category;
  const suggestedCategory = allowed.has(normalizedAiCategory) ? normalizedAiCategory : (allowed.has('OTHER') ? 'OTHER' : 'OTHERS');
  // The citizen's selected category is the editable human decision and must not be silently overwritten by AI.
  const citizenCategory = report.citizen_category?.toUpperCase();
  const confirmedCategory = citizenCategory && known.has(citizenCategory) ? citizenCategory : (classification.confidence >= 0.4 && suggestedCategory !== 'OTHERS' ? suggestedCategory : 'OTHERS');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const authenticityVerdict = classification.authenticity?.verdict || 'UNAVAILABLE';
    const evidenceQuality = String(classification.issue?.evidence_quality || 'MEDIUM');
    const requiresHumanReview = advisesReject || (classification.decision === 'REVIEW_REQUIRED' || classification.review === 'HUMAN_REVIEW' || classification.confidence < 0.7 || suggestedCategory === 'OTHER' || evidenceQuality === 'LOW' || (Boolean(classification.authenticity) && ['SUSPICIOUS', 'LIKELY_SYNTHETIC', 'INCONCLUSIVE'].includes(authenticityVerdict)));
    const nextSubmissionStatus = requiresHumanReview ? 'REVIEW_REQUIRED' : 'ACCEPTED';
    const updated = await client.query('UPDATE reports SET category_suggested=$2, category_confirmed=$3, category_confidence=$4, submission_status=$5 WHERE id=$1 AND category_confidence IS NULL RETURNING id', [reportId, suggestedCategory, confirmedCategory, classification.confidence, nextSubmissionStatus]);
    if (!updated.rowCount) { await client.query('COMMIT'); return; }
    await client.query(`
      UPDATE ai_analyses SET provider=$2, model=$3, category=$4, confidence=$5, result=$6::jsonb, status=$7,request_hash=$8,latency_ms=$9,prompt_tokens=$10,completion_tokens=$11,completed_at=NOW(),failure_code=NULL
      WHERE id=(SELECT id FROM ai_analyses WHERE report_id=$1 AND status IN ('PENDING','RETRY_WAIT') ORDER BY created_at DESC LIMIT 1)
    `, [reportId, classification.engine.startsWith('groq') ? 'groq' : 'local', classification.modelVersion, suggestedCategory, classification.confidence, JSON.stringify({ ...classification.raw, summary: classification.summary || null, issue: classification.issue || null, civic_relevance: classification.civicRelevance || null, decision: classification.decision || null, follow_up_questions: classification.followUpQuestions || [], authenticity: classification.authenticity || { verdict: 'INCONCLUSIVE', confidence: 0, signals: [], limitations: ['No authenticity result was provided.'] }, review: requiresHumanReview ? 'HUMAN_REVIEW' : 'AUTO_ACCEPT' }), requiresHumanReview ? 'REVIEW_REQUIRED' : 'COMPLETED', requestHash, latencyMs, Number((classification.raw as any).usage?.prompt_tokens) || null, Number((classification.raw as any).usage?.completion_tokens) || null]);
    if (report.incident_id) {
      const incident = await client.query<{ status: string }>('SELECT status FROM incidents WHERE id=$1 FOR UPDATE', [report.incident_id]);
      const state = requiresHumanReview ? 'AI_REVIEW' : 'OPEN';
      await client.query(`INSERT INTO outbox_events (topic,payload,idempotency_key) VALUES ('incident.classified',$2::jsonb,$1) ON CONFLICT (idempotency_key) DO NOTHING`, [`report-classified:${reportId}`, JSON.stringify({ reportId, incidentId: report.incident_id, suggestedCategory, confirmedCategory, confidence: classification.confidence, authenticityVerdict, decision: classification.decision, civicRelevance: classification.civicRelevance, review: requiresHumanReview ? 'HUMAN_REVIEW' : 'AUTO_ACCEPT', summary: classification.summary || null })]);
      // A report that joined a problem already past review changes nothing about that problem.
      if (incident.rows[0]?.status === 'AI_REVIEW') {
        if (state === 'OPEN') await client.query(`UPDATE incidents SET category=$2, status='OPEN' WHERE id=$1`, [report.incident_id, confirmedCategory]);
        await auditClassification(client, report.incident_id, reportId, classification, confirmedCategory, state);
        const eventType = requiresHumanReview ? 'AI_REVIEW_REQUIRED' : 'CLASSIFICATION_ACCEPTED';
        const correlation = `classification:${reportId}:${eventType}`;
        await client.query(`INSERT INTO incident_timeline_events (incident_id,report_id,event_type,lifecycle_state,actor_label,metadata,correlation_id) VALUES ($1::uuid,$2::uuid,$3,$4::"IncidentStatus",'Civique AI',$5::jsonb,$6) ON CONFLICT (correlation_id) DO NOTHING`, [report.incident_id,reportId,eventType,state,JSON.stringify({ suggestedCategory,confirmedCategory,confidence:classification.confidence,decision:classification.decision,civicRelevance:classification.civicRelevance,review:requiresHumanReview?'HUMAN_REVIEW':'AUTO_ACCEPT' }),correlation]);
        await client.query(`INSERT INTO outbox_events (topic,payload,idempotency_key) VALUES ('lifecycle.notification',$1::jsonb,$2) ON CONFLICT (idempotency_key) DO NOTHING`, [JSON.stringify({ reportId,incidentId:report.incident_id,eventType,state,correlationId:correlation }),`notify:${correlation}`]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
