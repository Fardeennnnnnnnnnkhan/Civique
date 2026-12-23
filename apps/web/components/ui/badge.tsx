'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertTriangle, FiArrowUpCircle, FiCamera, FiCheck, FiCheckCircle, FiChevronDown, FiChevronUp, FiChevronsUp, FiCircle, FiClock, FiCopy, FiEye, FiFlag, FiInbox, FiMinus, FiPause, FiRotateCcw, FiSearch, FiSlash, FiTool, FiUserCheck } from 'react-icons/fi';
import { Icon, cx } from './icon';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type BadgeTone = Tone | 'primary' | 'outline';

export function Badge({ tone = 'neutral', icon, className, children }: { tone?: BadgeTone; icon?: IconType; className?: string; children: ReactNode }) {
  const color = tone === 'primary' ? 'success' : tone === 'outline' ? 'neutral' : tone;
  return <span className={cx('cq-ui cq-badge', `cq-tone-${color}`, className)} data-plain={!icon || undefined}>{icon && <Icon as={icon} small />}{children}</span>;
}

const STATUS = {
  REPORTED: ['neutral', FiInbox], AI_REVIEW: ['warning', FiEye], OPEN: ['info', FiCircle], ACKNOWLEDGED: ['info', FiCheck],
  ASSIGNED: ['info', FiUserCheck], IN_PROGRESS: ['info', FiTool], RESOLUTION_SUBMITTED: ['warning', FiCamera], AI_VERIFICATION: ['warning', FiSearch],
  CITIZEN_CONFIRMATION: ['warning', FiClock], RESOLVED: ['success', FiCheckCircle], DUPLICATE: ['neutral', FiCopy], REJECTED: ['danger', FiSlash],
  ESCALATED: ['danger', FiArrowUpCircle], DISPUTED: ['danger', FiFlag], REOPENED: ['warning', FiRotateCcw],
} as const satisfies Record<string, readonly [Tone, IconType]>;
export type IncidentStatus = keyof typeof STATUS;
export const INCIDENT_STATUSES = Object.keys(STATUS) as IncidentStatus[];
const isStatus = (value: string): value is IncidentStatus => value in STATUS;

export function StatusBadge({ status }: { status: string }) {
  const t = useTranslations('status');
  const key = status.toUpperCase();
  if (!isStatus(key)) return <Badge>{status}</Badge>;
  const [tone, icon] = STATUS[key];
  return <Badge tone={tone} icon={icon}>{t(key)}</Badge>;
}

const PRIORITY = { CRITICAL: ['danger', FiChevronsUp], HIGH: ['warning', FiChevronUp], MEDIUM: ['neutral', FiMinus], LOW: ['neutral', FiChevronDown] } as const satisfies Record<string, readonly [Tone, IconType]>;
export type Priority = keyof typeof PRIORITY;
export const PRIORITIES = Object.keys(PRIORITY) as Priority[];

export function PriorityBadge({ priority }: { priority: string }) {
  const t = useTranslations('priority');
  const key = priority.toUpperCase() as Priority;
  if (!PRIORITY[key]) return <Badge>{priority}</Badge>;
  const [tone, icon] = PRIORITY[key];
  return <Badge tone={tone} icon={icon}>{t(key)}</Badge>;
}

/** Time left before the deadline. `minutes` is negative when overdue. */
export function SlaClock({ minutes = 0, paused, met }: { minutes?: number; paused?: boolean; met?: boolean }) {
  const t = useTranslations('sla');
  const size = Math.abs(minutes);
  const span = size < 60 ? t('minutes', { n: Math.round(size) }) : size < 2880 ? t('hours', { n: Math.round(size / 60) }) : t('days', { n: Math.round(size / 1440) });
  const [text, tone, icon]: [string, string, IconType] = met ? [t('met'), 'neutral', FiCheck]
    : paused ? [t('paused'), 'neutral', FiPause]
    : minutes < 0 ? [t('overdue', { span }), 'danger', FiAlertTriangle]
    : [t('left', { span }), minutes <= 240 ? 'warning' : 'neutral', FiClock];
  return <span className="cq-ui cq-sla" data-tone={tone}><Icon as={icon} small />{text}</span>;
}
