'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, DatePicker, FormField, Sheet, Textarea, showToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { dayOf } from '@/lib/incident-record';
import { workChanged } from '@/lib/incidents';
import { isReason } from './reason-dialog';

/** Stops the clock of one problem until a day. For department heads and above. */
export function PauseSheet({ id, subject, onClose, onDone }: { id: string; subject: string; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('deadlines');
  const common = useTranslations('common');
  const reviews = useTranslations('reviews');
  const [reason, setReason] = useState(''), [until, setUntil] = useState(''), [tried, setTried] = useState(false), [saving, setSaving] = useState(false), [problem, setProblem] = useState('');
  const [tomorrow] = useState(() => dayOf(Date.now() + 86_400_000));
  const save = async () => {
    setTried(true);
    if (!isReason(reason) || !until) return;
    setSaving(true);
    setProblem('');
    try {
      await apiFetch(`/incidents/${id}/deadline/pause`, { method: 'POST', body: JSON.stringify({ reason: reason.trim(), until }) });
      showToast(t('pausedDone'));
      workChanged();
      onDone();
    } catch (error) { setProblem((error as Error).message); setSaving(false); }
  };
  return (
    <Sheet open title={t('pauseTitle')} description={subject} onClose={onClose} footer={<><Button type="button" variant="secondary" onClick={onClose}>{common('cancel')}</Button><Button type="button" isLoading={saving} onClick={() => void save()}>{t('pause')}</Button></>}>
      <div className="cq-stack" data-gap="6">
        {problem && <Alert tone="danger">{problem}</Alert>}
        <FormField label={t('why')} hint={t('whyHint')} error={tried && !isReason(reason) ? reviews('reasonShort') : ''}><Textarea rows={3} maxLength={500} value={reason} placeholder={t('whyExample')} onChange={(event) => setReason(event.target.value)} /></FormField>
        <FormField label={t('until')} hint={t('untilHint')} error={tried && !until ? t('untilError') : ''}><DatePicker value={until} min={tomorrow} onChange={setUntil} /></FormField>
      </div>
    </Sheet>
  );
}
export async function resumeDeadline(id: string, done: string) {
  await apiFetch(`/incidents/${id}/deadline/resume`, { method: 'POST', body: '{}' });
  showToast(done);
  workChanged();
}
