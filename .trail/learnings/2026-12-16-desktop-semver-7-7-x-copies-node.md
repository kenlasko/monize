---
title: "Desktop semver 7.7.x copies are pinned by tilde ranges, so they need an override"
author: Node
date: 2026-12-16
branch: claude/issue-3090
cost: { minutes: 1, tokens: 48813 }
id: l-32675761
scope: repo
status: active
src: agent
touches:
  - desktop/package-lock.json
  - desktop/package.json
---

## Decided
- The alert-160 semver copies (7.7.4 under app-builder-lib and electron-updater) are held back by upstream `~7.7.3` ranges; an override moves them to 7.8.6 and the lockfile entries were edited by hand.

## Tried and ruled out
- Plain lockfile bump: the tilde range blocks 7.8.6. `npm ls --offline` prints an empty tree here, so it can't verify anything.

## Watch out
- In the code: desktop/package.json override `"semver@~7.7.3": "^7.8.6"`; lockfile entries copied from existing 7.8.6 entries (sandbox registry is stale).
