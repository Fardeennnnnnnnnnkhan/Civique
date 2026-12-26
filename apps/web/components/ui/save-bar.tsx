'use client';

import { useTranslations } from 'next-intl';
import { Button } from './button';

/** Appears only while something is unsaved. When saving failed, the changes are still there. */
export function SaveBar({ dirty, saving, failed, blocked, onSave, onDiscard }: { dirty: boolean; saving: boolean; failed?: string; /** Why it cannot be saved yet. */ blocked?: string; onSave: () => void; onDiscard: () => void }) {
  const t = useTranslations('saveBar');
  if (!dirty) return null;
  return (
    <div className="cq-ui cq-savebar" role="region" aria-label={t('label')}>
      <span className="cq-strong" role={failed ? 'alert' : undefined}>{blocked ?? (failed ? t('failed', { reason: failed }) : t('unsaved'))}</span>
      <span className="cq-row"><Button type="button" size="sm" variant="secondary" disabled={saving} onClick={onDiscard}>{t('discard')}</Button>{!blocked && <Button type="button" size="sm" isLoading={saving} onClick={onSave}>{t(failed ? 'again' : 'save')}</Button>}</span>
    </div>
  );
}
