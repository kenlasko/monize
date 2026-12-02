---
title: "Investment charges 10/10: running the e2e stack and docs screenshots in the sandbox"
author: Node
date: 2026-12-02
branch: claude/issue-2664
cost: { minutes: 38, tokens: 272107 }
touches:
  - docs/future-plans/investment-charges-tasks.md
  - docs/system-invariants.md
  - e2e/docs-screenshots/investments.spec.ts
  - website/docs/images/investment-dividend-charges.light.png
  - website/docs/images/investment-dividend-charges.png
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/budgets.html
  - website/docs/budgets.md
  - website/docs/categories-and-payees.html
---

## Decided
- Phase 10 (#2664) ships only what has landed: e2e spec `e2e/tests/investment-charges.spec.ts`, docs text, one new screenshot, invariant notes. Phases 6, 8 and 9 were not on main, so the preference, scheduled trades and assistant parts were left out and the invariants stay `partial`.
- Locales needed no work: every key from the merged phases was already translated (checked by diffing en keys against each locale since the spec commit).

## Tried and ruled out
- Local Chromium from `npx playwright install` lacks libglib. `scripts/e2e-playwright.sh` fails with EACCES on `/work/e2e/test-results` under rootless docker. Use the pinned image with `--user 0:0`, `CI=1` and `BASE_URL=http://localhost:3001`.
- `docker compose ... up --build` OOMs the backend `nest build` at the default 2GB heap. An override with `NODE_OPTIONS=--max-old-space-size=4096` fixes it.

## Watch out
- The charges editor renders both a table and a card list, so `getByLabel` and `getByTestId` hit two elements. Use `getByRole('textbox' | 'combobox', { name })`, and scope the totals to `charges-table`.
- Combobox pickers are text inputs with `[data-option-index]` divs, not `role=option`. The Net deposited field is an input, so assert its value.
- Investment transactions update through PATCH, not PUT. The edit dialog is titled "Edit Transaction".
- Spending by Category formats the trading-charges note in whole units, so 5.95 reads `$6`.
- Only Spending by Category discloses trading charges in the UI. The other report components and the gain reports have no note yet, so the docs must not claim one.
- Docs screenshots: `docs:admin`, then `exec -e DEMO_MODE=true backend node dist/database/seed.js`, then capture. The first dark run flaked on first page load and passed on rerun.
