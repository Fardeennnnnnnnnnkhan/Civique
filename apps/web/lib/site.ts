import { useEffect, useState } from 'react';
import { apiFetch } from './api/client';

export type Feature = 'health' | 'assets' | 'predictions' | 'socio' | 'integrations';
export type Site = { city: string | null; supportEmail: string | null; keepMonths: number | null; features: Record<Feature, boolean> };
let asked: Promise<Site> | null = null;
/** After the settings changed, the next page asks again. */
export const forgetSite = () => { asked = null; };
/** What this city decided for everyone. Asked once per visit. */
export function useSite(): Site | null {
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    asked ??= apiFetch<Site>('/site').catch((error) => { asked = null; throw error; });
    asked.then((found) => { if (live) setSite(found); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return site;
}
