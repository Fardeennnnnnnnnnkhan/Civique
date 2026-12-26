import { FiguresPage } from '@/components/public/figures-page';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('publicFigures');

export default async function Page() {
  return <FiguresPage hadSession={await hadSession()} />;
}
