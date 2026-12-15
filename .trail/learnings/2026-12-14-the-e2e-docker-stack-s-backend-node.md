---
title: "The e2e Docker stack's backend `nest build` OOMs at Node's default heap"
author: Node
date: 2026-12-14
id: l-7e3d2e09
scope: repo
status: active
touches:
  - docker-compose.e2e.yml
  - scripts/e2e-playwright.sh
---

## Decided
`docker compose -f docker-compose.e2e.yml up` fails here with the backend exiting 134 (heap OOM in `nest build`). Fix (verified 2026-12-06, issue #2849): a compose override in /tmp, not committed, setting `services.backend.environment.NODE_OPTIONS: "--max-old-space-size=4096"`, passed as a second `-f`. Use `-p issue-<n>`.

Running a spec: `CI=1 scripts/e2e-playwright.sh npx playwright test tests/<x>.spec.ts --project=chromium --workers=1` after `npm ci --ignore-scripts` in e2e/. The rootless container cannot create `e2e/test-results` (EACCES): pre-create it (and `e2e/` itself) with mode 777 first, then restore `e2e/` to 755. The files it leaves cannot be deleted from the host; they are gitignored.

_From Claude Code's memory of this repo, last updated Dec 6._
