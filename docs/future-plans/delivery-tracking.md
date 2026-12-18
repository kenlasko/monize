# Delivery tracking: plan

Companion files: [`delivery-tracking-tasks.md`](./delivery-tracking-tasks.md)
(the task list) and `docs/specs/delivery-tracking.md`
(the specification every task is held to).

Status: **approved** by the maintainer on 2026-12-15, written against `main` at
`cce1e68e`. **Built** on the `feat/delivery-tracking` branch: tasks S1 to X1 are done and
the translations (T1) remain. The decisions the build added to the
specification are in its section 13.

## 1. Assumptions a fresh session must restate

- Emails arrive only through the Email Receipts mailbox poll
  (`backend/src/email-receipts/poll/email-receipt-poll.service.ts`, every 15
  minutes under a per-mailbox lease) and the archive import. Both store rows in
  `email_receipts` through `insertReceiptRows`; the raw MIME is not kept.
- A transaction carries no "created from an email" column. The receipt link is
  `email_receipts.transaction_id`. The Ref # is `transactions.reference_number`
  and the receipt pipeline writes the order number there.
- `transactions.transaction_date` is a DATE. The time of a status change is the
  email's own date (`original_sent_at ?? received_at`), which is a timestamp.
- A payee's site is `payees.website`; an approved receipt profile maps
  `from_domains` to a `payee_id`.
- Delivery tracking writes no ledger row (INV-DELIVERY-003), so the financial
  contracts do not apply; the tenancy, transaction and i18n rules do.

## 2. Shape of the change

| Layer | What |
|---|---|
| `database/` | one migration: `deliveries`, `delivery_events` (Direct RLS bucket, policy and enable in the file), `email_receipts.delivery_scanned_at` with a partial index on the unscanned rows; `schema.sql` in the same commit, both tables added to its `direct_tables` array. `20261021235339_warranties.sql` is the worked example of the shape |
| `backend/src/deliveries/` | entities; pure units (`delivery-status.ts`, `detect/`, `match/`); `DeliveriesService` (reads and manual override); `DeliveryScanService` (the pass); `DeliveryStatusAiService` (fallback); controller and DTOs |
| `backend/src/email-receipts/poll/` | the poll calls the pass after the receipt pipeline, inside its lease |
| `backend/src/transactions/` | `deliveryStatus` / `deliveryCount` in the register enrichment; a rematch after a create or update commits |
| `backend/src/backup/`, `backend/src/database/` | both tables in `INTENTIONALLY_EXCLUDED_TABLES` (`export-table-queries.ts`) and in `DEMO_CLEAR_EXCLUDED` (`demo-clear.ts`, "cascades from transactions") |
| `frontend/` | `types/delivery.ts`, `lib/deliveries.ts`, `components/deliveries/` (badge, stepper, progress panel, report, widget), wiring in `TransactionRow`, `TransactionForm`, the report registry and the widget registry |
| `docs/`, `website/` | invariants INV-DELIVERY-001 to 005, the user page |

## 3. What to run and what should be observed

Per `AGENTS.md` "Required before you push". The integration suite
(`rls-enforcement`, `backup-restore`, `support-backup`) must classify the two
new tables; a red run that names either table is the expected signal that a
classification is missing, not a flake.

Findings from reading the code that the build should reuse, not rediscover:

- The register's per-row enrichment is `enrichWithInvestmentLinks` in
  `backend/src/transactions/transactions.service.ts`; `warrantyCount` is the
  grouped count to copy for `deliveryStatus` / `deliveryCount`.
- "May a person name this transaction for an email" is already one predicate,
  `loadLinkableTransaction` (`backend/src/email-receipts/pipeline/linkable-transaction.ts`):
  the user's own, not a transfer, not VOID, not an investment row. A manual
  link uses it; the automatic candidates apply the same exclusions.
- The AI fallback follows `EmailReceiptCategoryAiService`
  (`backend/src/email-receipts/ai/email-receipt-category-ai.service.ts`):
  `canAnswerNow`, one bounded `AiService.complete` call, an unusable answer is
  "none", and the poll's budget object is decremented by the caller.
- Deleting a stored email goes through `deleteLockedReceipt`
  (`backend/src/email-receipts/receipts/receipt-disposal.ts`): the unmatched
  event of that email is deleted there, in the same transaction.
- The poll's per-receipt loop (`processOne`) logs and continues on a failure;
  the delivery pass does the same per email.

## 4. Risks

- **False positives** from marketing mail. Held by phrase rules (never the bare
  words "shipping" or "delivery"), the unmatched list being opt-in to look at,
  and the AI being asked only with a basis.
- **Ambiguous payee matches** (two orders at one shop a day apart). Held by
  the "singling out" table: the pass refuses rather than guesses.
- **The transaction form's size.** The stepper is one self-contained
  component inserted at the top; the form gains no state of its own.
