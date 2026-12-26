import { Suspense } from 'react';
import { MapPage } from '@/components/public/map-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('map');

export default async function Page() {
  return <Suspense><MapPage hadSession={await hadSession()} /></Suspense>;
}
