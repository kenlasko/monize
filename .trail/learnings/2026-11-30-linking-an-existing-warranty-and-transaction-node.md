---
title: Linking an existing warranty and transaction from either side (issue 2595)
author: Node
date: 2026-11-30
branch: claude/issue-2595
cost: { minutes: 53, tokens: 359577 }
touches:
  - e2e/docs-screenshots/warranties.spec.ts
  - "frontend/src/app/warranties/[id]/page.test.tsx"
  - frontend/src/components/warranties/WarrantyLinkTransactionDialog.test.tsx
  - frontend/src/components/warranties/WarrantyLinkTransactionDialog.tsx
  - website/docs/images/warranties-detail.light.png
  - website/docs/images/warranties-detail.png
  - website/docs/images/warranties-link-transaction.light.png
  - website/docs/images/warranties-link-transaction.png
  - website/docs/images/warranties-transaction-form.light.png
  - website/docs/images/warranties-transaction-form.png
---

## Decided
- Backend already accepted `transactionId` on PATCH /warranties/:id (assertOwnedTransaction refuses foreign rows and split lines inside the write), so the issue was frontend-only.
- Warranty page: Link Transaction / Change / Unlink in WarrantyDetailCard, picker in WarrantyLinkTransactionDialog (receipt matcher window -3/+14 days, API_MAX_PAGE_LIMIT page, sorted nearest the purchase date). Unlink sends `transactionId: null` after a ConfirmDialog.
- Transaction form: Link Existing in TransactionWarrantiesLine via TransactionLinkWarrantyDialog; a warranty linked elsewhere moves only after a confirm.
- One predicate for both sides: `isLinkablePurchase` in lib/warranties.ts (own row, parent row, not transfer, not void).
- Link Existing is offered only when the host passes `onWarrantyLinked` (transactions page reloads the register badge; warranty page reloads), so no host shows a stale count.

## Tried and ruled out
- Reusing SharedTransactionPicker: it drops reconciled rows (most old purchases) and its copy says "expenses".
- Reusing ReceiptTransactionPicker: its copy lives in the emailReceipts namespace.
- A week-before/month-after window sorted newest first: on the demo ledger the purchase sat past the visible list; the docs screenshot exposed it.

## Watch out
- A raw `{row.description}` render fails src/test/linkified-description.guard.test.ts; use LinkifiedText.
- Resetting useAuthStore in afterEach while a dialog is mounted raises an act() warning; call cleanup() first.
- Docs screenshots: the stack recipe in website/README.md worked as-is with NODE_OPTIONS=3072 on the backend override and Playwright in mcr.microsoft.com/playwright:v1.65.1-noble; `up -d --build --wait frontend` before retaking after a frontend change, and take the stack down before running unit tests.
