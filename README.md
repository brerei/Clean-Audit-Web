# CleanAudit Web

Static, Vercel-compatible distribution of CleanAudit. Astro serves the bilingual public site; the version-pinned React/Vite application is built separately and served at `/app/`. No application backend, account service, cloud sync, analytics, or runtime API.

> **Experimental beta:** use synthetic or non-sensitive data only. Browser data can be cleared or accessed by anyone with device/profile access. ZIP backups are unencrypted.

## Independent build

Use Node.js 22.23.4 (Node 22) and npm:

```sh
npm ci
npm ci --include=dev --prefix app-source
npm run check
npm run preview
```

`npm run check` runs TypeScript, ESLint, unit tests, and production builds. `npm run preview` serves the combined static output; `npm run dev` serves only the Astro site. Production files are written to `dist/`.

The app and site build from this repository alone. `UPSTREAM.json` pins the selected CleanAudit snapshot to version `0.1.0-beta.1` and base commit `eaf4e89c63714c01ac7245f535d87026e5a2afc4`; `UPSTREAM-SHA256SUMS` records the selected source checksums. The snapshot is not a curated or approved upstream release.

## Vercel import

- Git repository: `brerei/Clean-Audit-Web`; branch: `main`
- Root directory: `.`
- Framework preset: **Other**
- Install command: `npm ci && npm ci --include=dev --prefix app-source`
- Build command: `npm run build`
- Output directory: `dist`
- Node.js: 22.x, at least 22.23.4

These settings are also in `vercel.json`. Production builds require `PUBLIC_SITE_ORIGIN` to be set to the verified canonical origin. Landing-page indexing remains disabled unless the production build also receives `CLEANAUDIT_PUBLICATION_AUTHORIZED=true`; set it only after publication approval. Preview deployments and `/app/` remain `noindex`.

The proposed source-code link is intentionally absent from the site while this repository is private and no public source release is authorized.

## Application and privacy

The app retains object/room management, ten editable templates, four languages, weighted Quality Score v2, multi-room inspections, defects, critical flags, photos, corrective actions, PDF/CSV export, offline operation, and ZIP backup/restore. Data and generated reports stay in the browser; the app does not upload records, photos, or backups. The static host still receives normal page requests and may process connection metadata.

The **Demo Office** sample is opt-in and additive: it adds a fictional site, two rooms, a sample inspection, and an open corrective action without replacing existing records. It contains no sample photo. Test photo handling only with synthetic images. Browser storage may be lost; backups may be accessed by anyone who obtains the unencrypted file.

The app service worker, manifest, navigation fallback, assets, and PDF font are scoped to `/app/`. Application routes are excluded from indexing. Landing pages include English and German versions, documentation, a template library, developer attribution, privacy information, and draft legal information.

No promotional link is injected into generated reports. Template thresholds are examples, not standards or certification criteria.

## Upstream and third-party notices

`UPSTREAM.json` and `UPSTREAM-SHA256SUMS` record the exact input snapshot and checksums. The repository excludes private Git history, credentials, internal release documents, pilot records, and generated build/test artifacts. `THIRD_PARTY_NOTICES.md` and `app-source/THIRD_PARTY_NOTICES.md` preserve adapter, dependency, and font notices.

The local preview screenshots are in `screenshots/desktop-full-page.png` and `screenshots/mobile-viewport.png`; they are not included in the Vercel output.
