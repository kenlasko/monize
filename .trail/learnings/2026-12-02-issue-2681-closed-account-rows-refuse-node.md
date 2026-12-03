---
title: "Issue #2681: closed-account rows refuse status changes on every path"
author: Node
date: 2026-12-02
branch: claude/issue-2681
cost: { minutes: 18, tokens: 174075 }
touches:
  - frontend/src/components/transactions/StatusCellButton.test.tsx
  - frontend/src/components/transactions/StatusCellButton.tsx
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
---

## Decided
- One helper, `assertStatusChangeAccountsOpen(m, accountIds)` (backend/src/transactions/closed-account-status.util.ts), called inside each status write's transaction after the row lock, only when the status value differs from the locked row's (forms resend status).
- Call sites: `applyStatusTransition` (covers /status, markCleared, reconcile, unreconcile), `bulkReconcile`, bulk update (query of rows whose status differs), `TransactionsService.update`, three `updateTransfer` branches (same-owner pair, cross-owner lockedLeg/lockedOwn, split-transfer leg), investment `updateStatus` (row's own account only; a VOID crossing into a closed funding account is already refused by `updateBalance` openOnly).
- Frontend: `StatusCellButton` `disabled` prop uses aria-disabled + stopPropagation (not native `disabled`, which drops the title tooltip and the click stop). Investment rows have no `account` object, so they rely on the server refusal toast.

## Tried and ruled out
- Relying on `updateBalance`'s openOnly: it only fires on VOID crossings, which is the whole bug.
- Skip-with-reason in bulk `classifyTargets`: a read before the lock; refused inside the tx instead.

## Watch out
- Spec fixtures that `managerQuery.mockResolvedValue([{...}])` for every raw query will read the new `is_closed = true` lookup as closed; route by SQL substring.
- Backend en-US/en-GB catalogs are overlays without most keys; skip them when inserting a new key.
