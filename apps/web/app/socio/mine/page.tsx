import { MyCommunityPage } from '@/components/community/my-page';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('community');

export default function Page() {
  return <MyCommunityPage />;
}
