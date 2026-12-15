---
title: A fresh frontend/ worktree has no node_modules (npm ci --ignore-scripts first)
author: Node
date: 2026-12-14
id: l-76fd4553
scope: repo
status: active
touches:
  - frontend/src/components/reports/AccountBalancesReport.test.tsx
---

## Decided
A fresh worktree has no `frontend/node_modules`, so even `npx eslint` fails with `ERR_MODULE_NOT_FOUND` for `eslint-config-next` until `npm ci --ignore-scripts` runs in `frontend/` (took ~27s, registry reachable).

Separately, `frontend/src/components/reports/AccountBalancesReport.test.tsx` ("asks the server for today's balances...") fails under the sandbox's local EDT clock because it computes "today" as a UTC date to assert against, while the component/test harness read local time — same root cause as the backend's documented TZ issue (backend-test-changed-needs-utc). Re-running with `TZ=UTC npx vitest run ...` passes clean. CI runs in UTC so this does not show up there.

**Why:** `npm run test:changed` reported 1 failure that looked like a regression from an unrelated dashboard-widget change; it was the clock, not the change.

## Watch out
before reading any frontend `test:changed`/vitest failure as caused by your change, re-run the single failing file with `TZ=UTC` prefixed. If it passes, it's this sandbox-clock artifact, not a real regression.

Also: `npm run type-check` in `frontend/` OOMs with the default heap here (same as the backend, backend-tsc-noemit-needs-heap-flag); prefix `NODE_OPTIONS="--max-old-space-size=4096"`. A frontend test:changed that touches i18n catalogs runs ~850 files and takes ~22 min.
…

_From Claude Code's memory of this repo, last updated Oct 25._
