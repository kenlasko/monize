---
title: "Desktop tar advisories: a global override to tar 8, safe only because node-gyp never runs"
author: Node
date: 2026-12-03
branch: claude/issue-2725
cost: { minutes: 3, tokens: 77142 }
touches:
  - desktop/package-lock.json
  - desktop/package.json
  - desktop/electron-builder.yml
---

## Decided
- Dependabot #149/#150/#151 (GHSA-25mm-r35j-6hgm, GHSA-98v3-7xjr-fg83, GHSA-6wwr-g865-f46r) cover every tar from 7.5.22 below 8.0.0, and the only fix is 8.0.0. In desktop, tar comes only from electron-builder: app-builder-lib and node-gyp (under @electron/rebuild). Both still declare ^7.5.7, so `npm update` cannot fix it. The fix is the desktop override `"tar": "^8.1.0"`.
- tar 8 is a rewrite. It needs Node 22 or later, has no callbacks, uses web streams, has no dependencies, and drops the subpath exports. app-builder-lib calls `extract({ file, cwd, strip: 1 })` and `create({ file, portable, cwd, prefix }, [dir])`, and both work unchanged. Checked by running `archive.js`'s `tar()` and a toolset download (7zip-linux-x64.tar.gz) under 8.1.0.

## Tried and ruled out
- A scoped override only for app-builder-lib. That leaves node-gyp's copy on 7.5.x, so the alert stays open.

## Watch out
- node-gyp's `install.js` pipes a download into `tar.extract({...})` as a Node stream. Under tar 8 that path breaks. It is dormant only because `desktop/electron-builder.yml` sets `npmRebuild: false`. If native rebuilds are ever turned on, revisit this override first.
- When app-builder-lib and node-gyp declare tar ^8 themselves, drop the override.
