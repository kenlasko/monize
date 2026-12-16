---
title: "Desktop semver 7.7.x copies are pinned by tilde ranges, so they need an override"
author: Node
date: 2026-12-16
branch: claude/issue-3090
cost: { minutes: 2, tokens: 49782 }
id: l-32675761
scope: repo
status: active
src: agent
touches:
  - desktop/package-lock.json
  - desktop/package.json
  - backend/src/common/image-digest-pin.guard.spec.ts
  - docs/container-images.md
---

## Decided
- The alert-160 semver copies (7.7.4 under app-builder-lib and electron-updater) are held back by upstream `~7.7.3` ranges; an override moves them to 7.8.6 and the lockfile entries were edited by hand.
- A CI failure on an unrelated PR was a digest pinned in the workflows with no documented row; fixed by adding the row, because the guard fails with "pinned digests have no row" and weakening it is not allowed.

## Tried and ruled out
- Plain lockfile bump: the tilde range blocks 7.8.6. `npm ls --offline` prints an empty tree here, so it can't verify anything.

## Watch out
- In the code: desktop/package.json override `"semver@~7.7.3": "^7.8.6"`; lockfile entries copied from existing 7.8.6 entries (sandbox registry is stale).
- In the code: backend/src/common/image-digest-pin.guard.spec.ts requires every `@sha256:` in workflows, scripts, Dockerfiles and the e2e compose file to have a row in docs/container-images.md "Pinned images" (image, tag, digest, used in). Main can carry this gap, so a dependency-only PR fails it otherwise.
