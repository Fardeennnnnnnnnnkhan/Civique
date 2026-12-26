import type { ApiError } from './api/client';

export type Post = { id: string; incidentId: string; alias: string; text: string; locked: boolean; at: string; category: string; status: string; trackingId: string; ward: string | null; supports: number; affectedCount: number; comments: number; mine: boolean; supported: boolean; affected: boolean; saved: boolean };
export type Comment = { id: string; parentId: string | null; alias: string; body: string; at: string; edited: boolean; mine: boolean; byAuthor: boolean };
export type OnePost = { post: Post; comments: Comment[]; updates: Array<{ id: string; message: string; at: string; role: 'WARD_OFFICER' }> };
export type Action = 'KEEP' | 'WARN' | 'REDACT' | 'HIDE' | 'LOCK' | 'PAUSE';
export type MyPage = {
  alias: string | null; pausedUntil: string | null; verified: boolean; consent: string; hidden: string[]; follows: Array<{ type: 'WARD' | 'CATEGORY' | 'STATUS'; key: string; name: string | null }>; part: { confirmed: number; comments: number; helpful: number }; posts: Array<Post & { reportId: string; hidden: boolean }>;
  reports: Array<{ id: string; at: string; title: string; category: string; status: string; ward: string | null; trackingId: string }>;
  decisions: Array<{ id: string; decision: Action; at: string; reason: string; text: string; isComment: boolean; appeal: 'OPEN' | 'APPROVED' | 'REJECTED' | null; answer: string | null }>;
};
export const COMPLAINTS = ['PRIVATE', 'INSULT', 'SPAM', 'FALSE', 'OTHER'] as const;
export type Case = {
  id: string; status: string; reason: (typeof COMPLAINTS)[number]; at: string; decision: Action | null; decidedAt: string | null; postId: string; commentId: string | null; incidentId: string; alias: string; text: string; ward: string | null; category: string; earlier: number;
  reports: Array<{ reason: string; at: string }>; actions: Array<{ action: Action | 'RESTORE' | 'APPEAL_REJECTED'; reason: string; at: string; who: string; role: 'WARD_OFFICER' }>; appeal: { id: string; reason: string; status: string } | null;
};
/** The message files know these answers in both languages. Anything else keeps the words of the server. */
export const KNOWN = ['CONTACT', 'LINK', 'SHORT', 'LONG', 'ALIAS', 'ALIAS_OFFICIAL', 'ALIAS_TAKEN', 'PAUSED', 'EMAIL_NOT_VERIFIED', 'TOO_MANY', 'LOCKED', 'PUBLISHED', 'HIDDEN', 'NOT_FOUND', 'SAME_PERSON', 'INVALID_STATE'] as const;
export const problemOf = (error: unknown) => KNOWN.find((code) => code === (error as ApiError)?.code) ?? null;
export type Claim = { ref: string; postId: string; alias: string | null; text: string; at: string; ward: string | null };
