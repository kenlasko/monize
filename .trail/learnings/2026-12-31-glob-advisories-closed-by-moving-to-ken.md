---
title: "Glob advisories closed by moving to glob 15, with minimatch raised alongside because our own override held it back"
author: Ken
date: 2026-12-31
branch: fix/glob-15-advisories
cost: { minutes: 18, tokens: 88499 }
id: l-cab37357
scope: repo
status: active
src: agent
touches:
  - backend/package.json
  - desktop/package.json
---

## Decided
- Went to glob 15, not the 14.0.9 legacy line. One advisory (includeChildMatches) has no 14.x fix, and a newer one (GHSA-w4g8-mp59-hhc3, fixed in 15.0.14) had been published but had no Dependabot alert yet, so stopping at the version the alerts named would have reopened the alert.
- Desktop now has one version-scoped override in place of four per-parent ones. The per-parent list missed the copy under @electron/asar 4. The old glob 7 copies used by the packaging tools stay: these advisories start at 9.2 or later, and rimraf needs glob 7's callback API.

In the code: backend/package.json `"glob": "^15.0.20"`, `"minimatch": "^11.0.31"`; desktop/package.json `"glob@>=10": "^15.0.20"`, `"minimatch@>=7": "^11.0.31"`.

## Tried and ruled out
- Raising only the glob override. npm kept minimatch 11.0.25 without any warning, although glob 15.0.20 asks for ^11.0.31, because an override replaces the range a dependent asks for. Raise the minimatch floor whenever glob moves.

## Watch out
- glob 15 removes the stream API and changes what a trailing `/**` matches. No consumer here uses streams, and the entity, i18n and guard-spec patterns match the same files as under 14.0.6; an asar packed under each version was byte-identical, symlinks included.
- Check the GitHub advisory list for the package (`gh api 'advisories?ecosystem=npm&affects=glob'`), not only the open alerts, before picking the floor.
- desktop/node_modules can be a root-owned Docker mount point. Regenerate the lockfile and run the desktop tests in a scratch copy of the whole repo; its specs read backend, frontend and website files.
