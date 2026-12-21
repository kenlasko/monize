---
title: "A frontend test that fails to resolve an import such as lucide-static means node_modules is behind the lockfile, not a broken test"
author: Ken
date: 2026-12-21
branch: feat/getting-the-most-interactive
cost: { minutes: 12, tokens: 129527 }
id: l-59d85c0d
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/tours/anchors.ts
  - frontend/src/lib/tours/definitions/getting-the-most.ts
  - frontend/package.json
  - frontend/package-lock.json
  - frontend/src/lib/tours/definitions/getting-the-most.test.ts
---

## Decided
Vitest failed before running any test with `Failed to resolve import "lucide-static/icon-nodes.json" from "src/lib/icons/icon-set.ts"`. The package is declared in frontend/package.json and the lockfile, but the local node_modules predated it. `npm ci` in frontend/ fixed it without changing the lockfile; the test change made at the same time was not the cause.

## Watch out
After pulling a main that changed frontend/package-lock.json, run `npm ci` before reading any "cannot resolve" failure as a code problem.

In the code: frontend/package.json ("lucide-static"); fix with `npm ci --no-audit --no-fund` in frontend/.
