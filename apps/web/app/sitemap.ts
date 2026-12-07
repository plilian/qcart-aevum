import type { MetadataRoute } from 'next';

const SITE = process.env.SITE_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:4000';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = ['', '/marketplace', '/providers', '/developers', '/docs', '/playground'].map((p) => ({ url: `${SITE}${p}`, changeFrequency: 'weekly' as const, priority: p === '' ? 1 : 0.8 }));
  try {
    const r = await fetch(`${API}/v1/marketplace/services`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    return [...pages, ...j.services.map((s: any) => ({ url: `${SITE}/marketplace/${s.slug}`, changeFrequency: 'daily' as const, priority: 0.6 }))];
  } catch {
    return pages;
  }
}
