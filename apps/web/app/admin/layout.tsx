'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { apiFetch, logout } from '../../lib/api/client';
import LoadingState from '../components/LoadingState';
import Shell from '../components/Shell';
import type { ShellUser } from '../components/Shell';
import { AdminUserContext } from './admin-user';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<ShellUser | null>(null);

  useEffect(() => {
    let live = true;
    apiFetch<{ user: ShellUser & { twoStepSetupRequired?: boolean; mustChangePassword?: boolean } }>('/auth/me').then(({ user: current }) => {
      if (!live) return;
      if (current.role === 'CITIZEN') router.replace('/');
      else if (current.mustChangePassword) router.replace('/change-password');
      else if (current.twoStepSetupRequired) router.replace('/two-step-setup');
      else setUser(current);
    }).catch(() => { if (live) router.replace('/signin'); });
    return () => { live = false; };
  }, [router]);

  // The dashboard is for officials; a field worker's home is Today.
  const misplaced = user?.role === 'FIELD_WORKER' && pathname === '/admin';
  useEffect(() => { if (misplaced) router.replace('/admin/worker'); }, [misplaced, router]);

  if (!user || misplaced) return <LoadingState fullscreen />;
  const signOut = async () => { await logout().catch(() => undefined); setUser(null); router.push('/signin'); };
  return <AdminUserContext.Provider value={user}><Shell user={user} onLogout={signOut}>{children}</Shell></AdminUserContext.Provider>;
}
