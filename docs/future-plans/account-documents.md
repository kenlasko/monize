# Account documents and statements

Design for attaching documents to an account, in two forms, as asked in
discussion #3107:

1. **Account documents**: files that belong to the account as a whole, such as
   terms of service, a credit-limit letter or a new routing number.
2. **Statements**: the monthly statement files for one reconciliation period.

The task list is [`account-documents-tasks.md`](./account-documents-tasks.md).

Status: **approved** by the maintainer on 2026-12-18. Both product decisions in
section 3 are theirs (D1 and D2). The work is one feature branch with one
commit per task.

## 1. What is true today

- An attachment is a row in `transaction_attachments`, and its bytes live in
  the configured storage provider. A row has exactly one parent:
  `chk_attachment_one_parent` counts `transaction_id`, `warranty_id`,
  `shared_group_id` and `shared_entry_id` (INV-WTY-003). In the application,
  that rule is the `AttachmentParent` union in
  `backend/src/attachments/attachment-parent.ts`. Its switches end in
  `unreachableParent(never)`, so a new kind fails to compile until every
  switch handles it.
- Upload, list, download, delete, scan pairs (INV-ATTACHMENT-002), the
  per-parent cap, idempotent upload keys, tombstones and the orphan sweeper all
  already exist. They are keyed by attachment id or by `user_id`, never by
  parent, except where `lockAttachmentParent` (`backend/src/attachments/attachment-parent-lock.ts`) locks the parent and the
  cap counts per parent.
- RLS on `transaction_attachments`: rows with no shared parent are owner-only
  by `user_id` (`shared_attachments_read` and its siblings in
  `database/schema.sql`). A row whose parent is an account or a statement
  passes through that arm unchanged, so **no policy changes**.
- **Reconciliation is stored nowhere.** `bulkReconcile`
  (`backend/src/transactions/transaction-reconciliation.service.ts`) stamps
  `reconciled_date` on each transaction it reconciles. The statement date and
  balance that the reconcile page asks for are not sent when it finishes, and
  they are not kept. A statement therefore has no period row to belong to yet.
- The frontend `AttachmentsSection`
  (`frontend/src/components/transactions/AttachmentsSection.tsx`) renders a
  saved transaction's or warranty's attachments, or files staged before the
  parent exists. Its API client is `frontend/src/lib/attachments.ts`
  (`attachmentParentPath`).
- Joint accounts (`docs/specs/joint-accounts.md`, "Explicit v1 scope cuts") do
  not show attachments to a grantee.

## 2. What this composes

| Need | Existing piece |
|---|---|
| A new attachment parent | the shared-documents precedent: migration `20261025192210_shared_expense_documents.sql`, which added two parents, widened the check and added partial indexes |
| Lock the parent before the cap and insert | `lockTransactionRow` / `lockWarrantyRow` in `backend/src/common/db/locks.ts` |
| Upload, preview, scan, delete UI | `AttachmentsSection`, `AttachmentPreviewDialog`, `ScanDocumentControl` |
| Files staged on create, uploaded after save | `TransactionForm`'s `stagedAttachments` / `uploadStagedAttachments` |
| A section shown for every account type | `ForeignCurrencyFeesSection` on the Account Details page (`frontend/src/app/accounts/[id]/page.tsx`) |
| Backup coverage | `export-table-queries.ts`, `restore-plan.ts`, `restore-references.ts`, `restore-wipe.ts`, `support-backup-integrity.ts`, `support-backup-rules.ts`, `demo-clear.ts` and their guards |

## 3. Decisions

- **D1 (maintainer): statements get their own table.** `account_statements`
  holds one row per account and statement date, with the statement balance.
  The period a statement covers runs from the previous statement's date
  (exclusive) to its own date (inclusive). The first statement's period has no
  start. Statement files attach to the row.
  - *Rejected:* a `statement_date` column on an account attachment with no
    period row. It keeps no statement balance, and a period could not exist
    without a file.
- **D2 (maintainer): one branch, plan first.** Each task in the task list is
  one commit, made by a subagent and reviewed before it is committed.
- **D3: two new attachment parents, `account` and `account-statement`**, as
  the columns `transaction_attachments.account_id` and `account_statement_id`.
  Both have `ON DELETE CASCADE`, so deleting an account or a statement takes
  its files with it. The existing `AFTER DELETE` tombstone trigger then
  schedules the bytes for the sweeper (INV-ATTACHMENT-001). The table keeps
  its historical name, as it did for warranties.
- **D4: finishing a reconciliation records the statement in the same
  transaction.** `BulkReconcileDto` gains an optional `statementBalance`.
  `bulkReconcile` upserts `account_statements (account_id, statement_date =
  reconciledDate)` inside its existing `withScopedDb` transaction, after the
  status writes. It writes the balance when one is given and keeps the stored
  balance when not. A reconciliation that the service refuses therefore leaves
  no statement row behind (the AGENTS.md "Transactions" rule). The upsert is
  `INSERT ... ON CONFLICT (account_id, statement_date) DO UPDATE`, made atomic
  by the unique index `uq_account_statements_account_date`.
- **D5: a statement can be created by hand.** It is created from the Account
  Details page, for a past period or one not reconciled yet, and from the
  reconcile page as soon as a file is uploaded. `POST
  /accounts/:accountId/statements` is get-or-create on (account, date). A
  repeat with the same date returns the existing row and does not create a
  second one (the unique index). A balance in the request is written only when
  it differs from the stored one ("a change is a value difference").
- **D6: the statement balance is stored, never derived.** It is
  `NUMERIC(24,8)`. A balance with more places than
  `moneyDecimalsFor(currency decimal places)` is refused by
  `assertAmountPrecision`, never rounded (INV-MONEY-001), and
  `currency_min_decimal_places_in_use` counts the column so that a currency's
  places cannot be lowered under a stored balance. It is signed like the account balance,
  exactly as the reconcile page takes it. It is nullable: a statement added by
  hand without a balance shows none. Nothing sums it, so no FX question
  arises.
- **D7: owner-only.** Every route checks ownership through the account
  (`lockAccountRow`, owner-scoped `FOR UPDATE`). A delegate or a joint-account
  grantee gets 404, the same answer as a missing row. The download route
  already refuses a delegate for any non-warranty attachment. No
  `@AllowDelegate`.
- **D8: document kind stays `other`.** There is no picker on either new
  parent, as on the register. The check constraint on `document_kind` is
  unchanged.
- **D9: caps.** An account holds at most 50 documents
  (`MAX_ACCOUNT_ATTACHMENTS`) and a statement at most 10
  (`MAX_STATEMENT_ATTACHMENTS`), counted on primaries only under the parent
  lock, as the transaction cap is. An account document's upload holds the
  account row (`FOR UPDATE`) until it commits, including an external
  storage put, so a balance write on that account waits for the upload. The
  insert's foreign-key check would take a conflicting lock on the account
  anyway; a statement's upload locks only the statement row.
- **D11: "Delete my data" treats statements as reconciliation history.**
  When it deletes transactions and keeps the accounts (balances reset to
  their opening balance), `runOwnedDataDeletes` also deletes the accounts'
  statements, and their files cascade. The statements described
  reconciliations that no longer exist. Account documents stay with the
  account. When the accounts themselves are deleted, both go by cascade.
- **D10: out of scope for v1.** AI Assistant and MCP tools for statements;
  attachments on a grantee's view of a joint account; OCR or parsing of a
  statement; a "missing statement" reminder. Each is a follow-up.

## 4. Data model

```sql
CREATE TABLE account_statements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    statement_date DATE NOT NULL,
    statement_balance NUMERIC(24,8),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_account_statements_account_date
    ON account_statements(account_id, statement_date);
CREATE INDEX idx_account_statements_user ON account_statements(user_id);
-- Direct RLS: account_statements_isolation on user_id, ENABLE ROW LEVEL SECURITY.

ALTER TABLE transaction_attachments
    ADD COLUMN account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    ADD COLUMN account_statement_id UUID REFERENCES account_statements(id) ON DELETE CASCADE;
-- chk_attachment_one_parent becomes num_nonnulls(six columns) = 1.
-- Partial indexes WHERE account_id IS NOT NULL / account_statement_id IS NOT NULL.
```

The migration is expand-only: two nullable columns, a new table and a widened
check. A pod on the previous release never writes the new columns, so the
widened check accepts every row it writes.

## 5. API

| Method and path | Purpose |
|---|---|
| `POST /accounts/:accountId/attachments` | upload an account document (scan pair accepted) |
| `GET /accounts/:accountId/attachments` | list the account's documents |
| `GET /accounts/:accountId/statements?statementDate=YYYY-MM-DD` | list statements, newest first, each with `periodStart` (the previous statement's date, or `null`), `statementBalance` (`null` when none), `currencyCode` and `attachmentCount` (primaries); the optional filter returns the one row for that date or an empty list |
| `POST /accounts/:accountId/statements` | get-or-create `{statementDate, statementBalance?}` |
| `PATCH /account-statements/:id` | `{statementDate?, statementBalance?: number or null}`; a date that collides with another statement of the account is a 409 |
| `DELETE /account-statements/:id` | 204; its files cascade |
| `POST /account-statements/:id/attachments` | upload a statement file |
| `GET /account-statements/:id/attachments` | list a statement's files |
| `POST /transactions/reconcile/:accountId` | gains optional `statementBalance` (D4) |

Download, preview, kind update and delete stay on the existing
`/attachments/:id` routes. Every `:id` route uses `ParseUUIDPipe`. Every DTO
uses `whitelist` + `forbidNonWhitelisted`, `statementDate` is `IsDateString`,
and `statementBalance` is a bounded `IsNumber`. Every user-facing exception
goes through `tr()`.

## 6. Frontend

- **Account form (edit modal).** In edit mode, a "Documents" area renders
  `AttachmentsSection` for the account. In create mode, files are staged and
  uploaded after `accountsApi.create` resolves, as the transaction form does.
  A failed upload after a successful create is reported, and the account
  stays.
- **Account Details page.** It gains two sections after
  `ForeignCurrencyFeesSection`, for every account type:
  - `AccountDocumentsSection`: the account's documents.
  - `AccountStatementsSection`: a table of statements (period, statement date,
    balance formatted in the account currency, file count), an "Add
    statement" dialog (date, optional balance), and per row: expand to the
    statement's `AttachmentsSection`, edit, and delete with a confirmation
    that names the number of files deleted with it.
- **Reconcile page.** A "Statement files" panel is shown on every step
  (setup, reconcile, complete) once an account and a statement date are
  chosen. It reads the statement for (account, date). The first upload calls
  the get-or-create route with the date and the entered balance, then uploads
  to the row. Finishing sends `statementBalance`. The complete step links to
  the account's statements.

Every string is in the English catalogs first, with the pseudo-locale
regenerated; all locales are translated in the final task.

## 7. Invariants

- **INV-WTY-003** is extended: six parent columns, and the union gains
  `account` and `account-statement`.
- **New INV-STATEMENT-001 (enforced)**: an account has at most one statement
  per statement date (`uq_account_statements_account_date`). Finishing a
  reconciliation records that statement in the same transaction as its status
  writes (D4). An integration case proves that a refused reconcile leaves no
  row and that a repeated one leaves one row.
- **INV-ATTACHMENT-001** holds unchanged: deleting a statement or an account
  cascades to `transaction_attachments`, and the tombstone trigger records the
  bytes. An integration case asserts the tombstone row.

## 8. Tests that must exist

- Unit: `attachment-parent` switches for both new kinds; `lockAttachmentParent`
  refuses a foreign account and a foreign statement with 404 before any write;
  caps; statements service period derivation (`periodStart` is the previous
  date, `null` for the first); get-or-create idempotency; PATCH collision 409;
  `bulkReconcile` upsert with and without a balance; balance rounding.
- Integration (real PostgreSQL): the one-parent check refuses two parents; RLS
  hides another user's statements and account documents; deleting an account
  cascades statements and attachments and writes tombstones; backup round-trip
  restores statements and their files; a refused `bulkReconcile` writes no
  statement.
- Frontend: the API client paths; `AttachmentsSection` with an account and a
  statement parent; staged upload on account create; statements table (empty,
  period text, add, edit, delete); reconcile panel (hidden until account and
  date are chosen, ensure then upload, balance sent on finish).

## 9. Documentation

`website/docs/accounts.md` (account documents, statements) and the reconcile
section of the guide are updated in the same branch, and `npm run docs:build`
regenerates the HTML. New screenshots are flagged to the maintainer, because
they need the docs screenshot stack.
