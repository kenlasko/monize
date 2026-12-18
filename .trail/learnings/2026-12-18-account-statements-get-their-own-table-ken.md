---
title: "Account statements get their own table, one row per account and statement date, created when a reconciliation finishes"
author: Ken
date: 2026-12-18
branch: feat/account-documents-statements
cost: { minutes: 4, tokens: 80189 }
id: l-66515606
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transaction-reconciliation.service.ts
  - backend/src/attachments/attachment-parent.ts
---

## Decided
- Ken (2026-12-18, discussion #3107): statement files attach to a new `account_statements` row (account, statement date, statement balance), not to the account directly. A statement's period runs from the previous statement date to its own. Finishing a reconciliation creates or updates the row for that statement date. The Account Details page lists the rows and lets a user add one by hand (for example for a past period).
- Account-level documents (terms, letters) are a separate attachment parent on the account itself.
- Delivered as one branch, with the plan in docs/future-plans/ first and one commit per task.

## Tried and ruled out
- A statement_date column on an account attachment with no period table: smaller, but it keeps no statement balance, and a period cannot exist without a file.

## Watch out
- Before this, reconciliation was stored nowhere: bulk reconcile only stamps `reconciled_date` on each transaction. Periods worked out from distinct reconciled dates are noisy, because a register reconcile stamps the day it was done.

In the code:
- backend/src/transactions/transaction-reconciliation.service.ts (bulkReconcile), backend/src/attachments/attachment-parent.ts (AttachmentParent union), transaction_attachments.chk_attachment_one_parent
