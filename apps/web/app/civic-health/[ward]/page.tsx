import { WardHealthPage } from '@/components/public/health-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('civicHealth');

export default async function Page({ params }: { params: Promise<{ ward: string }> }) {
  const { ward } = await params;
  return <WardHealthPage key={ward} id={ward} hadSession={await hadSession()} />;
}
