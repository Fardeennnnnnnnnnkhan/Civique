import { HelpPage } from '@/components/public/help-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('help');

export default async function Page() {
  return <HelpPage hadSession={await hadSession()} />;
}
