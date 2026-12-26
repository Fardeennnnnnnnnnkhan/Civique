import { clearDraft, forget } from '../report/draft';

export type ApiError = Error & { status?: number; code?: string; challengeToken?: string; details?: string[] };

const technicalErrorPattern = /(Prisma|PrismaClient|Invalid `|invocation|Query Engine|\bP20\d{2}\b|column .* does not exist|relation .* does not exist| at .*:\d+:\d+|ECONNREFUSED|ENOTFOUND|fetch failed|stack trace)/i;
const safeCodeMessages: Record<string, string> = {
  SERVER_ERROR: 'Something went wrong. Please try again.',
  DATABASE_ERROR: 'Civique is temporarily unavailable. Please try again shortly.',
  ROUTING_FAILED: 'The report was saved, but department routing is temporarily unavailable.',
  REPORT_SUBMISSION_FAILED: 'We could not submit the report. Please try again.',
  WEBHOOK_RETRY: 'The integration is temporarily unavailable. Please retry shortly.',
};

/** Converts server/provider details into a compact user-safe message. Technical details remain server-side. */
export function toUserMessage(message: unknown, code?: string, status?: number): string {
  const value = typeof message === 'string' ? message.trim() : '';
  if (code && safeCodeMessages[code]) return safeCodeMessages[code];
  if (!value || technicalErrorPattern.test(value) || value.length > 240) {
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return 'You do not have permission to perform this action.';
    if (status === 404) return 'The requested record could not be found.';
    if (status === 409) return 'This action conflicts with the latest record. Refresh and try again.';
    if (status === 429) return 'Too many requests. Please wait a moment and try again.';
    return 'Something went wrong. Please try again.';
  }
  return value;
}

const configuredBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';
export const API_BASE = configuredBase.endsWith('/api/v1') ? configuredBase : `${configuredBase}/api/v1`;
/** The address someone just signed up with, so the next page can name it. Kept for this tab only. */
export const PENDING_EMAIL_KEY = 'civique_pending_email';
let refreshInFlight: Promise<boolean> | null = null;

// Earlier versions kept the access token and user here. Sessions now live only in HttpOnly cookies.
if (typeof window !== 'undefined') for (const key of ['civique_token', 'civique_user']) localStorage.removeItem(key);

function csrfToken() {
  if (typeof document === 'undefined') return undefined;
  return document.cookie.split('; ').find((value) => value.startsWith('civique_csrf='))?.split('=')[1];
}

/** Every refresh replaces the session, so two tabs must not do it at the same moment. */
async function refreshOnce(before: string): Promise<boolean> {
  const current = csrfToken();
  if (!current) return false;
  if (current !== before) return true; // Another tab has just refreshed.
  const response = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': current }, body: '{}', credentials: 'include' });
  return response.ok;
}

function refreshSession(): Promise<boolean> {
  const before = csrfToken();
  if (!before) return Promise.resolve(false); // Not signed in.
  if (refreshInFlight) return refreshInFlight;
  const run = async () => (navigator.locks ? await navigator.locks.request('civique-refresh', () => refreshOnce(before)) : await refreshOnce(before));
  refreshInFlight = run().catch(() => false).finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

/** A 401 from these means a wrong password or code, not an old session. */
const SIGN_IN_PATHS = ['/auth/login', '/auth/mfa/verify', '/auth/mfa/confirm', '/auth/logout'];

async function request(path: string, init: RequestInit): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = csrfToken();
    if (csrf) headers.set('x-csrf-token', csrf);
  }

  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response = await request(path, init);
  if (response.status === 401 && !SIGN_IN_PATHS.includes(path)) {
    const refreshed = await refreshSession();
    if (refreshed) response = await request(path, init);
  }
  return unwrap<T>(response.status, await response.json().catch(() => ({})));
}

/** Saves a file from the API. The whole file must arrive first, so a broken download never looks complete. */
export async function apiDownload(path: string, filename: string): Promise<void> {
  let response = await request(path, {});
  if (response.status === 401 && await refreshSession()) response = await request(path, {});
  if (!response.ok) return unwrap<void>(response.status, await response.json().catch(() => ({})));
  const url = URL.createObjectURL(await response.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

type Payload = { data?: unknown; error?: { message?: string; code?: string; challengeToken?: string; details?: unknown } } | null;
function unwrap<T>(status: number, payload: Payload): T {
  if (status < 200 || status > 299) {
    const error = new Error(toUserMessage(payload?.error?.message, payload?.error?.code, status)) as ApiError;
    error.status = status;
    error.code = payload?.error?.code;
    error.challengeToken = payload?.error?.challengeToken;
    if (Array.isArray(payload?.error?.details)) error.details = payload.error.details.map(String);
    if (error.code === 'PASSWORD_CHANGE_REQUIRED' && window.location.pathname !== '/change-password') window.location.assign('/change-password');
    if (error.code === 'TWO_STEP_SETUP_REQUIRED') window.location.assign('/two-step-setup');
    throw error;
  }
  return (payload?.data ?? payload) as T;
}

/** Gives up only when nothing has moved for this long, so a slow connection may take the time it needs. */
const UPLOAD_STALL_MS = 60_000;

/** Like apiUpload, but reports progress, which fetch cannot do. An error without `status` means the connection failed. */
export async function apiUploadWithProgress<T>(path: string, formData: FormData, headers: Record<string, string>, onProgress: (percent: number) => void): Promise<T> {
  const attempt = () => new Promise<{ status: number; payload: Payload }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stall: ReturnType<typeof setTimeout>;
    const moving = () => { clearTimeout(stall); stall = setTimeout(() => xhr.abort(), UPLOAD_STALL_MS); };
    const lost = () => { clearTimeout(stall); reject(new Error('CONNECTION_LOST')); };
    xhr.open('POST', `${API_BASE}${path}`);
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    const csrf = csrfToken();
    if (csrf) xhr.setRequestHeader('x-csrf-token', csrf);
    xhr.upload.onprogress = (event) => { moving(); if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    xhr.onload = () => { clearTimeout(stall); resolve({ status: xhr.status, payload: xhr.response }); };
    xhr.onerror = lost;
    xhr.onabort = lost;
    moving();
    xhr.send(formData);
  });
  let result = await attempt();
  if (result.status === 401 && await refreshSession()) result = await attempt();
  return unwrap<T>(result.status, result.payload);
}
/** True when this browser has a session, even if it cannot be checked right now. */
export const mayBeSignedIn = () => Boolean(csrfToken());

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return apiFetch<T>(path, {
    method: 'POST',
    body: formData,
  });
}

export async function logout(allSessions = false) {
  // The next person on this device must not find an unfinished report.
  // Repairs that wait for a signal stay: only their owner sees them, and they are sent after the next sign-in.
  await Promise.all([clearDraft(), forget('worker-jobs')]);
  return apiFetch(`/auth/${allSessions ? 'logout-all' : 'logout'}`, { 
    method: 'POST', 
    body: JSON.stringify({}) 
  });
}
