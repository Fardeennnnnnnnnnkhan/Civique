export declare const AUDIT_HASH_VERSION: string;
export type AuditEntry = { incidentId: string; eventType: string; actor: string; metadata?: unknown };
export type HashedAuditEntry = AuditEntry & { previousHash: string; chainSequence: bigint | number | string };
/** Runs one SQL statement with $1-style values inside the caller's transaction. */
export type AuditQuery = (sql: string, values: unknown[]) => Promise<Array<Record<string, unknown>>>;
export declare function canonicalAuditPayload(entry: HashedAuditEntry): string;
export declare function auditHash(entry: HashedAuditEntry): string;
export declare function appendAudit(query: AuditQuery, entry: AuditEntry): Promise<{ id: string; currentHash: string; chainSequence: string }>;
