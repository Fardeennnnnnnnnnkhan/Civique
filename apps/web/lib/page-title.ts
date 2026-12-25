import { cookies } from 'next/headers';
import type { Metadata } from 'next';
import en from '../messages/en.json';
import hi from '../messages/hi.json';
import { LOCALE_COOKIE, toLocale } from './locale';

type Titled = 'map' | 'publicFigures' | 'civicHealth' | 'community' | 'help' | 'privacy' | 'accessibility';
/** The browser tab says which page is open, in the person's language. */
export async function pageTitle(page: Titled): Promise<Metadata> {
  const text = toLocale((await cookies()).get(LOCALE_COOKIE)?.value) === 'hi' ? hi : en;
  return { title: `${text[page].title} | Civique` };
}
/** This browser had a session. Only the API knows whether it is still good. */
export const hadSession = async () => (await cookies()).has('civique_csrf');
