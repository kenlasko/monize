---
title: "Account statements get their own table, one row per account and statement date, created when a reconciliation finishes"
author: Ken
date: 2026-12-18
branch: feat/account-documents-statements
cost: { minutes: 161, tokens: 390540 }
id: l-66515606
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transaction-reconciliation.service.ts
  - backend/src/attachments/attachment-parent.ts
  - backend/src/accounts/account-statement-write.spec.ts
  - backend/src/accounts/account-statement-write.ts
  - backend/src/accounts/account-statements.service.spec.ts
  - backend/src/accounts/account-statements.service.ts
  - backend/src/accounts/accounts.service.spec.ts
  - backend/src/accounts/accounts.service.ts
  - backend/src/common/db/locks.spec.ts
  - backend/src/common/db/locks.ts
---

## Decided
- Ken (2026-12-18, discussion #3107): statement files attach to a new `account_statements` row (account, statement date, statement balance), not to the account directly. A statement's period runs from the previous statement date to its own. Finishing a reconciliation creates or updates the row for that statement date. The Account Details page lists the rows and lets a user add one by hand (for example for a past period).
- Account-level documents (terms, letters) are a separate attachment parent on the account itself.
- Delivered as one branch, with the plan in docs/future-plans/ first and one commit per task.
- bulkReconcile records the statement in its own transaction. It takes the account row FOR KEY SHARE (owner-scoped) as its FIRST statement, before it row-locks the transactions. A key-share lock is compatible with the plain `UPDATE accounts SET current_balance` that transaction edits do after locking their transaction row (FOR NO KEY UPDATE). It also still conflicts with the FOR UPDATE every statement route and account-document upload takes, so statement writers stay serialized.
- Statement routes (get-or-create, patch, delete) and account-document uploads lock the account FOR UPDATE. The patch date-collision pre-check relies on that.
- A statement balance goes through assertAmountPrecision like every account-currency amount (INV-MONEY-001). The first design said "round" and was wrong. currency_min_decimal_places_in_use counts account_statements.statement_balance, and an account currency change is refused while any statement has a balance.

## Tried and ruled out
- A statement_date column on an account attachment with no period table: smaller, but it keeps no statement balance, and a period cannot exist without a file.
- Account FOR UPDATE after the transaction rows (the first version): it inverts the order bank sync uses (account FOR UPDATE, then transactions).
- Account FOR UPDATE before the transaction rows: it deadlocks with TransactionsService.update/updateStatus/remove, which lock the transaction and then UPDATE the account. An independent review caught this, and a two-connection integration case proves the fix.

## Watch out
- Before this, reconciliation was stored nowhere: bulk reconcile only stamps `reconciled_date` on each transaction. Periods worked out from distinct reconciled dates are noisy, because a register reconcile stamps the day it was done.

In the code:
- backend/src/transactions/transaction-reconciliation.service.ts (bulkReconcile), backend/src/attachments/attachment-parent.ts (AttachmentParent union), transaction_attachments.chk_attachment_one_parent
- The codebase has both orders: bank sync, import and recalculation go account then transactions; edits go transaction then account. The joint-register move and a rule run's structural action lock a transaction and then the account FOR UPDATE. They can still deadlock with bulkReconcile, as they already can with bank sync. No order inside bulkReconcile avoids that.

- backend/src/accounts/account-statement-write.ts (lockStatementAccount "update" | "keyShare"), backend/src/common/db/locks.ts (lockAccountRowKeyShare), backend/src/transactions/transaction-reconciliation.service.ts bulkReconcile
- backend/test/integration/account-statements.integration.spec.ts (two-connection case), docs/concurrency-and-idempotency.md lock-site row, INV-STATEMENT-001
