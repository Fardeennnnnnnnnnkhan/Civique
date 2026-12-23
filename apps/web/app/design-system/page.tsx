import type { Metadata } from 'next';
import { DesignReference } from './reference';

export const metadata: Metadata = { title: 'Civique design reference', robots: { index: false, follow: false } };

/** For the team building Civique. Nothing in the app links here. */
export default function DesignSystemPage() {
  return <DesignReference />;
}
