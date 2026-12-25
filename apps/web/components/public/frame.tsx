'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import LoadingState from '@/app/components/LoadingState';
import Shell from '@/app/components/Shell';
import type { ShellUser } from '@/app/components/Shell';
import { logout } from '@/lib/api/client';
import { useSite } from '@/lib/site';
import { useSessionUser } from '@/lib/session-user';

/** The shell for pages that anyone may open. Guests see the page at once; others wait until we know who they are. */
export function PublicFrame({ hadSession, children }: { hadSession: boolean; children: ReactNode | ((user: ShellUser | null, checked: boolean) => ReactNode) }) {
  const router = useRouter();
  const { user, checked, forget } = useSessionUser();
  if (hadSession && !checked) return <LoadingState fullscreen />;
  return <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(() => { forget(); router.push('/signin'); })}>{typeof children === 'function' ? children(user, checked) : children}</Shell>;
}

export function PublicFooter() {
  const t = useTranslations('footer');
  const site = useSite();
  return <footer className="cq-footer"><p className="cq-muted">{t('pilot')}</p>
    <Link href="/accountability">{t('figures')}</Link>{site?.features.socio && <Link href="/socio">{t('community')}</Link>}{site?.features.health && <Link href="/civic-health">{t('health')}</Link>}<Link href="/help">{t('help')}</Link><Link href="/privacy">{t('privacy')}</Link><Link href="/accessibility">{t('accessibility')}</Link><Link href="/signin">{t('officials')}</Link></footer>;
}
