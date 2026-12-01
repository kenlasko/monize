---
title: "Transaction form fills a payee's last-used category when it has no default (#2615)"
author: Node
date: 2026-11-30
branch: claude/issue-2615
cost: { minutes: 26, tokens: 211533 }
touches:
  - frontend/src/components/transactions/TransactionForm.test.tsx
  - frontend/src/components/transactions/TransactionForm.tsx
  - frontend/src/components/transactions/useLastUsedPayeeCategory.test.ts
  - frontend/src/components/transactions/useLastUsedPayeeCategory.ts
  - frontend/src/lib/payees.test.ts
  - frontend/src/lib/payees.ts
  - website/docs/categories-and-payees.html
  - website/docs/categories-and-payees.md
  - website/docs/search-index.json
  - website/docs/transactions.html
---

## Decided
- One read, `GET /payees/:id/last-used-category` -> `{ categoryId | null }`: the newest (register order, `applyRegisterOrder`) categorized row for the payee that is not void, not a split parent or line, not a transfer leg; scoped by `delegateReadableAccountScope` like `:id/detail`.
- "Previously used" means most recent, as the issue says. Quick Add's history differs on purpose (most frequent of the last 10 unsplit rows, and it prefers history over the default); not unified.
- The form asks only for a new entry (`!transaction`), Transaction mode, a non-joint account, a payee found in the reader's own list with no default, and an empty Category. The reply is adopted only if `getValues('payeeId')` is still that payee and `getValues('categoryId')` is still empty.

## Tried and ruled out
- Filtering `c.category_type != 'transfer'`: dead. The database refuses a Transfer category on an ordinary row (`trg_transactions_category_fits_*`) and a category type change re-checks every holder, so an ordinary row's category always fits.

## Watch out
- `transactions.status` is nullable: write `(t.status IS NULL OR t.status <> 'VOID')`, never `status != 'VOID'`, which drops a NULL-status row.
- The form's async reply must call the latest closure (`resignActiveAmount` reads `watchedAmount`); the hook keeps `adopt` in a ref updated in an effect, the pattern `useTransferFxAutofill` uses.
- The React compiler lint (`react-hooks/immutability`) refuses a callback passed to a hook that reads a `const` declared further down the component; `handlePayeeChange` may do it, a hook argument may not. Declare the hook after `resignActiveAmount`.
- `TransactionForm.test.tsx` mocks `@/lib/payees` wholesale: a new `payeesApi` method needs a stub there or every payee pick throws.
