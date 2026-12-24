import type { LoadState } from '../incidents';

export type Stage = 'review' | 'accepted' | 'assigned' | 'repairing' | 'late' | 'lateEscalated' | 'escalated' | 'checking' | 'confirm' | 'fixed' | 'reopened' | 'rejected' | 'duplicate';
export type ReportSummary = { id: string; trackingId: string | null; title: string | null; category: string; ward: string | null; stage: Stage; sentAt: string; updatedAt: string; targetDate: string | null; /** The repair waits until this day. */ pausedUntil: string | null; answerBy: string | null };
/** One report as the person who sent it sees it. The server builds it the same way for guests and account holders. */
export type ReportProgress = Omit<ReportSummary, 'id'> & {
  description: string | null;
  landmark: string | null;
  joinedTrackingId: string | null;
  department: string | null;
  reportCount: number;
  steps: Array<{ key: 'received' | 'checked' | 'assigned' | 'repair' | 'confirm'; state: 'done' | 'current' | 'next'; at: string | null }>;
  updates: Array<{ type: string; at: string }>;
  closedReason: string | null;
  fixedBy: 'you' | 'reporter' | 'official' | null;
  photoUrl: string | null;
  repairPhotoUrl: string | null;
  /** What the field worker wrote about the repair, once an official or the AI passed it on. */
  repairNote: string | null;
  repairedAt: string | null;
  canAnswer: boolean;
  canAppeal: boolean;
  appealUntil: string | null;
  /** Only the person's own words, after they said it is not fixed. */
  yourAnswer: { category: string | null; words: string | null } | null;
  /** Account holders only. */
  id?: string;
  incidentId?: string | null;
  /** Guests only. */
  emailUpdates?: boolean;
};
export const isDone = (stage: Stage) => ['fixed', 'rejected', 'duplicate'].includes(stage);
export type PageState = LoadState | 'missing';

/** The number and code of a guest's report, kept for this tab only so that reloading works. */
export type TrackKeys = { trackingNumber: string; secretCode: string };
const KEY = 'civique_track';
export const saveTrackKeys = (keys: TrackKeys) => sessionStorage.setItem(KEY, JSON.stringify(keys));
export const clearTrackKeys = () => sessionStorage.removeItem(KEY);
export function readTrackKeys(): TrackKeys | null {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as TrackKeys | null; } catch { return null; }
}
