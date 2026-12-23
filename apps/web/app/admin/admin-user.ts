import { createContext, useContext } from 'react';
import type { ShellUser } from '../components/Shell';

export const AdminUserContext = createContext<ShellUser | null>(null);

/** The signed-in official or field worker. Only for pages under /admin. */
export function useAdminUser() {
  const user = useContext(AdminUserContext);
  if (!user) throw new Error('useAdminUser must be used inside the admin layout');
  return user;
}
