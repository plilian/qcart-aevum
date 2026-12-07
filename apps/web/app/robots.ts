import type { MetadataRoute } from 'next';

const SITE = process.env.SITE_URL ?? 'http://localhost:3000';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: ['/', '/marketplace', '/providers', '/developers', '/docs', '/playground'], disallow: ['/app', '/provider', '/setup', '/api'] }],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
