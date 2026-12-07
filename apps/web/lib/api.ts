/** Client-side API helper. Calls go through the Next.js rewrite (/api/* → QCart server) so cookies stay first-party. */
export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; key?: string; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    credentials: 'include',
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
    cache: 'no-store',
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { error: { code: 'BAD_RESPONSE', message: text.slice(0, 200) } };
  }
  if (!res.ok) {
    const e = json?.error ?? {};
    throw new ApiError(e.code ?? `HTTP_${res.status}`, friendly(e.code, e.message ?? `Request failed (${res.status})`), res.status, e.details);
  }
  return json as T;
}

function friendly(code: string | undefined, message: string) {
  if (code === 'UNAUTHORIZED' && /Sign in/.test(message)) return message;
  if (code === 'RATE_LIMITED' && /^Rate limit exceeded/i.test(message)) return 'Too many requests. Wait a moment and try again.';
  if (code === 'INTERNAL') return 'Something went wrong on our side. Your funds are safe; try again.';
  return message;
}

export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const short = (h?: string | null, n = 6) => (h ? `${h.slice(0, n + 2)}…${h.slice(-4)}` : '—');
export const ago = (s?: string | null) => {
  if (!s) return '—';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return `${Math.max(1, Math.round(d))}s ago`;
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  if (d < 86400) return `${Math.round(d / 3600)}h ago`;
  return `${Math.round(d / 86400)}d ago`;
};
