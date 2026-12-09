# Deleted transactions audit (issue #777, level 1)

Status: backend implemented; the page is not yet. Level 1 only: a durable,
read-only record of every deleted transaction. Restore (level 2) is out of scope
and can build on the same table. Where the backend differs from the text below
(see "Implementation notes" at the end): RLS is enabled but not forced, the
author comes from `app.audit_actor_id` as well, a context that names no source
records NULL, and an account cascade has no `account_name`.

## Problem

A deleted transaction leaves no lasting trace. `action_history` holds the row for
some delete paths, but it keeps `MAX_HISTORY_PER_USER` entries and the daily
`cleanupExpiredHistory` cron prunes it by age, and several paths record nothing
(`TransactionBulkUpdateService.bulkDelete` among them). A user cannot answer
"what did I delete, when, and who or what did it" after a few days.

## Rule

Every row removed from `transactions` writes one row to `deleted_transactions` in
the same database transaction, unless the delete is a wipe the user asked for
(see Exclusions). The record is never pruned while the user exists.

## Mechanism

A `BEFORE DELETE` row trigger on `transactions` (`capture_deleted_transaction`)
inserts the record. A trigger and not application code, because more than twenty
code paths delete transaction rows (single, transfer legs, split lines and
parents, bulk delete, undo, rule-run undo, import, shared finance, investment
cash legs, account delete); one trigger covers every one of them, and any future
path, in the delete's own transaction. `BEFORE` so the row's splits, payee and
category are still readable for the snapshot.

An `AFTER INSERT` row trigger on `transactions` sets `restored_at = now()` on the
newest unrestored record with the same `transaction_id` (an undo that re-inserts
the row with its old id).

Both trigger functions are `SECURITY DEFINER` with a fixed `search_path`, so the
insert does not depend on the caller's RLS scope (a cross-owner transfer delete
runs under the system context).

## Table `deleted_transactions`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | `uuid_generate_v4()` |
| `user_id` | UUID NOT NULL | owner of the deleted row; FK `users(id) ON DELETE CASCADE` |
| `transaction_id` | UUID NOT NULL | the deleted row's id; no FK (the row is gone) |
| `account_id` | UUID NULL | no FK (the account may be deleted later) |
| `account_name` | VARCHAR | snapshot of the account's name |
| `transaction_date` | DATE NOT NULL | |
| `amount` | NUMERIC(24,8) NOT NULL | the row's own amount |
| `currency_code` | VARCHAR(3) NOT NULL | the row's currency |
| `payee_name` | VARCHAR NULL | the payee's name, or the row's free-text payee |
| `category_name` | VARCHAR NULL | the category's name; NULL for a split parent or a transfer |
| `description` | TEXT NULL | |
| `is_transfer` | BOOLEAN NOT NULL | |
| `snapshot` | JSONB NOT NULL | `to_jsonb(OLD)` plus `splits` (the row's `transaction_splits`) |
| `deleted_by` | UUID NULL | the real (authenticated) user: `app_real_user_id()`, a delegate's own id when a delegate deleted it; NULL when unknown (system) |
| `deleted_via` | VARCHAR(20) NULL | the request source when known (see below) |
| `deleted_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |
| `restored_at` | TIMESTAMPTZ NULL | set by the `AFTER INSERT` trigger |

Index: `(user_id, deleted_at DESC)`; `(transaction_id)` for the restore lookup.

RLS: enabled and forced, policy `user_id = app_current_user_id()` (owner only),
like the other per-user tables. Not in `RLS_EXEMPT_TABLES`.

## Source (`deleted_via`)

The request context carries a source the scoped transaction exposes as a GUC
(`app.request_source`), read by the trigger with `current_setting(..., true)`:
`app` (cookie session), `api` (personal access token), `mcp`, `assistant`
(AI assistant actions), `import`, `bank_sync`, `system` (cron, background job).
Unset reads as NULL ("unknown"), never as a guess.

## Exclusions

The trigger skips the capture when the GUC `app.skip_delete_audit` is `on`, set
locally (`SET LOCAL`) only by:

- the backup restore wipe (`restore-wipe.ts`): the rows come back from the backup;
- the user's own "delete my data" reset (`UsersService` data reset): the user asked
  for the data to be gone, and keeping a copy would contradict that;
- account erasure / user deletion: the `users` cascade removes the records anyway.

An account delete is captured (the user deleted the account and its rows).

## Read API

`GET /transactions/deleted` (owner only, `AuthGuard('jwt')`, not delegate-enabled):
paginated (`page`, `limit` capped), newest first, optional `accountId`
(`ParseUUIDPipe`), `from`/`to` on `deleted_at` (`ParseCalendarDatePipe`), `search`
(payee, category, description, case-insensitive). Returns the columns above
except `snapshot`, plus a `deletedByDelegate` flag (`deleted_by` differs from the
owner).

## UI

A "Deleted transactions" page (`/transactions/deleted`), linked from the
Action History panel and the success toast after a delete (single or bulk): a read-only table (date,
account, payee, category, amount in its own currency, deleted at, deleted by
me / a delegate, via, restored). Translated in every locale; the user guide
(`website/docs/transactions.md`) gets a section.

## Backup

`deleted_transactions` is user data: included in the backup and restored with
it, in the same order rules as the other per-user tables.

## Tests

- Integration (real PostgreSQL, the trigger installed by the harness): single
  delete, transfer (both legs), split parent (snapshot holds the splits), bulk
  delete, undo of a create, account delete — each writes one record per removed
  row; an undo that re-inserts the row sets `restored_at`; restore wipe and data
  reset write none; RLS: another user sees nothing.
- Unit: the read endpoint's filters and pagination; the source GUC is set from the
  request context.
- Frontend: the page renders rows, unknown `deleted_via` as unknown, the empty state.

## Out of scope

Restore from the audit table (level 2), retention limits, admin-wide views.

## Implementation notes

- **RLS is enabled, not forced.** The repo never uses `FORCE ROW LEVEL SECURITY`
  (it would apply the policies to the owner and break `db-migrate`, `db-init` and
  the backup restore); the table has the uniform owner policy of its siblings.
- **Author.** `deleted_by` is `app.audit_actor_id` only, so every RLS mode
  records the same thing (the default `RLS_MODE=off` emits no
  `app.real_user_id`, and a system context has none). `withScopedDb` emits it
  together with `app.request_source`, in every mode, only when the request context
  names a `source`; `withSystemContext` inherits both from the request that opened
  it. A job with no source records NULL.
- **Source.** `RequestContextInterceptor` sets it: `api` for a personal access
  token, `import`, `bank_sync`, else `app`, and only for an authenticated request;
  `AiActionsService.confirm` sets `assistant` for every caller (the route and the
  review approval); the MCP transport, the import job and the daily bank sync set it with
  `withRequestSource`. A context that names none (a cron's `withUserContext`, a
  bare `withSystemContext`) records NULL, so no extra statement runs in those
  transactions; the `system` value is not set anywhere yet.
- **Account delete.** `AccountsService.delete` refuses an account that still holds
  transactions, so the cascade is not reachable from the UI today; if one happens,
  every row is recorded but `account_name` is NULL (the account row is already
  gone when the cascade fires). The records of the account's rows keep
  `account_id`.
- **Reset and wipe.** Both also delete the user's existing records (the reset
  because the user asked for the data to be gone, the restore because the archive
  supplies them), before the transactions delete.
- **Backup.** Exported and restored last in `RESTORE_PLAN`; its id columns
  (`transaction_id`, `account_id`, `deleted_by`) name rows that are gone and are
  `RESTORE_HISTORICAL_ID_COLUMNS`, only canonicalised on restore. Excluded from
  the support (de-identified) backup: free text and a full row snapshot.
- **Endpoint.** A separate controller (`DeletedTransactionsController`), `@OwnerOnly()`,
  registered before `TransactionsController`. It returns `deletedBy` as
  `self` (the owner), `delegate` (one of the owner's delegates, any status),
  `other` (another user, such as a cross-owner transfer partner) or null
  (unknown), never a user id; `isSplit` is read from the snapshot (`is_split`, false when
  absent) so a null `categoryName` tells a split parent from an uncategorized row; `from`/`to` bound `deleted_at` as
  whole days in the request's time zone.
- **A replace is marked, not skipped.** Capture stays on for every delete.
  `deleted_transactions.superseded_by` (UUID, no FK) is set when the same operation
  recreated the row: a split update (`TransactionsService.update`, `updateSplits`)
  pairs each old transfer leg with a new leg of the same account (several: by
  amount, then id, since a split line has no order column), the conversion pairs
  the old leg of the new counterpart's account, and an import that replaces a
  placeholder marks the placeholder (`markSuperseded`, `readSplitLegs`,
  `supersedeReplacedSplitLegs` in `common/db/delete-audit.ts`). An old leg with no
  partner (a dropped transfer line) stays a deletion. The list hides superseded
  rows unless `includeSuperseded=true`, and returns `superseded` on each row. An
  investment edit that moves the cash account rewrites the cash leg in place, so
  it records nothing.
- **Author relation is stored.** `deleted_by_kind` (`self`, `delegate`, `other`,
  NULL when `deleted_by` is NULL) is decided by the trigger at capture time, since
  a revoked delegation row is hard-deleted; the API returns it as `deletedBy`.
- **Undo of a create** no longer deletes the splits before the parent: the cascade
  removes them after the capture has read them. The rule-run undo keeps its split
  delete (the parent row stays, only its structure is undone).
- **Source parameter.** `AiActionsService.confirm(userId, dto, source = "assistant")`;
  the email-receipt auto-apply passes `import`.
- **More replaces.** A bank-sync "replace", an import duplicate "replace" and the
  Quicken merged-split cleanup also mark the old record (`superseded_by` the
  bank's row, the imported row, or the split parent), and so does a grantee's
  move of an own row into a joint account (`superseded_by` the owner's new row,
  `JointRegisterService.moveIntoJoint`). Pairing of a split edit is
  by account and amount first, then by account alone (10 and 50 becoming 55 keeps
  the 10 line's own leg). The investment cash leg is rewritten in place when the
  cash account changes; the delete-then-recreate branch only runs when the cash
  row is already gone, so there is nothing to mark.
- **Author is an authenticated claim.** `app.audit_actor_id` comes from an
  explicit `actorUserId` in the request context, set by the interceptor and the
  MCP transport only; `withRequestSource` sets the source alone, so a cron, the
  bank-sync job, the import job and the email-receipt auto-apply record their
  source with `deleted_by` and `deleted_by_kind` NULL. A nested `withScopedDb`
  under another source re-emits the GUCs for its own duration and restores them.
- **Splits in snapshots.** Deleting a split parent (the last counterpart leg, the
  shared-expense undo) leaves the splits to the cascade; the shared-expense undo
  still deletes them first for a bank row it keeps and restores.
- **Constraints.** `deleted_by_kind` and `deleted_via` carry CHECK constraints;
  a restore reads a value outside them as NULL.
- **One statement.** The source and actor GUCs ride in the identity (or bypass)
  `set_config` statement; with `RLS_MODE=off` they are one statement of their own.
- **Restore marker and restore.** The `AFTER INSERT` trigger only marks a record of
  the inserted row's own owner. A restore maps `deleted_by` equal to the backup's
  owner to the restoring user, any other to NULL (the export already writes NULL for
  another author and keeps `deleted_by_kind`), leaves `snapshot` unremapped, and clamps a future
  `deleted_at` / `restored_at` to now.
