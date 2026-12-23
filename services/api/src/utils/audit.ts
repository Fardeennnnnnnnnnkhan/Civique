import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { AUDIT_HASH_VERSION, appendAudit, auditHash, canonicalAuditPayload } from '@civique/audit';

export { AUDIT_HASH_VERSION, auditHash, canonicalAuditPayload };

const GENESIS = '0'.repeat(64);
export function legacyAuditHash(input: { incidentId: string; eventType: string; actor: string; metadata: unknown; previousHash: string }): string {
  return crypto.createHash('sha256').update(`${input.previousHash}|${input.incidentId}|${input.eventType}|${input.actor}|${JSON.stringify(input.metadata ?? {})}`).digest('hex');
}
/** Call inside the transaction that makes the change. The worker writes through the same package. */
export function logIncidentChange(tx: Pick<Prisma.TransactionClient, '$queryRawUnsafe'>, incidentId: string, eventType: string, actor: string, metadata: unknown) {
  return appendAudit((sql, values) => tx.$queryRawUnsafe(sql, ...values), { incidentId, eventType, actor, metadata });
}
export type AuditIntegrityResult = { valid: boolean; checked: number; firstFailure?: { id: string; reason: string } };
export function verifyAuditChain(rows: Array<{ id: string; incidentId: string; eventType: string; actor: string; previousHash: string | null; currentHash: string; metadata: unknown; chainSequence: bigint; hashVersion: string }>, head?: { headHash: string; headSequence: bigint } | null): AuditIntegrityResult {
  let expectedPrevious = GENESIS;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.previousHash !== expectedPrevious) return { valid: false, checked: index, firstFailure: { id: row.id, reason: 'PREVIOUS_HASH_MISMATCH' } };
    const expectedHash = row.hashVersion === AUDIT_HASH_VERSION
      ? auditHash({ incidentId: row.incidentId, eventType: row.eventType, actor: row.actor, metadata: row.metadata ?? {}, previousHash: row.previousHash || GENESIS, chainSequence: row.chainSequence })
      : legacyAuditHash({ incidentId: row.incidentId, eventType: row.eventType, actor: row.actor, metadata: row.metadata ?? {}, previousHash: row.previousHash || GENESIS });
    if (expectedHash !== row.currentHash) return { valid: false, checked: index, firstFailure: { id: row.id, reason: 'CURRENT_HASH_MISMATCH' } };
    expectedPrevious = row.currentHash;
  }
  if (head && (rows.length === 0 || rows[rows.length - 1].currentHash !== head.headHash || rows[rows.length - 1].chainSequence !== head.headSequence)) return { valid: false, checked: rows.length, firstFailure: { id: rows[rows.length - 1]?.id || 'chain-head', reason: 'HEAD_ANCHOR_MISMATCH' } };
  return { valid: true, checked: rows.length };
}
