import { defineConfig } from 'astro/config';

export default defineConfig({
  site: process.env.PUBLIC_SITE_ORIGIN || 'https://cleanaudit.vercel.app',
  output: 'static',
  trailingSlash: 'always',
});
