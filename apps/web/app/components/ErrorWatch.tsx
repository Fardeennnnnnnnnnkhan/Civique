'use client';

import { useEffect } from 'react';
import { reportProblem } from '@/lib/report-problem';

/** Errors outside the drawing of a page, such as in a click, never reach the error page. */
export default function ErrorWatch() {
  useEffect(() => {
    const failed = (event: ErrorEvent) => reportProblem(event.error ?? event.message), rejected = (event: PromiseRejectionEvent) => reportProblem(event.reason);
    window.addEventListener('error', failed);
    window.addEventListener('unhandledrejection', rejected);
    return () => { window.removeEventListener('error', failed); window.removeEventListener('unhandledrejection', rejected); };
  }, []);
  return null;
}
