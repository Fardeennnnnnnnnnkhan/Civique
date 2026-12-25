import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { apiFetch } from './api/client';

export type Feature = 'health' | 'assets' | 'predictions' | 'socio' | 'integrations';
export type Site = { cityId: string | null; city: string | null; cityHi: string | null; cities: Array<{ id: string; name: string; nameHi: string | null }>; supportEmail: string | null; keepMonths: number | null; features: Record<Feature, boolean> };
const changed = 'civique:site-changed';
let asked: Promise<Site> | null = null;
/** After the settings changed, the menu asks again at once. */
export const forgetSite = () => { asked = null; window.dispatchEvent(new Event(changed)); };
/** What this city decided for everyone. Asked once per visit. */
/** Another city is another map, list and set of figures, so the page starts again. */
export async function chooseCity(choice: { cityId: string } | { slug: string }) { await apiFetch('/site/city', { method: 'POST', body: JSON.stringify(choice) }); forgetSite(); }
export function useSite(): Site | null {
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => {
      asked ??= apiFetch<Site>('/site').catch((error) => { asked = null; throw error; });
      asked.then((found) => { if (live) setSite(found); }).catch(() => undefined);
    };
    read();
    window.addEventListener(changed, read);
    return () => { live = false; window.removeEventListener(changed, read); };
  }, []);
  return site;
}
/** The name of the city in the language of the page. Empty until it is known. */
export function useCity(): string {
  const locale = useLocale(), site = useSite();
  return (locale === 'hi' && site?.cityHi) || site?.city || '';
}
