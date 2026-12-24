import { PrivacyPage } from '@/components/public/privacy-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('privacy');

export default async function Page() {
  return <PrivacyPage hadSession={await hadSession()} />;
}
