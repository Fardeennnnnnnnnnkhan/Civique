export type Locale = 'en' | 'hi';
export const LOCALE_COOKIE = 'civique_locale';
export const toLocale = (value?: string): Locale => (value === 'hi' ? 'hi' : 'en');

export function saveLocale(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}
