# Development, deployment, and provenance

CleanAudit Web is a separate static distribution adapter. Its build uses the version-pinned application snapshot checked into `app-source/`; it does not clone, modify, or require access to the private CleanAudit Core repository. There is no backend, account service, cloud sync, analytics, or runtime API.

## Build from a fresh clone

Use Node.js 22.23.4 or newer in the 22.x line and npm:

```sh
npm ci
npm ci --include=dev --prefix app-source
npm run check
npm run preview
```

`npm run check` runs the application TypeScript, lint, and unit checks, builds the Vite app, builds the Astro site, and combines the local preview output. `npm run preview` serves that combined `dist/` output. `npm run verify:upstream` checks the pinned source checksums.

For the independent Vercel service builds:

- Website: `npm ci`, then `npm run build:site`; output directory `dist/`.
- Inspection app: `npm ci --include=dev`, then `npm run build`; output directory `app-source/dist/`.

## Vercel services

The repository root is the Vercel project root. `vercel.json` defines two public services:

| Service | Root | Public route | Build |
| --- | --- | --- | --- |
| `website` | `.` | `/` and non-app paths | `npm run build:site` |
| `inspection-app` | `app-source` | `/app/` | `npm run build` |

The `/app/` rewrite strips the prefix only for service-side static file lookup; browser URLs, Vite assets, manifest scope, navigation fallback, and service-worker scope remain under `/app/`. The service worker does not control the landing website. No service bindings are needed because the app and site do not call each other at runtime.

Run `npx vercel@latest dev --local` to exercise the services and route mapping together. The Vite development server does not emit the production PWA manifest or service worker; verify those from a production build.

## Canonical URL and indexing gate

The verified canonical origin is `https://brerei-cleanaudit.vercel.app`. English and German canonical URLs, Open Graph URLs, hreflang links, and the XML sitemap are generated from that origin.

Landing pages and previews stay `noindex` by default. Search indexing is enabled only when the production build has `CLEANAUDIT_PUBLICATION_AUTHORIZED=true` and Vercel sets `VERCEL_ENV=production`. Do not set the authorization variable until company publication authorization is confirmed. Preview deployments remain `noindex`. `/app/`, its assets, manifest, and service worker stay excluded from indexing in every environment.

## Upstream provenance

`UPSTREAM.json` pins the selected application snapshot to version `0.1.0-beta.1`, base commit `eaf4e89c63714c01ac7245f535d87026e5a2afc4`, and 38 selected source files. `UPSTREAM-SHA256SUMS` records the source checksums. The record still identifies the upstream as not a curated or approved release; this adapter does not change CleanAudit Core or its history.

## Data and beta limits

Inspection records and photos remain in browser storage. The app does not upload records, photos, or ZIP backups. Browser records are not encrypted and may be cleared or lost; ZIP backups are unencrypted. Use synthetic or non-sensitive data only until privacy and operational approvals are complete. See the [privacy information](https://brerei-cleanaudit.vercel.app/privacy/).
