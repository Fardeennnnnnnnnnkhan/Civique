'use client';

import { useTranslations } from 'next-intl';

export interface LoadingStateProps { title?: string; description?: string; fullscreen?: boolean; compact?: boolean; showProgress?: boolean }

/** Waiting for a whole page. Lists and records use Skeleton instead. */
export default function LoadingState({ title, description, fullscreen, compact }: LoadingStateProps) {
  const t = useTranslations('common');
  return (
    <div role="status" className={`cq-ui flex flex-col items-center justify-center gap-3 text-center ${fullscreen ? 'min-h-dvh w-full' : compact ? 'p-4' : 'p-10'}`}>
      <span className="cq-spin text-primary" aria-hidden="true" />
      <p className="cq-strong">{title ?? t('loading')}</p>
      {description && <p className="cq-small cq-muted">{description}</p>}
    </div>
  );
}
