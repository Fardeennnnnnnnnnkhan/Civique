'use client';

import { useTranslations } from 'next-intl';
import { Alert } from '@/components/ui';
import { DocPage, Faq } from './doc-page';

const REPORTING = ['what', 'account', 'signal', 'photo', 'map'] as const;
const FOLLOWING = ['find', 'long', 'notFixed', 'closed', 'code'] as const;

export function HelpPage({ hadSession }: { hadSession: boolean }) {
  const t = useTranslations('help');
  const faq = (keys: ReadonlyArray<(typeof REPORTING)[number] | (typeof FOLLOWING)[number]>) => <Faq items={keys.map((key) => ({ question: t(`faq.${key}`), answer: t(`faq.${key}Text`) }))} />;
  return <DocPage hadSession={hadSession} title={t('title')} note={t('note')} sections={[
    { id: 'danger', title: t('danger'), body: <Alert tone="danger" title={t('call')}>{t('callText')}</Alert> },
    { id: 'reporting', title: t('reporting'), body: faq(REPORTING) },
    { id: 'following', title: t('following'), body: faq(FOLLOWING) },
    { id: 'contact', title: t('contact'), body: <><p>{t('contactText')}</p><p className="cq-strong">{t('contactGap')}</p></> },
  ]} />;
}
