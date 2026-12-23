'use client';

import type { ComponentProps } from 'react';
import { NextIntlClientProvider } from 'next-intl';

/** Text comes from messages/*.json. Dates and times are always shown in the city's time zone. */
export default function LanguageProvider(props: Pick<ComponentProps<typeof NextIntlClientProvider>, 'locale' | 'messages' | 'children'>) {
  return <NextIntlClientProvider timeZone="Asia/Kolkata" {...props} />;
}
