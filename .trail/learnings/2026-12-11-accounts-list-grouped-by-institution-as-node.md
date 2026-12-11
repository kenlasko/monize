---
title: Accounts list grouped by institution as well as type (issue 2984)
author: Node
date: 2026-12-11
branch: claude/issue-2984
cost: { minutes: 33, tokens: 132455 }
touches:
  - website/docs/images/accounts-list.light.png
  - website/docs/images/accounts-list.png
  - frontend/src/i18n/messages/de/accounts.json
  - frontend/src/i18n/messages/es/accounts.json
  - frontend/src/i18n/messages/fr/accounts.json
  - frontend/src/i18n/messages/hi/accounts.json
  - frontend/src/i18n/messages/id/accounts.json
  - frontend/src/i18n/messages/it/accounts.json
  - frontend/src/i18n/messages/ja/accounts.json
  - frontend/src/i18n/messages/ko/accounts.json
---

## Decided
- Grouping is a view setting, not a filter: `accounts.groupBy` in localStorage via useLocalStorage, normalized (unknown value -> 'type'), not reset by Clear, no chip.
- Switch uses SEGMENTED_GROUP_CLASS + segmentClass (not the toolbar w-full variant) so it shares the density row; the DensityToggleBar on the Accounts list was replaced by an inline bar with the switch left and DensityToggle right.
- Institution group keys are `institution:<id>` / `institution:none`, sharing the existing collapsedGroups set without clashing with type keys; an institutionId not in the reader's institutions (joint account owner's) goes to No Institution.
- Grouping helpers live in components/accounts/account-grouping.ts because AccountList.tsx is already over 1200 lines.

## Tried and ruled out
- Building both e2e images in one `docker compose build`: buildkit died (rpc EOF); building frontend then backend separately worked.

## Watch out
- Fresh worktree: frontend needs `npm ci`; `npm run type-check` OOMs at default heap, use NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit.
- Docs screenshot recipe that worked: override `ports: !reset []`, frontend DISABLE_HTTPS_HEADERS=true, Playwright image must match e2e lock (v1.65.1-noble), node TCP proxy 127.0.0.1:3001 -> frontend:3000 in the same container, run --project=admin, then backend `node dist/database/seed.js` with DEMO_MODE=true, then `-g <shot>`.
- Local `main` ref is stale in worktrees; diff against the merge-base commit, not `main`.
