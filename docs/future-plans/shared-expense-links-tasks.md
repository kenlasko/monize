# Shared expense links: task list

> Companion to [`shared-expense-links.md`](./shared-expense-links.md) (the design). Five tasks, one sub-issue and one PR each, in order. Do not start a task whose dependencies are not merged. Mark a task done by checking its box and noting the PR. Tracker: [#3213](https://github.com/kenlasko/monize/issues/3213).

## How to use this list (read first, every session)

- **One task per session and per PR.** Each task names its files. A change outside them is a scope violation: stop and leave a note on the sub-issue.
- Section references ("design 5, D9") point into the design. Find code by symbol, never by line number.
- **The rule that governs every task (D1, D6): a link is a reference.** A task that changes a balance, a category, a split, a report, a budget, a group entry, a group revision or a group activity row because of a link is off the plan. So is one that creates an account or calls anything behind `SharedFinanceDeferredGuard`.
- **Privacy governs every projection (D5).** Nothing about a link goes into `publicSharedEntry`, `shared_activity`, a notification or the group export.
- **Eligibility is written once** (design 5). Linking, both pickers and both creations call it; a second copy in a controller or a component is off the plan.
- **Definition of done for every task**, in addition to its acceptance:
  - `backend/`: `npm run lint && npx tsc --noEmit && npm run typecheck`, `npm run test:changed`, and `npm run build && npm run test:integration`.
  - `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`, `npm run test:changed`, `npm run build`.
  - A migration: `npm run migration:lint:test && npm run migration:lint`, `scripts/verify-schema.sh`, `node scripts/check-migration-prefixes.mjs`.
  - Stage new files before running a guard (`git add -N`).
  - New strings go in the English catalogs first, then `npm run i18n:pseudo`. **Every PR translates its own keys into every locale** as its final commit; CI refuses a PR that does not.
  - A PR that changes what a person can see or do updates `website/docs/` in the same PR, then runs `npm run docs:build && npm run docs:check` in `frontend/`.
  - The PR body follows `.github/pull_request_template.md` and names the invariant IDs it touches.

## Deployment safety

| Class | Meaning |
|---|---|
| **none** | Tests and docs only. |
| **inert** | Real code that changes nothing until someone makes a link. |
| **neutral** | Edits a live path (transaction create, import, bank sync, joint move) without changing what it does for a row that has no link. |
| **visible** | Adds something a person can see and use. |

## Task graph

| ID | Task | Depends on | Deploy class | Issue | Status |
|----|------|-----------|--------------|-------|--------|
| P0 | This plan, merged to `main` | -- | none | -- | [x] |
| L1 | Link storage, API, projections and backup | P0 | inert | #3214 | [x] |
| L2 | Transaction and entry write paths: create with a link, replace, joint move | L1 | neutral | #3215 | [x] |
| L3 | Shared Expenses screens | L2 | visible | #3216 | [ ] |
| L4 | Transactions screens | L3 | visible | #3217 | [ ] |
| L5 | End-to-end tests, screenshots, release note, plan retired to a spec | L4 | none | #3218 | [ ] |

L3 is useful alone: a release cut after it can link, open and unlink from the shared expense. L4 adds the same from the transaction.

## L1: link storage, API, projections and backup

Files:

- `database/migrations/<UTC timestamp>_shared_transaction_links.sql`, `database/schema.sql`
- `backend/src/shared-expenses/shared-transaction-links.ts` (new; pure functions over an `EntityManager`: eligibility, link, unlink, reads), a service, a controller and DTOs beside it, `backend/src/shared-expenses/shared-projection.ts`, `backend/src/shared-expenses/shared-errors.ts`, `backend/src/shared-expenses/shared-expenses.module.ts`, the entry list and detail reads
- `backend/src/transactions/transactions.service.ts` (the register projection only)
- backup and demo: `backend/src/backup/export-table-queries.ts`, `backend/src/backup/backup-format.ts`, `backend/src/backup/restore-plan.ts`, `backend/src/backup/restore-references.ts`, `backend/src/backup/restore-wipe.ts`, `backend/src/backup/shared-backup.ts`, `backend/src/backup/support-backup/support-backup-exclusions.ts`, `backend/src/database/demo-clear.ts`, `frontend/src/lib/restore-labels.ts`
- `backend/test/helpers/rls-catalog.ts`, `backend/test/integration/rls-enforcement.integration.spec.ts`, a new `backend/test/integration/shared-transaction-links.integration.spec.ts`, unit specs
- `docs/system-invariants.md`, the English backend error strings

Work:

- [x] The table, its policy and `ENABLE ROW LEVEL SECURITY` in one migration (design 4). Every statement is a no-op on a second run.
- [x] A cash-direction helper beside `personalEffect` that reads original amounts, so it answers for a draft too. `personalEffect` itself does not change.
- [x] One eligibility function and its SQL twin for the candidate queries. The transaction half extends `linkableTransactionSql` instead of restating it. A spec holds the two to the same answer over one set of fixtures.
- [x] The six routes of design 6. Candidates are filtered, ordered and paged in SQL. Each refusal is a translated message that names the rule and the next step.
- [x] `sharedLink` on register rows and the transaction detail, one query per page; `linkedTransactionCount` on entry lists and the entry detail. Both filter on the reader in the query, not only through RLS.
- [x] Export, restore, wipe, demo reset and support-backup exclusion. On restore the table comes after `transactions` and `shared_entries`.
- [x] SE-013, SE-014 and SE-015 in `docs/system-invariants.md`, each naming its mechanism and test.

Acceptance:

- Every accepted and refused row of design 5 has a test, and a refusal writes nothing.
- Two connections linking one transaction to two entries leave one link; the loser is told which entry holds it.
- Another member, a delegate, a removed member and a joint-account reader see no link, with `RLS_MODE` off and enforced.
- Group activity, revision, notifications and CSV export are identical before and after a link, and so are the account balance and the transaction row.
- A backup round trip restores the link onto the restored group copy, and leaves out a link whose group is not in the backup.

Recommended agent: `model:opus`, `effort:high`.

## L2: transaction and entry write paths

Files: `backend/src/transactions/transactions.service.ts`, `backend/src/transactions/dto/create-transaction.dto.ts`, `backend/src/transactions/joint-register.service.ts`, `backend/src/transactions/joint-move.util.ts`, `backend/src/shared-expenses/shared-entries.service.ts`, `backend/src/shared-expenses/shared-expenses.controller.ts`, `backend/src/shared-expenses/dto/shared-entry.dto.ts`, `backend/src/shared-expenses/shared-transaction-links.ts`, `backend/src/import/import.service.ts`, `backend/src/import/import-context.ts`, `backend/src/import/import-regular-processor.service.ts`, `backend/src/bank-sync/bank-sync-writer.service.ts`, specs and integration specs, the English backend error strings.

Work:

- [x] Transaction creation takes an optional `sharedEntryId`; the link is written by L1's function after the row, its splits and its rules, inside the create's own transaction. A create answered from an existing `externalId` row links nothing. A transfer, a delegate and the joint register refuse the field.
- [x] Entry creation takes an optional `linkTransactionId`, on a create-only DTO, written inside `sharedCommand` so the receipt covers it. Edit and preview do not accept it, and `previewFingerprint` ignores it.
- [x] A replacing import and a replacing bank sync carry the link to the new row, held under the delete's row lock and written after the insert, beside `holdDeliveriesOf` and `carryHeldDeliveries`. The unique index means the old link is gone before the new one is written. Grep for every other caller of those two functions and give it the same treatment.
- [x] `assertNothingLeftBehind` refuses a linked transaction and says to unlink it first.
- [x] A duplicate, a scheduled posting and an undone deletion start without a link: tests, no code expected.

Acceptance:

- A refused link leaves no entry and no transaction, and the account balance has not moved.
- The same operation id twice gives one entry and one link. The same `externalId` twice gives one transaction and one link.
- After a replacing import and a replacing bank sync the link names the new row. When the replace rolls back, it still names the old one.
- Creating without the new fields behaves exactly as before: the existing create, import, bank-sync and joint suites pass unchanged.

Recommended agent: `model:opus`, `effort:high`.

## L3: Shared Expenses screens

Files: `frontend/src/lib/shared-expenses.ts`, `frontend/src/types/shared-expense.ts`, `frontend/src/components/shared-expenses/SharedEntryDetail.tsx`, `frontend/src/components/shared-expenses/SharedEntryTable.tsx`, new components beside them (the linked-transactions section, the transaction picker), `frontend/src/app/shared-expenses/[groupId]/page.tsx`, the message catalogs, tests, `website/docs/shared-expenses.md`.

Work:

- [ ] The **Linked transactions** section in the entry detail: list, open, unlink with confirmation, link through the picker, create.
- [ ] The picker on the candidate endpoint: closest matches first, account and date filters, search, paging, and the date window named in its empty state. It never filters on the client. `SharedTransactionPicker` is not reused and not changed.
- [ ] **Create a transaction** opens the normal transaction form with a `draft` (design 7) and sends `sharedEntryId`. The amount is the reader's own signed amount, never the entry's total.
- [ ] A link marker in the entry table, with an accessible name.
- [ ] `?entry=<id>` opens that entry, and says so when it cannot be opened.
- [ ] The guide explains links: what they do, what they do not change, how to unlink, and that other members cannot see them. The page's opening statement that shared entries stay separate from accounts remains true and stays.

Acceptance:

- Component tests for prefill examples 6 and 8, for the reader who paid nothing (example 7), for each repayment direction, and for a refusal shown in the form with the typed values kept.
- A failed load reads as a failure with a retry, never as "no linked transactions".
- Works with the keyboard and on a phone-sized screen.

Recommended agent: `model:opus`, `effort:medium`.

## L4: Transactions screens

Files: `frontend/src/types/transaction.ts`, a new badge and a new form section under `frontend/src/components/shared-expenses/`, `frontend/src/components/transactions/TransactionRow.tsx`, `frontend/src/components/transactions/variants/MoneyRegisterRow.tsx`, `frontend/src/components/transactions/variants/PebbleRegister.tsx`, `frontend/src/components/transactions/variants/PebbleInspectorDetails.tsx`, `frontend/src/components/transactions/RegisterRowActions.tsx`, `frontend/src/components/transactions/TransactionActionSheet.tsx`, `frontend/src/components/transactions/TransactionList.tsx`, `frontend/src/components/transactions/TransactionForm.tsx`, `frontend/src/components/transactions/variants/TransactionFormMoney.tsx`, `frontend/src/app/transactions/page.tsx`, `frontend/src/app/shared-expenses/from-transaction/[transactionId]/page.tsx`, `frontend/src/components/shared-expenses/SharedEntryEditor.tsx` (the link id on create only), `e2e/tests/shared-expenses-from-transaction.spec.ts`, the message catalogs, tests, `website/docs/transactions.md`, `website/docs/shared-expenses.md`.

Work:

- [ ] The badge wherever `DeliveryStatusBadge` is shown on a register row, so no style is missed. It opens the entry. With `title: null` it says the expense is no longer available.
- [ ] The **Shared expense** section wherever `DeliveryProgress` is shown in a transaction form, under the same conditions (saved, own row, not a delegate).
- [ ] The existing `onShareExpense` prop is passed from the transactions page. Its availability follows design 5, not `canShareBankTransaction`, which hides reconciled rows.
- [ ] The from-transaction page: choose a group and create an entry prefilled by design 7, or pick an existing entry from the candidate endpoint. The `financeDeferred` stub goes; its string stays while other code uses it.
- [ ] An inflow asks what it is: a repayment, income, or a refund of an expense the reader picks (through the editor's existing `refundSource`).
- [ ] The existing Playwright spec that asserts the stub is rewritten for the new page.

Acceptance:

- Component tests for the badge in every register style and the phone layout, and for the section in every form style; both absent for a delegate and for another owner's joint row.
- Prefill tests for example 9, for an amount with more than four decimals (left empty, with the reason), and for each sign.
- The note, tags, category and attachments of the transaction are in neither the prefill nor the request.

Recommended agent: `model:sonnet`, `effort:high`.

## L5: end-to-end tests, screenshots, release note, spec

Files: `e2e/tests/shared-expense-links.spec.ts` (new), `e2e/helpers/shared-expenses.ts`, `e2e/docs-screenshots/shared-expenses.spec.ts`, `e2e/docs-screenshots/transactions.spec.ts`, `website/docs/`, the next unreleased file in `docs/release-notes/`, `docs/specs/`, `docs/future-plans/`.

Work:

- [ ] Playwright, from the shared expense: link an existing transaction, open it, come back, unlink; both records still exist and the account balance never moved.
- [ ] Playwright, from the transaction: create a shared expense, see the badge, open the entry; create a transaction from an entry the reader part-paid.
- [ ] Playwright, with a second member: they see no sign of the link.
- [ ] Screenshots in both themes for the new sections and the picker. Name on the sub-issue any that could not be retaken.
- [ ] The release note, crediting the discussion.
- [ ] The design moves into `docs/specs/` under the same file name, marked shipped, the task list is retired, and section 0 of `docs/specs/shared-expenses-ui-polish.md` gains one line: links shipped, settlement accounts are still deferred.

Acceptance: the whole Playwright suite passes; `doc-paths.spec.ts` and `node scripts/check-docs-manifests.mjs` pass after the move; the tracker can be closed.

Recommended agent: `model:sonnet`, `effort:medium`.
