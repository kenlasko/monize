---
title: "Transactions account widget: Reconcile icon beside Edit"
author: Node
date: 2026-12-11
branch: claude/issue-2987
cost: { minutes: 12, tokens: 75280 }
touches:
  - frontend/src/components/transactions/AccountIdentity.tsx
  - frontend/src/components/transactions/AccountInfoBar.test.tsx
  - frontend/src/components/transactions/AccountInfoBar.tsx
  - frontend/src/components/transactions/AccountInfoWidget.test.tsx
  - frontend/src/components/transactions/AccountInfoWidget.tsx
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
---

## Decided
- The Reconcile icon (ActionIcon name="reconcile", the Accounts page's CheckCircleIcon) sits right of the Edit pencil in AccountInfoWidget and AccountInfoBar (the floating bar is AccountInfoBar `floating`, so it gets it too). Desktop-only in the bar, like Details/Edit.
- Visibility follows the Accounts page row action: hidden for closed, joint, and INVESTMENT_BROKERAGE (no cash ledger). One helper, `accountWidgetReconcileTargetId` in AccountIdentity.tsx, built on `reconcileLedgerOf` from AccountRow.tsx.
- Navigates with router.push(`/reconcile?accountId=<id>`), the same URL AccountList uses.

## Tried and ruled out
- `npm run test:changed` did not finish within 25 min on the slow worker; running the touched specs plus src/test/ui-conventions.test.ts, messages.parity.test.ts and `vitest run guard` covers the same guards.

## Watch out
- The worktree had no node_modules; `npm ci --ignore-scripts` in frontend/ was needed before vitest would load.
- `npm run type-check` aborts on heap here; `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` works.
- Docs screenshots of the account panel/bars were not regenerated in this change.
