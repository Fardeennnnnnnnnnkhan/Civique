import { Home } from '@/components/public/home';
import { hadSession } from '@/lib/page-title';

export default async function HomePage() {
  return <Home hadSession={await hadSession()} />;
}
