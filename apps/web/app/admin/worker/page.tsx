import { Suspense } from 'react';
import { WorkerApp } from '@/components/civique/worker-jobs';

export default function WorkerTodayPage() {
  return <Suspense><WorkerApp /></Suspense>;
}
