---
title: A release is out only once its tag exists; release notes on main come before the release
author: Ken
date: 2026-11-30
branch: claude/quick-add-tour-1-22
cost: { minutes: 1, tokens: 9323 }
id: l-db3c2fa9
scope: repo
status: active
replaces: l-c4e1a8
src: agent
touches:
  - frontend/src/lib/tours/definitions/quick-add.ts
---

## Decided
- The Quick Add tour ships with 1.22, the same release as Quick Add itself. The earlier call to move it to 1.23 was wrong: 1.22.0 had not been released. Ken corrected it.

## Watch out
- `docs/release-notes/<version>.md` on main is written *before* a release is cut (CI uses it as the GitHub Release body), so its existence does not mean that version is out. Check for the tag (`git tag -l 'v1.22.0'`, `gh release view v1.22.0`) before deciding a release has shipped.
- A tour's `version` is still the minor line it first ships in. Bump it only when that line's tag exists.

In the code: `QUICK_ADD_MINOR` in frontend/src/lib/tours/definitions/quick-add.ts is '1.22'.
