import 'server-only';

/** Server-side fetch for public pages (SSR/SEO). Falls back gracefully when the API is not reachable. */
const API_URL = process.env.API_URL ?? 'http://localhost:4000';

export async function serverApi<T = any>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const SITE_URL = process.env.SITE_URL ?? 'http://localhost:3000';
