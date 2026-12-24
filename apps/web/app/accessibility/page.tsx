import { AccessibilityPage } from '@/components/public/accessibility-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('accessibility');

export default async function Page() {
  return <AccessibilityPage hadSession={await hadSession()} />;
}
