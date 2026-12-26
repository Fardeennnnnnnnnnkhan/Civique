'use client';

import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import LoadingState from '@/app/components/LoadingState';
import Shell from '@/app/components/Shell';
import type { ShellUser } from '@/app/components/Shell';
import { logout } from '@/lib/api/client';
import { useSessionUser } from '@/lib/session-user';

/** The shell for pages that every signed-in person has, whatever their role. */
export function MemberFrame({ children }: { children: (user: ShellUser) => ReactNode }) {
  const router = useRouter();
  const { user, checked, forget } = useSessionUser();
  const outside = checked && !user;
  useEffect(() => { if (outside) router.replace('/signin'); }, [outside, router]);
  if (!user) return <LoadingState fullscreen />;
  return <Shell user={user} onLogout={() => void logout().catch(() => undefined).then(() => { forget(); router.push('/signin'); })}>{children(user)}</Shell>;
}
