'use client';

import { use, useEffect, useRef, useState } from 'react';

export type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export function useToken(searchParams: PageProps['searchParams']): string {
  const { token } = use(searchParams);
  return typeof token === 'string' ? token : '';
}

/** Runs a request once when the page opens. Development mounts twice, and most of these links work only once. */
export function useOnOpen<T>(request: () => Promise<T>): { data?: T; error?: unknown; retry: () => void } {
  const [answer, setAnswer] = useState<{ data?: T; error?: unknown }>({}), [attempt, setAttempt] = useState(0);
  const done = useRef(-1), latest = useRef(request);
  useEffect(() => { latest.current = request; });
  useEffect(() => {
    if (done.current === attempt) return;
    done.current = attempt;
    latest.current().then((data) => setAnswer({ data }), (error: unknown) => setAnswer({ error }));
  }, [attempt]);
  return { ...answer, retry: () => { setAnswer({}); setAttempt(attempt + 1); } };
}
