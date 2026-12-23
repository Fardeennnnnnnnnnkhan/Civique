'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FiChevronRight } from 'react-icons/fi';
import { Icon, PageHeader } from '@/components/ui';
import { settingsPages } from '@/lib/navigation';
import { useAdminUser } from '../admin-user';

const NOTE = { geography: 'geographyText', priorityRules: 'priorityText', roles: 'rolesText' } as const;

export default function SettingsPage() {
  const t = useTranslations('settings');
  const nav = useTranslations('nav');
  const { role } = useAdminUser();
  return (
    <div className="cq-content">
      <PageHeader title={t('title')} note={t('note')} />
      <div className="cq-card"><ul className="cq-list">{settingsPages(role).map((page) => <li key={page.href}><Link href={page.href} className="cq-listrow"><Icon as={page.icon} /><span className="cq-grow"><span className="cq-cardtitle block">{nav(page.key)}</span><span className="cq-small cq-muted">{t(NOTE[page.key as keyof typeof NOTE])}</span></span><Icon as={FiChevronRight} /></Link></li>)}</ul></div>
    </div>
  );
}
