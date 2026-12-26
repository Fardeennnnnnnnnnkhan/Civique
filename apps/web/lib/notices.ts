import { useCallback } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertTriangle, FiArrowUpCircle, FiBell, FiCalendar, FiCamera, FiCheckCircle, FiClock, FiCornerUpRight, FiInbox, FiMapPin, FiMessageCircle, FiPause, FiPlay, FiRotateCcw, FiSlash, FiTool, FiUserCheck } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { incidentTitle, useCategoryLabel } from './incidents';
import { shortDate } from './locale';

export type Notice = { id: string; type: string; title: string; message: string; link?: string | null; read: boolean; createdAt: string; data?: { words?: string | null; dueAt?: string; number?: string; count?: number } | null; incident?: { publicTrackingId: string; category: string; ward?: { name: string } | null } | null };

const KNOWN = ['REPORT_RECEIVED', 'WARD_OWNER_UNASSIGNED', 'DEPARTMENT_ROUTED', 'WORKER_ASSIGNED', 'WORK_PLAN_CHANGED', 'WARD_CHANGED', 'WORK_HANDED_OVER', 'COMMUNITY_COMMENT', 'COMMUNITY_UPDATE', 'COMMUNITY_DECISION', 'COMMUNITY_CASE', 'CONNECTION_CONFLICT', 'CONNECTION_FAILED', 'COMMUNITY_POST', 'SYSTEM_WORKER', 'SYSTEM_EMAILS', 'JOB_MOVED', 'INCIDENT_ACKNOWLEDGED', 'WORK_STARTED', 'RESOLUTION_SUBMITTED', 'WORK_ON_HOLD', 'WORK_RESUMED', 'AWAITING_CITIZEN_CONFIRMATION', 'CITIZEN_CONFIRMED', 'CITIZEN_DISPUTED', 'INCIDENT_REOPENED', 'REPORT_CLOSED', 'REPORT_JOINED', 'REPORT_SEPARATED', 'DEADLINE_WARNED', 'DEADLINE_PASSED', 'DEADLINE_LATE', 'DEADLINE_VERY_LATE', 'DEADLINE_PAUSED', 'DEADLINE_RESUMED'] as const;
type Known = (typeof KNOWN)[number];
const ICONS: Record<Known, IconType> = {
  REPORT_RECEIVED: FiInbox, WARD_OWNER_UNASSIGNED: FiAlertTriangle, DEPARTMENT_ROUTED: FiCornerUpRight, WORKER_ASSIGNED: FiUserCheck, WORK_PLAN_CHANGED: FiCalendar, WARD_CHANGED: FiMapPin, WORK_HANDED_OVER: FiInbox, COMMUNITY_COMMENT: FiMessageCircle, COMMUNITY_UPDATE: FiMessageCircle, COMMUNITY_DECISION: FiMessageCircle, COMMUNITY_CASE: FiMessageCircle, CONNECTION_CONFLICT: FiAlertTriangle, CONNECTION_FAILED: FiAlertTriangle, COMMUNITY_POST: FiMessageCircle, SYSTEM_WORKER: FiAlertTriangle, SYSTEM_EMAILS: FiAlertTriangle, JOB_MOVED: FiCornerUpRight, INCIDENT_ACKNOWLEDGED: FiCheckCircle, WORK_STARTED: FiTool, RESOLUTION_SUBMITTED: FiCamera, WORK_ON_HOLD: FiPause, WORK_RESUMED: FiPlay,
  AWAITING_CITIZEN_CONFIRMATION: FiCheckCircle, CITIZEN_CONFIRMED: FiCheckCircle, CITIZEN_DISPUTED: FiRotateCcw, INCIDENT_REOPENED: FiRotateCcw, REPORT_CLOSED: FiSlash, REPORT_JOINED: FiInbox, REPORT_SEPARATED: FiInbox, DEADLINE_WARNED: FiClock, DEADLINE_PASSED: FiAlertTriangle, DEADLINE_LATE: FiArrowUpCircle, DEADLINE_VERY_LATE: FiArrowUpCircle, DEADLINE_PAUSED: FiPause, DEADLINE_RESUMED: FiPlay,
};

/** A notice in the reader's language. Old notices without a known kind keep the words they were saved with. */
export function useNoticeText(role: string) {
  const t = useTranslations('notices');
  const label = useCategoryLabel();
  const locale = useLocale();
  const citizen = role === 'CITIZEN';
  return useCallback((notice: Pick<Notice, 'type' | 'title' | 'message' | 'data' | 'incident'>) => {
    const type = KNOWN.find((item) => item === notice.type);
    if (!type) return { title: notice.title, detail: notice.message, icon: FiBell };
    const key = `${citizen ? 'mine' : 'staff'}.${type}` as 'staff.REPORT_RECEIVED';
    if (!t.has(key)) return { title: notice.title, detail: notice.message, icon: ICONS[type] };
    const about = notice.incident && [incidentTitle({ category: notice.incident.category }, label), notice.incident.ward?.name].filter(Boolean).join(', ');
    const detail = [about, notice.data?.count && t('openCount', { count: notice.data.count }), notice.data?.number ?? notice.incident?.publicTrackingId, !citizen && notice.data?.dueAt && t('until', { date: shortDate(notice.data.dueAt, locale) })].filter(Boolean).join(' · ');
    return { title: t(key), detail: !citizen && notice.data?.words ? `“${notice.data.words}” ${detail}` : detail, icon: ICONS[type] };
  }, [t, label, locale, citizen]);
}
