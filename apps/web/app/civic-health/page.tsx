import { HealthPage } from '@/components/public/health-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('civicHealth');

export default async function Page() {
  return <HealthPage hadSession={await hadSession()} />;
}
