import { useCallback, useEffect, useState } from 'react';
import type { ShellUser } from '@/app/components/Shell';
import { apiFetch } from './api/client';

/** Who is signed in, for pages that work with or without an account. */
export function useSessionUser() {
  const [user, setUser] = useState<ShellUser | null>(null);
  useEffect(() => {
    let live = true;
    apiFetch<{ user: ShellUser }>('/auth/me').then((data) => { if (live) setUser(data.user); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return { user, forget: useCallback(() => setUser(null), []) };
}
