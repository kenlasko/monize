---
title: "Running one e2e spec locally: backend heap override and rootless docker uid"
author: Node
date: 2026-12-03
branch: claude/issue-2736
cost: { minutes: 17, tokens: 53005 }
touches:
  - e2e/tests/investment-charges.spec.ts
  - scripts/e2e-playwright.sh
  - docker-compose.e2e.yml
---

## Decided
- investment-charges.spec.ts failed on main's c11471db4 (Fee/Tax pills dropped under the symbol in Normal view, the Fees/Taxes column shows the sum); the spec now asserts the column's sum, the lines are checked through the API.

## Tried and ruled out
- scripts/e2e-playwright.sh as is: its `--user $(id -u):$(id -g)` cannot write e2e/test-results under rootless docker (EACCES). Run the same image with `docker run --rm --init --ipc=host --network host -e HOME=/tmp -e CI=1 -v "$PWD":/work -w /work/e2e <IMAGE> npx playwright test <spec> --project=chromium` and no --user.

## Watch out
- The e2e backend's `nest build` dies with exit 134 (V8 heap at 2 GB). A throwaway compose override setting backend `NODE_OPTIONS=--max-old-space-size=4096` (passed with a second -f, never committed) lets `docker compose -p issue-N -f docker-compose.e2e.yml -f override.yml up -d --wait` come up in about 5 minutes.
- The first test on a fresh stack can hit the 60s test timeout while next dev compiles pages; re-run it warm before believing a timeout.
- CI's log excerpt may show only the "N failed" summary; reproduce locally to see the assertion.
