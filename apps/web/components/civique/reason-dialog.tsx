'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, Dialog, FormField, Textarea } from '@/components/ui';

export const REASON_LENGTH = 5;
export const isReason = (text: string) => text.trim().length >= REASON_LENGTH;

/** For a decision that needs a written reason. It stays open, with the words kept, when saving fails. */
export function ReasonDialog({ title, description, label, hint, placeholder, confirm, destructive, onClose, onConfirm }: { title: string; description?: string; label: string; hint: string; placeholder?: string; confirm: string; destructive?: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const t = useTranslations('reviews');
  const common = useTranslations('common');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const submit = async () => {
    setTried(true);
    if (!isReason(reason)) return;
    setSaving(true);
    setProblem('');
    try { await onConfirm(reason.trim()); } catch (error) { setProblem((error as Error).message); setSaving(false); }
  };
  return (
    <Dialog open title={title} description={description} onClose={onClose} actions={<><Button type="button" variant="secondary" onClick={onClose}>{common('cancel')}</Button><Button type="button" variant={destructive ? 'destructive' : 'primary'} isLoading={saving} onClick={submit}>{confirm}</Button></>}>
      <div className="cq-stack">
        {problem && <Alert tone="danger">{problem}</Alert>}
        <FormField label={label} hint={hint} error={tried && !isReason(reason) ? t('reasonShort') : ''}><Textarea rows={3} maxLength={500} value={reason} placeholder={placeholder} onChange={(event) => setReason(event.target.value)} /></FormField>
      </div>
    </Dialog>
  );
}
