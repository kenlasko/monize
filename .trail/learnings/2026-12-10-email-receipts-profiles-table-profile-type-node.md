---
title: "Email Receipts profiles table: profile type in its own Type column"
author: Node
date: 2026-12-10
branch: claude/issue-2971
cost: { minutes: 6, tokens: 45548 }
touches:
  - frontend/src/components/email-receipts/ParsersSection.test.tsx
  - frontend/src/components/email-receipts/ParsersSection.tsx
  - frontend/src/i18n/messages/de/emailReceipts.json
  - frontend/src/i18n/messages/en/emailReceipts.json
  - frontend/src/i18n/messages/es/emailReceipts.json
  - frontend/src/i18n/messages/fr/emailReceipts.json
  - frontend/src/i18n/messages/hi/emailReceipts.json
  - frontend/src/i18n/messages/id/emailReceipts.json
  - frontend/src/i18n/messages/it/emailReceipts.json
  - frontend/src/i18n/messages/ja/emailReceipts.json
---

## Decided
The profile type moved out of the Status pills in ParsersSection.tsx into a Type column between Status and Payee. Trade profiles show "Brokerage Trade" and every other profile shows "Order Receipt". Profiles that ignore or delete their emails count as Order Receipt, and their discard pills stay under Status. i18n keys: columns.type, kindTrade (value changed), kindOrder, translated in all 19 locales plus the regenerated xx pseudo-locale.

## Tried and ruled out
Nothing was ruled out. A worktree has no frontend/node_modules, so vitest fails with MODULE_NOT_FOUND from vitest.config.ts until `npm ci --ignore-scripts` is run in frontend/ (about 30s).

## Watch out
`npx tsc --noEmit` aborts out of memory without NODE_OPTIONS=--max-old-space-size=4096. The i18n pseudo-locale must be regenerated (`npm run i18n:pseudo`) and checked with `npm run i18n:check`.
