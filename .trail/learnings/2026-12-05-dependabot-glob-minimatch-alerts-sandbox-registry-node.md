---
title: "Dependabot glob/minimatch alerts: sandbox registry is stale, glob 7 copies in desktop"
author: Node
date: 2026-12-05
branch: claude/issue-2814
cost: { minutes: 1, tokens: 55023 }
touches:
  - backend/package-lock.json
  - backend/package.json
  - desktop/package.json
  - desktop/package-lock.json
  - package.json
---

## Decided
- Backend minimatch alert (GHSA-3924-r96c-gp9w) fixed by editing backend/package-lock.json by hand to 11.0.10 (version, resolved, integrity copied from desktop/package-lock.json, same dependencies) and raising the override floor to ^11.0.10 in backend and desktop package.json.

## Tried and ruled out
- `npm update minimatch --package-lock-only` fails with ETARGET in the agent sandbox: its npm registry does not serve minimatch 11.x or glob 14.0.6. Do not expect npm to regenerate lockfiles there; copy entries from a lockfile that already has the version.
- Desktop glob alert (<= 14.0.5): all glob 14.x copies are already 14.0.6. What remains are four glob 7.2.3 copies (@electron/universal, app-builder-lib, electron-winstaller, rimraf@3), dev-only packaging tools. Forcing them to glob 14 would likely break rimraf@3's callback API; left open pending a maintainer decision.

## Watch out
- The alert range "<= 14.0.5" includes old major versions such as 7.x, so an alert can stay open even when every 14.x copy is patched.
