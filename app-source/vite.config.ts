import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const appBase = '/app/';

export default defineConfig({
  base: appBase,
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    includeAssets: ['cleanaudit.svg'],
    manifest: {
      name: 'CleanAudit',
      short_name: 'CleanAudit',
      description: 'Offline quality inspections',
      theme_color: '#123c35',
      background_color: '#f5f7f4',
      display: 'standalone',
      start_url: appBase,
      scope: appBase,
      icons: [{ src: `${appBase}cleanaudit.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
    },
    workbox: {
      navigateFallback: `${appBase}index.html`,
      globPatterns: ['**/*.{js,css,html,ico,png,svg,txt,woff2,ttf,webmanifest}'],
    },
  })],
});
