<p align="center"><img src="app-source/public/cleanaudit.svg" alt="CleanAudit logo" width="112"></p>

<h1 align="center">CleanAudit Web</h1>

<p align="center">
  <a href="https://brerei-cleanaudit.vercel.app/"><strong>Live Demo</strong></a>
  · <a href="README.de.md">Deutsch</a>
  · <a href="https://brerei-nordwest.de/">BREREI NordWest</a>
  · <a href="https://github.com/brerei/Clean-Audit-Web">GitHub repository</a>
</p>

Browser-based quality inspections for commercial cleaning teams. No account or cloud sync; inspection records stay in the browser.

> **Experimental beta:** use synthetic or non-sensitive data only. Browser records are not encrypted and may be lost or accessed by anyone with device/profile access. ZIP backups are unencrypted. Not approved for operational use.

## What it does

- Organize facilities and rooms; run multi-room inspections with ten editable templates.
- Apply weighted 1–10 criteria, critical-defect flags, and Quality Score v2.
- Record defects and photos, track corrective actions, and export PDF or CSV reports.
- Work offline after the first successful load and asset cache; export or restore a ZIP backup.
- Use the inspection app in German, English, Turkish, or Ukrainian.

## Application screenshots

<p align="center">
  <img src="screenshots/app-demo-dashboard-en.png" alt="CleanAudit dashboard showing the synthetic Demo Office inspection and an open corrective action" width="49%">
  <img src="screenshots/app-demo-inspection-en.png" alt="Synthetic multi-room inspection with 1–10 criteria, critical defects, and corrective actions" width="49%">
</p>

Screenshots show synthetic Demo Office records from the deployed beta. The application stores these records locally; it does not send inspections, photos, or backups to Vercel.

## About the developer

CleanAudit — Developed by **BREREI NordWest GmbH**. BREREI works in commercial building and industrial cleaning in Bremen and explores practical digital workflows. [Visit BREREI NordWest](https://brerei-nordwest.de/).

## Source and license

The [GitHub repository](https://github.com/brerei/Clean-Audit-Web) is public. No application license is declared; public visibility is not an MIT license grant.

## Documentation

- [German README](README.de.md)
- [Development, deployment, and provenance notes](docs/development.md)
- [CleanAudit Web 0.1.0-beta.1 release notes](docs/releases/0.1.0-beta.1.md)
- [Privacy and storage limits](https://brerei-cleanaudit.vercel.app/privacy/)
