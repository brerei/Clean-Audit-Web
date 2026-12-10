import type { APIRoute } from 'astro';
import { SITE_ORIGIN } from '../site-config';

const paths = ['/', '/de/', '/docs/', '/templates/', '/about/', '/privacy/', '/legal/', '/de/dokumentation/', '/de/vorlagen/', '/de/ueber/', '/de/datenschutz/', '/de/impressum/'];
const languagePairs: [string, string][] = [
  ['/', '/de/'],
  ['/docs/', '/de/dokumentation/'],
  ['/templates/', '/de/vorlagen/'],
  ['/about/', '/de/ueber/'],
  ['/privacy/', '/de/datenschutz/'],
  ['/legal/', '/de/impressum/'],
];
const esc = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const GET: APIRoute = () => {
  const urls = paths.map((path) => {
    const canonical = esc(new URL(path, SITE_ORIGIN).href);
    const pair = languagePairs.find(([en, de]) => path === en || path === de);
    const alternates = pair
      ? `<xhtml:link rel="alternate" hreflang="en" href="${esc(new URL(pair[0], SITE_ORIGIN).href)}"/><xhtml:link rel="alternate" hreflang="de" href="${esc(new URL(pair[1], SITE_ORIGIN).href)}"/><xhtml:link rel="alternate" hreflang="x-default" href="${esc(new URL(pair[0], SITE_ORIGIN).href)}"/>`
      : '';
    return `<url><loc>${canonical}</loc>${alternates}</url>`;
  }).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls}</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
