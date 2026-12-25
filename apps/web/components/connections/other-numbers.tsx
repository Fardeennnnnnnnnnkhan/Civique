'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import type { Reference } from '@/lib/connections';
import { useLoaded } from '@/lib/incidents';
import { shortDate } from '@/lib/locale';
import { useSite } from '@/lib/site';

/** Under which number other systems of the city know this problem. */
export function OtherNumbers({ incidentId }: { incidentId: string }) {
  const t = useTranslations('connections');
  const locale = useLocale();
  const on = useSite()?.features.integrations;
  const { data } = useLoaded<{ numbers: Reference[] }>(on ? `/integrations/incidents/${incidentId}` : null);
  if (!data?.numbers.length) return null;
  return <Card title={t('elsewhere')} flush><ul className="cq-list">{data.numbers.map((item) => <li key={item.id} className="cq-listrow"><span className="cq-grow"><span className="cq-strong block">{item.externalId}</span><span className="cq-small cq-muted">{item.name}, {shortDate(item.seenAt, locale)}</span></span>{item.says && <span className="cq-small">{t('theySay', { status: t(`says.${item.says}`) })}</span>}</li>)}</ul></Card>;
}
