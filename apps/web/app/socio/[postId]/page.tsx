import { OnePostPage } from '@/components/community/one-post';
import { hadSession, pageTitle } from '@/lib/page-title';

export const generateMetadata = () => pageTitle('community');

export default async function Page({ params }: { params: Promise<{ postId: string }> }) {
  const { postId } = await params;
  return <OnePostPage key={postId} id={postId} hadSession={await hadSession()} />;
}
