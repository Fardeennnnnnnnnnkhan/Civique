import { CommunityPage } from '@/components/community/feed';
import { Suspense } from 'react';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('community');

export default async function Page() {
  return <Suspense><CommunityPage hadSession={await hadSession()} /></Suspense>;
}
