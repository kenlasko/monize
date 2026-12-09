---
title: "Moving an own transaction into a joint account (#2954): delete-and-create in one system transaction"
author: Node
date: 2026-12-09
branch: claude/issue-2954
cost: { minutes: 30, tokens: 95234 }
touches:
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
  - backend/src/i18n/locales/ko/errors.json
  - backend/src/i18n/locales/nl/errors.json
  - backend/src/i18n/locales/pl/errors.json
---

## Decided
- Maintainer chose: support the move; refuse (never drop) what cannot travel; mark the original superseded (not a deletion); new id is fine.
- PATCH /transactions/:id on an OWN row whose accountId is one of the caller's joint accounts routes to JointRegisterService.moveIntoJoint: one withSystemContext transaction, TransactionsService.remove as the grantee then createWithOutcome as the owner (joint create options, beforeWrite grant recheck), then markSuperseded.
- Refusals live in joint-move.util.ts assertNothingLeftBehind, read under the original's row lock: tags, attachments, warranty, scheduled_transaction_postings claim, open ai_review_requests, email_receipts link, shared_ledger_links. A bank_sync_imported_transactions key is NOT refused: SET NULL keeps the key so the next sync does not re-import.
- createWithOutcome gained deferDerivedRecompute (accounts, securities, settledScheduleIds); dispatchDeferredRecompute reprices settled schedules. The owner side dispatches under withSystemContext; failures after commit are logged, not rethrown.

## Tried and ruled out
- Changing user_id in place: riskier under RLS than a new row.
- Clearing payee/category in the form on account change: the Combobox keeps showing the old label (its programmatic clear only fires when the label is in options), so the user would save without a value they can still see. A submit-time check is used instead.

## Watch out
- Lock order inside the move: owner category advisory lock, the original's row lock, then lockAccountsForBalanceWrite on both accounts. Without the account lock, two grantees moving into each other's joint accounts deadlock.
- The form test fixture's joint account must carry the OWNER's userId; with the caller's id, the move check (transaction.userId !== selectedAccount.userId) never fires.
- Payee id and name must travel as a pair, or the caller's payee text sits beside the owner's payee id.
