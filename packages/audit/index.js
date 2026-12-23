'use strict';
const crypto = require('crypto');

const GENESIS = '0'.repeat(64);
const AUDIT_HASH_VERSION = 'm17-v1';

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function canonicalAuditPayload({ incidentId, eventType, actor, metadata, previousHash, chainSequence }) {
  return stable({ actor, chainSequence: chainSequence.toString(), eventType, incidentId, metadata: metadata ?? {}, previousHash });
}

const auditHash = (entry) => crypto.createHash('sha256').update(canonicalAuditPayload(entry)).digest('hex');

/** Must run inside the transaction that makes the change. The lock keeps one incident's entries in order. */
async function appendAudit(query, { incidentId, eventType, actor, metadata }) {
  // Hash exactly what the database will hand back: JSON drops undefined values and turns dates into text.
  const stored = JSON.parse(JSON.stringify(metadata ?? {}));
  await query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))::text AS locked', [incidentId]);
  const [previous] = await query('SELECT current_hash AS hash FROM audit_logs WHERE incident_id=$1::text::uuid ORDER BY chain_sequence DESC LIMIT 1', [incidentId]);
  const [next] = await query("SELECT nextval('audit_logs_chain_sequence_seq')::text AS value", []);
  const previousHash = previous?.hash || GENESIS;
  const chainSequence = next.value;
  const currentHash = auditHash({ incidentId, eventType, actor, metadata: stored, previousHash, chainSequence });
  const [created] = await query(
    `INSERT INTO audit_logs (incident_id,event_type,actor,previous_hash,current_hash,metadata,chain_sequence,hash_version)
     VALUES ($1::text::uuid,$2::text,$3::text,$4::text,$5::text,$6::text::jsonb,$7::text::bigint,$8::text) RETURNING id::text AS id`,
    [incidentId, eventType, actor, previousHash, currentHash, JSON.stringify(stored), chainSequence, AUDIT_HASH_VERSION],
  );
  await query(
    `INSERT INTO audit_chain_heads (incident_id,head_hash,head_sequence,updated_at) VALUES ($1::text::uuid,$2::text,$3::text::bigint,NOW())
     ON CONFLICT (incident_id) DO UPDATE SET head_hash=EXCLUDED.head_hash,head_sequence=EXCLUDED.head_sequence,updated_at=NOW() RETURNING 1 AS saved`,
    [incidentId, currentHash, chainSequence],
  );
  return { id: created.id, currentHash, chainSequence };
}

module.exports = { AUDIT_HASH_VERSION, appendAudit, auditHash, canonicalAuditPayload };
