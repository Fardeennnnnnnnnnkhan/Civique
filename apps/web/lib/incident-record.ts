import type { PhotoCheck, QueueIncident } from './incidents';

export type Analysis = { category: string | null; confidence: number | null; status: string; photo: PhotoCheck; rationale: string | null; observations: string[] };
export type SentReport = {
  id: string; title: string | null; description: string | null; landmark: string | null; photoUrl: string | null; latitude: number; longitude: number; createdAt: string; analysis: Analysis | null;
  /** The person has an account and can answer after the repair. Who they are never reaches this page. */
  fromAccount: boolean; severity: string | null; followUpAnswers: Array<{ id: string; question: string; answer: string }> | null;
};
export type TimelineEvent = { sequence: string; eventType: string; actorRole: string | null; workerEmail: string | null; createdAt: string; metadata: { reason?: string; notes?: string; category?: string; departmentName?: string; level?: string; until?: string | null; dueAt?: string | null; toldRole?: string | null; administrative?: boolean } | null };
export type Job = { status: string; assignedAt: string; startedAt: string | null; completedAt: string | null; dueAt: string | null; heldAt: string | null; holdReason: string | null; heldByRole: string | null; heldSeconds: number; note: string | null };
/** What a person who reported it said about a repair. Never who said it. */
export type StaffAnswer = { kind: 'CONFIRM' | 'DISPUTE' | 'APPEAL'; category: 'NOTHING_DONE' | 'DONE_BADLY' | 'CAME_BACK' | 'WRONG_PLACE' | null; words: string | null; at: string; photoUrl: string | null };
type Place = { id: string; name: string };
export type IncidentRecord = Omit<QueueIncident, 'title' | 'assigneeEmail'> & {
  latitude: number; longitude: number; priorityScore: number; slaBreached: boolean; resolvedAt: string | null; appealUntil: string | null; citizenConfirmationDeadline: string | null;
  department: Place | null; usualDepartment: Place | null; triageOwner: { email: string | null } | null; assignee: { id: string; email: string; role: string } | null;
  /** Newest first. */
  reports: SentReport[]; afterPhotoUrls: string[]; resolutionSubmissions: Array<{ notes: string | null; verificationStatus: string; submittedAt: string; metersAway: number | null; placeCheck: 'NEAR' | 'FAR' | 'UNKNOWN' | null; siteSafe: boolean | null }>;
  answer: StaffAnswer | null; job: Job | null; mayPause: boolean; deadlinePause: { reason: string | null; until: string | null } | null; timeline: TimelineEvent[]; mayDecide: boolean;
};

export type RecordState = 'review' | 'open' | 'accepted' | 'assigned' | 'repairing' | 'hold' | 'late' | 'evidence' | 'citizen' | 'noAnswer' | 'disputed' | 'resolved' | 'rejected' | 'duplicate';
export type Decision = 'type' | 'accept' | 'route' | 'job' | 'repair' | 'close' | 'priority' | 'hold' | 'resume' | 'reject';

/** The one thing the page is about now. */
export function stateOf(row: Pick<IncidentRecord, 'status' | 'job' | 'citizenConfirmationDeadline'>, now: number): RecordState {
  switch (row.status) {
    case 'REPORTED': case 'AI_REVIEW': return 'review';
    case 'OPEN': return 'open';
    case 'ACKNOWLEDGED': return 'accepted';
    case 'ASSIGNED': return row.job?.heldAt ? 'hold' : 'assigned';
    case 'IN_PROGRESS': return row.job?.heldAt ? 'hold' : 'repairing';
    case 'RESOLUTION_SUBMITTED': case 'AI_VERIFICATION': return 'evidence';
    case 'CITIZEN_CONFIRMATION': return row.citizenConfirmationDeadline && new Date(row.citizenConfirmationDeadline).getTime() <= now ? 'noAnswer' : 'citizen';
    case 'ESCALATED': return 'late';
    case 'RESOLVED': return 'resolved';
    case 'REJECTED': return 'rejected';
    case 'DUPLICATE': return 'duplicate';
    default: return 'disputed';
  }
}

/** The next step an official takes in each state. Where there is none, someone else is busy. */
export const NEXT: Partial<Record<RecordState, Decision>> = { review: 'type', open: 'accept', accepted: 'job', hold: 'job', late: 'job', evidence: 'repair', noAnswer: 'close', disputed: 'job' };
/** What the API accepts in each state. The menu offers the rest as not possible now. */
export const ALLOWED: Record<Exclude<Decision, 'accept' | 'repair' | 'close'>, RecordState[]> = {
  type: ['review', 'open'], route: ['open', 'accepted'], job: ['open', 'accepted', 'assigned', 'repairing', 'hold', 'late', 'disputed'], hold: ['assigned', 'repairing'], resume: ['hold'], reject: ['review', 'open'],
  priority: ['review', 'open', 'accepted', 'assigned', 'repairing', 'hold', 'late', 'evidence', 'citizen', 'noAnswer', 'disputed'],
};
/** How far the work has come, out of the seven steps on the page. */
export const REACHED: Record<RecordState, number> = { review: 1, open: 2, accepted: 3, assigned: 4, repairing: 4, hold: 4, late: 3, evidence: 5, citizen: 6, noAnswer: 6, disputed: 3, resolved: 7, rejected: 1, duplicate: 1 };

/** The day in Indore, as the date field writes it. */
export const dayOf = (iso: string | number) => new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
