import type { APIRoute } from 'astro';
import { PUBLICATION_APPROVED, SITE_ORIGIN } from '../site-config';

export const GET: APIRoute = () => {
  const body = PUBLICATION_APPROVED
    ? `User-agent: *\nDisallow: /app/\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`
    : 'User-agent: *\nDisallow: /\n';
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
