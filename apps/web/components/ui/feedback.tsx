'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiInbox, FiInfo, FiLock, FiRotateCw, FiWifiOff, FiX } from 'react-icons/fi';
import { toast } from 'react-hot-toast';
import type { Tone } from './badge';
import { Button, IconButton } from './button';
import { Icon } from './icon';
import { ART } from './art';
import type { ArtName } from './art';

const ALERT_ICON: Record<Tone, IconType> = { info: FiInfo, neutral: FiInfo, success: FiCheckCircle, warning: FiAlertTriangle, danger: FiAlertCircle };
/** A message that belongs to the page. AI advice uses the neutral tone and says it is advice. */
export function Alert({ tone = 'info', title, children, onDismiss }: { tone?: Tone; title?: string; children: ReactNode; onDismiss?: () => void }) {
  const t = useTranslations('common');
  return <div className={`cq-ui cq-alert cq-tone-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}><Icon as={ALERT_ICON[tone]} /><div className="cq-grow">{title && <strong>{title}</strong>}<div className="text-foreground">{children}</div></div>{onDismiss && <IconButton icon={FiX} label={t('dismiss')} size="sm" onClick={onDismiss} />}</div>;
}

export function Toast({ message, tone = 'success', onDismiss }: { message: ReactNode; tone?: 'success' | 'danger'; onDismiss: () => void }) {
  const t = useTranslations('common');
  return <div className="cq-ui cq-toast" role="status"><span className="flex" style={{ color: `var(--cf-${tone})` }}><Icon as={ALERT_ICON[tone]} /></span><div className="cq-grow font-semibold">{message}</div><IconButton icon={FiX} label={t('dismiss')} size="sm" onClick={onDismiss} /></div>;
}
/** Confirms something that just worked. An error that needs action belongs in an Alert. */
export const showToast = (message: ReactNode, tone?: 'success' | 'danger') => toast.custom((item) => <Toast message={message} tone={tone} onDismiss={() => toast.dismiss(item.id)} />, { duration: 6000 });

export function Progress({ label, value }: { label: string; value: number }) {
  return <div className="cq-ui cq-stack" data-gap="1"><div className="cq-row cq-small" data-between><span className="cq-strong">{label}</span><span className="cq-muted">{value}%</span></div><div className="cq-progress" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${value}%` }} /></div></div>;
}

export function Skeleton({ width = '100%', height = 14 }: { width?: string; height?: number }) { return <span className="cq-skel" style={{ width, height }} />; }
/** Placeholder rows while a list or record loads. */
export function SkeletonList({ rows = 5 }: { rows?: number }) {
  const t = useTranslations('common');
  return <div className="cq-stack p-5" role="status" aria-label={t('loading')}>{Array.from({ length: rows }, (_, index) => <Skeleton key={index} width={`${[72, 58, 80, 64, 70][index % 5]}%`} />)}</div>;
}

/** Says what will appear and what to do. `art` is for first-time and all-clear moments only. */
export function EmptyState({ title, icon = FiInbox, art, action, children }: { title: string; icon?: IconType; art?: boolean | ArtName; action?: ReactNode; children?: ReactNode }) {
  const Art = art ? ART[art === true ? 'clear' : art] : null;
  return <div className="cq-ui cq-state">{Art ? <span className="cq-art"><Art /></span> : <span className="cq-badgeicon cq-tone-neutral"><Icon as={icon} /></span>}<h3 className="cq-section">{title}</h3>{children && <p className="cq-muted">{children}</p>}{action && <div className="cq-row">{action}</div>}</div>;
}

export function ErrorState({ kind = 'error', onRetry }: { kind?: 'error' | 'denied'; onRetry?: () => void }) {
  const t = useTranslations('state');
  const denied = kind === 'denied';
  return <div className="cq-ui cq-state" role="alert"><span className={`cq-badgeicon cq-tone-${denied ? 'neutral' : 'danger'}`}><Icon as={denied ? FiLock : FiAlertCircle} /></span><h3 className="cq-section">{t(denied ? 'deniedTitle' : 'errorTitle')}</h3><p className="cq-muted">{t(denied ? 'deniedText' : 'errorText')}</p>{!denied && onRetry && <div className="cq-row"><Button type="button" variant="secondary" icon={FiRotateCw} onClick={onRetry}>{t('retry')}</Button></div>}</div>;
}

export function OfflineBanner({ pending = 0, saves }: { pending?: number; /** The page keeps changes and sends them later. */ saves?: boolean }) {
  const t = useTranslations('state');
  return <div className="cq-ui cq-offline" role="status"><Icon as={FiWifiOff} small />{pending ? t('offlinePending', { count: pending }) : t(saves ? 'offlineSaves' : 'offline')}</div>;
}
