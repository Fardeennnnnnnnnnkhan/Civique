'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertCircle } from 'react-icons/fi';
import { Button, ButtonLink, ART, Icon, Wordmark, showToast } from '@/components/ui';
import type { Tone } from '@/components/ui';

export type Line = 'report' | 'password' | 'official' | 'twoStep';
const SCENE = { report: 'report', password: 'secure', official: 'crew', twoStep: 'secure' } as const;

/** The frame of every account page, matching the sign-in and sign-up pages. */
export function AuthPage({ title, intro, line, icon, tone = 'neutral', children }: { title: string; intro?: ReactNode; line: Line; icon?: IconType; tone?: Tone; children?: ReactNode }) {
  const t = useTranslations('account');
  const Art = ART[SCENE[line]];
  return (
    <div className="cq-ui cq-auth">
      <div className="cq-authside">
        <Link href="/" aria-label="Civique"><Wordmark /></Link>
        <main className="cq-authform">
          {icon && <span className={`cq-badgeicon cq-tone-${tone}`}><Icon as={icon} /></span>}
          <h1 className="cq-authtitle">{title}</h1>
          {intro && <p className="cq-muted cq-authintro">{intro}</p>}
          <div className="cq-stack">{children}</div>
        </main>
        <p className="cq-small cq-muted">{t('footer')}</p>
      </div>
      <aside className="cq-authart"><p>{t(`line.${line}`)}</p><Art /></aside>
    </div>
  );
}

export function BackToSignIn() {
  const t = useTranslations('account');
  return <ButtonLink href="/signin" variant="ghost" block>{t('backToSignIn')}</ButtonLink>;
}

export function InlineError({ children }: { children: ReactNode }) {
  return <p className="cq-error" role="alert"><Icon as={FiAlertCircle} small />{children}</p>;
}

/** Sends an email again, then waits 30 seconds before it can be used once more. */
export function ResendButton({ label, onSend }: { label?: string; onSend: () => Promise<unknown> }) {
  const t = useTranslations('account');
  const [left, setLeft] = useState(0), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  const send = async () => {
    setBusy(true); setFailed(false);
    try { await onSend(); setLeft(30); showToast(t('emailSentAgain')); } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <><Button variant="secondary" size="lg" block isLoading={busy} disabled={left > 0} onClick={send}>{left ? t('sendAgainIn', { seconds: left }) : label ?? t('sendAgain')}</Button>{failed && <InlineError>{t('emailFailedText')}</InlineError>}</>;
}
