# Account documents and statements: task list

> Companion to [`account-documents.md`](./account-documents.md) (the design). Tasks run in order on one branch, `feat/account-documents-statements`, one commit each. Mark a task done by checking its box and noting the commit.

## How to use this list (read first, every session)

- **One task per commit.** Each task lists its files. Touching files outside its scope is a scope violation: stop and leave a note instead.
- Section references ("design 3, D4") point into the design. Re-locate code by symbol, never by line.
- **Definition of done for every task**, in addition to the task's own acceptance:
  - `backend/`: `npm run lint && npx tsc --noEmit && npm run typecheck`, `npm run test:changed`; `npm run migration:lint:test && npm run migration:lint` when a migration changed; `npm run build && npm run test:integration` when a query, an entity or a migration changed.
  - `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`, `npm run test:changed`.
  - Stage new files before running a guard (`git add -N`).
  - New user-facing strings go in the English catalogs only, followed by `npm run i18n:pseudo`. The all-locale pass is Q1.

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| P0 | This plan and the design | -- | [x] |
| B1 | Schema: migration + `schema.sql` (`account_statements` with direct RLS, two attachment parent columns, widened check, partial indexes); `AccountStatement` entity; `TransactionAttachment` columns; backup export, restore plan, restore references, restore wipe, support backup refs and rules; demo-clear | P0 | [x] d6ab9ec84 |
| B2 | Attachment parents `account` and `account-statement`: `attachment-parent.ts` switches; `lockAccountRow` / `lockAccountStatementRow` in `locks.ts`; `lockAttachmentParent`, caps (D9) and their messages; the four attachment routes; unit specs | B1 | [x] 796c57a5c |
| B3 | Statements: `AccountStatementsService` + controller (list with `periodStart`, get-or-create, patch, delete); DTOs; `bulkReconcile` upsert with optional `statementBalance` (D4); integration specs (design 8); INV-STATEMENT-001 and the INV-WTY-003 update in `docs/system-invariants.md` | B2 | [x] 8e4a38e66 |
| F1 | Frontend parents: types, `attachmentParentPath`, `AttachmentsSection` for `accountId` / `accountStatementId`; account form (edit shows saved documents, create stages); `AccountDocumentsSection` on Account Details | B2 | [x] 59f57e781 |
| F2 | `accountStatementsApi` + types; `AccountStatementsSection` on Account Details (table, add, edit, delete, expand to files) | B3, F1 | [x] dbd0fd7a4 |
| F3 | Reconcile page: the "Statement files" panel on every step; `statementBalance` on finish; link from the complete step | F2 | [x] 973c87a9c |
| D1 | `website/docs/accounts.md` (documents, statements, reconcile upload); `npm run docs:build`; list the screenshots to retake | F3 | [x] d68b506ef |
| Q1 | Translate every non-English locale, backend and frontend, for every key this branch added | D1 | [x] (this commit) |

## B1: schema and backup classification

Files:
- `database/migrations/<UTC timestamp>_account_documents_and_statements.sql`
- `database/schema.sql`
- `backend/src/accounts/entities/account-statement.entity.ts`
- `backend/src/attachments/entities/transaction-attachment.entity.ts`
- the backup and demo files the design lists in section 2

Migration (design 4): create the table with idempotent DDL, its direct policy `account_statements_isolation` and `ENABLE ROW LEVEL SECURITY` in the same file, the `updated_at` trigger the other user tables use, the two columns, the widened `chk_attachment_one_parent` (drop if exists, then add), and the partial indexes. Use `20261215205921_restore_runs.sql` and `20261025192210_shared_expense_documents.sql` as templates. `schema.sql` declares the same objects where the table and the attachment table are defined, and adds `account_statements` to the `direct_tables` array.

Acceptance: `migration:lint` passes; `scripts/verify-schema.sh` is a no-op; `restore-references.spec.ts`, `restore-plan.spec.ts`, `demo-clear.spec.ts`, the support-backup coverage spec and the entity precision and capacity specs pass; a backup and restore integration case round-trips one statement with one file.

## B2: two new attachment parents

Files: `backend/src/attachments/attachment-parent.ts`, `attachments.service.ts`, `attachments.controller.ts`, `backend/src/common/db/locks.ts`, their specs, `en` backend error strings.

- `lockAccountRow(m, accountId, userId)` is owner-scoped `SELECT ... FOR UPDATE`, returning `null` for a missing or foreign row. `lockAccountStatementRow` locks the statement row joined to an account the user owns.
- `lockAttachmentParent` runs first inside the existing `withScopedDb`, before the idempotency lookup, the cap and the insert, and a `null` becomes a 404 named for the kind.
- Routes: `POST`/`GET accounts/:accountId/attachments` and `account-statements/:statementId/attachments`, with `uploadPairInterceptor` on the POSTs, `ParseUUIDPipe`, and no delegate decorators (D7).

Acceptance: unit cases for 404 on a foreign parent with no write, the caps, a scan pair on each new parent, and list ordering.

## B3: statements and reconciliation

Files: `backend/src/accounts/account-statements.service.ts`, `account-statements.controller.ts`, DTOs under `backend/src/accounts/dto/`, `accounts.module.ts`, `backend/src/transactions/dto/bulk-reconcile.dto.ts`, `transaction-reconciliation.service.ts`, the `transactions.service.ts` and controller pass-through, specs, integration specs under `backend/test/integration/`, `docs/system-invariants.md`.

- The list derives `periodStart` with `LAG(statement_date) OVER (PARTITION BY account_id ORDER BY statement_date)`, and `attachmentCount` with `primaryAttachmentWhere`.
- Every write runs in one `withScopedDb` transaction behind `lockAccountRow`.
- The balance is rounded with `roundMoney(x, moneyDecimalsFor(...))` from the account's currency.
- The `bulkReconcile` upsert sits inside its existing transaction, after the status writes (D4).

Acceptance: the integration cases in design section 8; the invariants entry names its mechanism and its test.

## F1: frontend parents and account documents

Files: `frontend/src/types/attachment.ts`, `frontend/src/lib/attachments.ts`, `frontend/src/components/transactions/AttachmentsSection.tsx`, `frontend/src/components/accounts/AccountForm.tsx` / `AccountFormModal.tsx`, `frontend/src/components/accounts/shared/AccountDocumentsSection.tsx`, `frontend/src/app/accounts/[id]/page.tsx`, the `en` frontend messages, tests.

Acceptance: tests for the client paths, the section on both new parents, a staged upload after create (including a failed upload reported with the account kept), and the Account Details page rendering the section.

## F2: statements on the Account Details page

Files: `frontend/src/lib/account-statements.ts`, `frontend/src/types/account-statement.ts`, `frontend/src/components/accounts/shared/AccountStatementsSection.tsx` (and dialogs beside it), `frontend/src/app/accounts/[id]/page.tsx`, the `en` messages, tests.

Dates go through `useDateFormat` and the existing date input; the balance goes through the existing money formatter and input in the account's currency.

## F3: reconcile page

Files: `frontend/src/app/reconcile/page.tsx`, `frontend/src/components/reconcile/ReconcileStatementFiles.tsx`, `frontend/src/lib/transactions.ts` (`bulkReconcile` gains `statementBalance`), the `en` messages, tests.

Acceptance: the panel is hidden until an account and a date are chosen; the first upload ensures the statement and then uploads; finishing sends the balance; changing the date re-reads the panel.

## D1: user guide

`website/docs/accounts.md`, plus the page that documents reconciliation if it is another one; `cd frontend && npm run docs:build && npm run docs:check`.

## Q1: translations

Every locale in `frontend/src/i18n/config.ts` and `backend/src/i18n/config.ts`; never hand-edit `xx/*`. `npm run i18n:check` passes in both layers.
