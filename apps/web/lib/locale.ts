export type Locale = 'en' | 'hi';
export const LOCALE_COOKIE = 'civique_locale';
export const toLocale = (value?: string): Locale => (value === 'hi' ? 'hi' : 'en');

export function saveLocale(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}

/** 26 Dec */
export const shortDate = (iso: string, locale: string) => new Intl.DateTimeFormat(`${toLocale(locale)}-IN`, { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** Day, month and time as written in India, in the city's time zone: 26 Dec, 5:46 pm. */
export const shortDateTime = (iso: string, locale: string) => new Intl.DateTimeFormat(`${toLocale(locale)}-IN`, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));
