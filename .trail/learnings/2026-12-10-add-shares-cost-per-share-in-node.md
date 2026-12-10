---
title: "Add Shares cost per share in the transaction form (#2965)"
author: Node
date: 2026-12-10
branch: claude/issue-2965
cost: { minutes: 11, tokens: 64427 }
touches:
  - frontend/src/components/investments/InvestmentTransactionForm.test.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/en/investments.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/id/investments.json
  - frontend/src/i18n/messages/it/investments.json
  - frontend/src/i18n/messages/ja/investments.json
---

## Decided
- Cost field sits beside quantity for ADD_SHARES only; payload sends price only when > 0, REMOVE_SHARES never sends one. Help text is a separate <p> because NumericInput has no helpText prop.
- Two keys (transactionForm.costPerShareOptional / costPerShareHelp) added to every locale by script inserting after pricePerShare, then i18n:pseudo.

## Tried and ruled out
- helpText prop on NumericInput: does not exist.

## Watch out
- A fresh worktree has no node_modules: run `npm ci --ignore-scripts` in frontend/ before vitest or docs:build.
- Price inputs render with six decimals (12.500000) in tests.
- Full `npm run lint` can OOM; lint the changed files only.
- After editing website/docs/*.md run `npm run docs:build` and commit the html and search-index.json.
