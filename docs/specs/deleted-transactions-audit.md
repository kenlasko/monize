# Deleted transactions audit (issue #777, level 1)

Status: implementing. Level 1 only: a durable, read-only record of every deleted
transaction. Restore (level 2) is out of scope and can build on the same table.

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
Transactions page menu and the Action History panel: a read-only table (date,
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
