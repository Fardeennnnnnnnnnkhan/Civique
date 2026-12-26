import { API_BASE } from './api/client';

/** Tells the city's own server that a page broke. No account, no address with details, no words of the person. */
export function reportProblem(error: unknown) {
  const message = (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
  // Leaving a page or losing the signal stops requests. That is not a fault.
  if (!navigator.onLine || /AbortError|Failed to fetch|NetworkError|Load failed/i.test(message)) return;
  void fetch(`${API_BASE}/site/problems`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ place: window.location.pathname, message }), keepalive: true }).catch(() => undefined);
}
