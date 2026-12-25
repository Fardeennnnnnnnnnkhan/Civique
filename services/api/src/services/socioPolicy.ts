/** What may stand in public. The writer is told what to change, instead of finding holes in the text later. */
export const CONSENT = 'civique-community-v1';
export const REASONS = ['PRIVATE', 'INSULT', 'SPAM', 'FALSE', 'OTHER'] as const;
export const ACTIONS = ['KEEP', 'WARN', 'REDACT', 'HIDE', 'LOCK', 'PAUSE'] as const;
export type Action = (typeof ACTIONS)[number];
export const PAUSE_DAYS = 30;
export const ALIAS = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _-]{1,28}[\p{L}\p{M}\p{N}]$/u;
/** Names that would look official, in either language. */
const OFFICIAL = /(civique|admin|official|officer|corporation|municipal|commissioner|police|moderator|\bimc\b|नगर ?निगम|अधिकारी|आयुक्त|पुलिस|एडमिन)/i;
export type Problem = 'CONTACT' | 'LINK' | 'SHORT' | 'LONG' | 'ALIAS' | 'ALIAS_OFFICIAL';

export function textProblem(value: string, least = 10, most = 600): Problem | null {
  const text = value.trim();
  if (text.length < least) return 'SHORT';
  if (text.length > most) return 'LONG';
  // Digits of other scripts count as well, and so do numbers with gaps between them.
  const plain = text.normalize('NFKC').replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966));
  if (/[^\s@]+@[^\s@]+\.[^\s@]{2,}/.test(plain) || /(?:\d[\s().+-]{0,3}){8,}/.test(plain)) return 'CONTACT';
  if (/(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|org|net|io|xyz|info|co\.in|gov\.in)\b/i.test(plain)) return 'LINK';
  return null;
}
export function aliasProblem(alias: string): Problem | null {
  if (!ALIAS.test(alias) || /\d{6,}/.test(alias)) return 'ALIAS';
  return OFFICIAL.test(alias) ? 'ALIAS_OFFICIAL' : null;
}
export const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
export function decodeCursor(cursor: string): { at: Date; id: string } | null {
  const [date, id] = Buffer.from(cursor, 'base64url').toString().split('|'), at = new Date(date);
  return id && /^[0-9a-f-]{36}$/.test(id) && !Number.isNaN(at.getTime()) ? { at, id } : null;
}
