# Plan: Joint Accounts (native visibility of shared accounts)

This design shipped: the spec and task list landed in PR #1027, every task of
the task list is done, and the feature is in release 1.14.0
(`docs/release-notes/1.14.0.md`). The plan is retired and this document is
kept as the specification the code is held to.

## Goal

Let an account owner mark any of their accounts as a **joint account** for one or more other
Monize users. A joint account appears in each grantee's **own** account list, register and net
worth as if it were native -- no context switching -- while the owner keeps per-user
read / create / edit / delete control through the existing Shared Access grants. Both sides can
always see that the account is joint: the grantee sees who shares it, the owner sees how many
people it is shared with.

This builds directly on the merged cross-owner-transfers work (`cross-owner-transfers.md`):
`CrossOwnerAccessService`, per-leg transfer ownership, frozen-link revoke semantics and the
"Hidden account" masking are all reused, not rebuilt.

## Data model

One new column and one new table; everything else derives from current grant state.

- `account_delegate_grants.is_joint BOOLEAN NOT NULL DEFAULT false` -- the opt-in flag. A grant
  row with `can_read AND is_joint` (under an `active` delegation) makes the account natively
  visible to that delegate. Plain grants (`is_joint = false`) behave exactly as before: visible
  only while acting in the owner's context.
- `delegate_net_worth_exclusions (delegate_user_id, account_id)` -- row presence means "this
  grantee excludes this joint account from *their* net worth". Modeled on
  `delegate_account_favourites`; the owner's `accounts.exclude_from_net_worth` is never consulted
  for the grantee view and never modified by the grantee.

## Invariants (govern every task)

1. **Per-row ownership.** `transactions.user_id` = the account owner's id, always -- including
   rows the grantee writes. Grantee ids never appear on owner rows. Owner reference-data ids
   (category, payee) appear only on owner rows; grantee reference-data ids never do.
2. **Authorization precedes the bypass window.** Grantee writes run under
   `withSystemContext(() => withScopedDb(...))` only after the joint grant, the operation flag and
   the type policy have all been checked; every check that can refuse runs inside the mutation's
   transaction (financial contract section 7). Nothing user-controlled selects rows inside the
   window beyond the already-validated ids.
3. **Everything derives from current grant presence.** Native visibility, register access,
   net-worth inclusion, transfer connectivity and masking are all computed per request from the
   live `account_delegate_grants` rows. Revoke therefore needs no data surgery, and re-granting
   restores everything with zero migration -- the same principle that makes frozen-link reshare
   free for cross-owner transfers.
4. **Non-joint behavior is untouched.** Plain delegation (context switching), non-delegate users
   and acting-context requests behave byte-identically. Every new branch is entered only when a
   joint grant exists for the requesting user.

## V1 account-type truth table

| Account type | Shareable as joint | Grantee writes (per grant flags) |
|---|---|---|
| CHEQUING, SAVINGS, CASH, CREDIT_CARD, LINE_OF_CREDIT | yes | create / edit / delete as granted |
| INVESTMENT, LOAN, MORTGAGE, ASSET, CRYPTO, OTHER | yes | **none** -- read-only in v1 regardless of grant flags |

The writable set is defined once as `JOINT_WRITABLE_ACCOUNT_TYPES` in
`backend/src/delegation/joint-accounts.service.ts`; effective permissions returned to the client
are the grant flags AND-ed with this policy, so the UI and the service can never disagree.

## Reference-data policy (grantee writes on the owner's ledger)

1. A transaction row in a joint account belongs to the owner and may only carry the **owner's**
   `categoryId` / `payeeId`. Submitted ids are validated against the owner's ledger inside the
   mutation's transaction.
2. The grantee picks category and payee from the owner's lists, served by
   `GET /delegation/joint-accounts/:accountId/reference-data` (gated on the joint read grant).
3. Free-text `payeeName` auto-creates a payee on the owner's ledger only when the delegation has
   `payees_can_create`; otherwise 403. Category creation is the same rule on its own capability:
   `POST /categories/joint/:accountId` (`backend/src/categories/joint-categories.service.ts`)
   creates on the owner's ledger only when the delegation has `categories_can_create`, otherwise
   403. It gates the account on READ, like the reference data it feeds -- the capability is what
   authorizes the write, exactly as it is on the acting-as `POST /categories`, which consults no
   account grant at all. Until that endpoint existed the flag drove nothing from the native
   context: the client's only create wrote to the caller's own ledger, so the form withheld the
   option whatever the owner had granted.
4. Tags are per-user: the grantee cannot set `tagIds` on joint rows (400). The owner's existing
   tags on those rows display read-only.

## Moving an own row into a joint account

Added after v1 (issue #2954). A grantee's edit of their OWN row that names a
joint account they may create in is a move, not an edit:
`PATCH /transactions/:id` routes it (`JointRegisterService.isMoveIntoJoint`) to
`JointRegisterService.moveIntoJoint`, because the owner-scoped update knows only
the caller's own accounts and invariant 1 forbids the row keeping the
grantee's id and reference data.

- **One transaction.** Under `withSystemContext`, after the same checks the
  joint create runs (joint grant with `create`, type policy, free-text payee
  rule): the original is locked, removed through `TransactionsService.remove`
  as the grantee (reversing what it contributed to their account), and the new
  row is created through `TransactionsService.createWithOutcome` as the owner
  (owner-ledger payee and category ids, `actorIsNotOwner`, the grant re-asserted
  in `beforeWrite`). A refusal on either side rolls back both balances.
- **Refused, never dropped.** A transfer, a split or a split line, and a row
  carrying tags, attachments, a linked warranty, a scheduled-transaction
  payment claim, an open AI review request, a booked email receipt or a
  shared-expense link, is refused with nothing written
  (`backend/src/transactions/joint-move.util.ts`, read under the original's
  row lock). Those belong to the grantee and cannot sit on an owner row, and
  the delete would drop them (a payment claim would reopen its occurrence).
  A bank-sync ledger row is not refused: like any delete it keeps its key
  with no transaction, which is what stops the next sync re-importing the
  bank transaction into the grantee's account.
- **What the new row is.** The edit's fields over the original's
  (`movedRowCreateDto`): the target account's currency unless the edit names
  one; each foreign-entry field merged as an update merges it, a rate only
  with an original currency; the payee id and name as a pair, so the
  grantee's payee text never sits beside the owner's payee id; a RECONCILED
  status lands as CLEARED, since the row was reconciled against the
  grantee's account. The rest is the joint create's: with no category, the
  owner payee's default category applies, and the row's `created_at` is the
  move's.
- **Locks and derived state.** Inside the one transaction: the owner's
  category lock, the original's row lock, then both accounts in id order
  (`lockAccountsForBalanceWrite`), so two grantees moving into each other's
  joint accounts cannot deadlock. Both halves defer their recompute
  (`deferDerivedRecompute` on `remove` and `createWithOutcome`), dispatched
  after the commit, the owner's side under the system context (INV-CACHE-001).
  A failure there is logged: the move has committed and is reported as done.
- **New id, not a deletion.** The new row has its own id. The original's
  deleted-transactions record is marked `superseded_by` the new row, so the
  grantee's Deleted Transactions list does not show the move. Neither half
  records an action-history entry.
- **The form.** When an own row is being moved onto the owner's ledger and the
  owner's reference data has loaded, `TransactionForm` refuses to send a payee
  or category that is not in the owner's lists and asks for the pick again. An
  ordinary edit of a joint row is not checked: it keeps a payee the owner has
  since deactivated. An id from the caller's own lists is refused even
  before the owner's lists arrive. A tagged row being moved is stopped in the form too,
  since the tag picker is hidden on a joint account, with a message saying
  where to remove the tags.
- The reverse move (a joint row out of the joint account) stays refused
  (`errors.transactions.jointAccountMoveLocked`); it is the owner's.

## Net-worth truth table (grantee view)

| Case | Included in grantee net worth? |
|---|---|
| Joint account, no exclusion row | yes (default) |
| Joint account, grantee exclusion row present | no |
| Joint account with owner's `exclude_from_net_worth = true` | yes -- the owner flag governs the owner's view only |
| Plain (non-joint) granted account | no -- never natively aggregated |
| Joint account whose currency has no FX rate to the grantee's default | identical to an own account in that currency: the existing net-worth conversion (`convertWithRateLookup` with its documented raw-amount fallback) applies unchanged. Joint rows introduce no new missing-data path, and changing the shared fallback would alter same-owner behavior, which the governing invariant forbids |

Owner's net worth is unchanged in every case. `monthly_account_balances` rows for a joint account
are owner-maintained; when a grantee read finds the current month missing or stale the service
refreshes it under `withUserContext(ownerUserId)` so both users see the same series.

## Revoke / re-grant state machine

States per (account, grantee): `NOT_SHARED` -> `SHARED_PLAIN` (grant, `is_joint=false`) ->
`SHARED_JOINT` (grant, `is_joint=true`); revoke (delegation revoked or grant row deleted) returns
to `NOT_SHARED`.

On leaving `SHARED_JOINT`:
- The account disappears from the grantee's list, register, reports and net worth on the next
  read (no residue, no tombstones).
- Existing cross-owner transfer legs between the grantee's own accounts and the joint account are
  **frozen, never severed** -- exactly the merged cross-owner behavior: counterpart masked as
  "Hidden account", structural edits rejected with `errors.transactions.crossOwnerTransferLocked`,
  own-leg delete detaches the counterpart.
- Rows the grantee created in the joint account remain in the owner's ledger untouched (they are
  owner rows).

On re-entering `SHARED_JOINT` (re-grant with the joint flag re-ticked): everything above reverses
automatically with **no writes in between** -- transfers reconnect, masking lifts, the account
reappears. The joint flag itself is not auto-restored by a plain re-share; the owner re-ticks it.

## Adversarial test matrix (from `docs/testing-contract.md`)

- **Ownership:** grantee create writes `user_id = owner`; grantee submitting their own
  `categoryId` is refused with no partial write; account-object mutations (rename, close, delete)
  by the grantee 404; a plain (non-joint) grant never reaches the union list or register.
- **Concurrency:** revoke racing a grantee write -> the write is refused and no row or balance
  change lands; `setGrants` delete-and-recreate round-trips `is_joint`.
- **Money:** grantee create/delete moves the owner's balance atomically with the row; refused
  operations leave balances byte-identical; joint balances convert with `roundFxRate` rates, and a
  missing rate nulls the total rather than dropping the account.
- **Dates:** net-worth series boundaries computed under `TZ=UTC` fixtures.
- **Existence:** every joint-path failure for a non-granted account is 404-shaped -- never
  confirm existence.

## Explicit v1 scope cuts

Non-banking joint types read-only; no grantee tags/splits/attachments on joint rows; attachments,
scheduled transactions and holdings on joint accounts not natively visible; no native category
creation; built-in/custom reports and **all AI Assistant + MCP tools** exclude joint rows (the two
AI layers change together or not at all -- "not at all" in v1); investment breakdowns exclude
joint INVESTMENT accounts (the plain net-worth total includes them); grantee CSV/QIF export
deferred; the joint toggle is offered only for delegates who are full Monize accounts
(`isFullAccount`), never owner-managed credential identities.

The account-scoped transaction analytics -- `GET /transactions/summary`, `/grouped-totals` and
`/monthly-totals` -- were a v1 cut and are no longer: they take the same own-context joint scope
as the register (see B4), because a joint account's detail page draws its cash-flow, top-categories
and top-payees panels from them and rendered all three empty beside a populated balance chart.
`/transactions/tag-key-breakdown` stays owner-only on purpose -- tags are personal, and a joint row
never carries the grantee's.

The AI cut is lifted for three tools, on both AI layers together (issue #2953): `list_accounts`
lists the caller's joint accounts beside their own (`isJoint`, `ownerName`, `jointPermissions`,
`inTotals: false`; never while a delegate acts); `list_transactions` reads one joint account,
named on its own, as its owner (the register's single-joint-account scope); and
`manage_transactions` creates, edits and deletes a plain row in one through the joint register
(owner's categories and payees, the same refusals, the grant re-checked in the owner-identity
write). Every other AI tool still excludes joint rows; `docs/backend/ai-and-payees.md` has the
detail.

## Follow-ups

- A read of one joint account as its owner (the register's summaries and the AI `list_transactions`)
  converts its totals into `resolveUserDefaultCurrency(owner)`, which under the grantee's RLS
  session cannot read the owner's `user_preferences` and answers `FALLBACK_DEFAULT_CURRENCY`. The
  figures are labelled with it, but it is neither person's reporting currency; the reader's own
  should be passed in (found while testing issue #2953 under enforcement).
