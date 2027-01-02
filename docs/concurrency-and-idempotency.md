# Concurrency and Idempotency Contract

A transaction is not a concurrency protocol. `withScopedDb` gives every write
atomicity and a tenant identity, and that is genuinely valuable -- but two
transactions that are each individually correct can still corrupt a shared value
if they disagree about how they serialize against each other. Most of the
concurrency defects found in this codebase were not missing transactions. They
were writers of the same value using *different* protocols.

This document defines which protocol to use when, and records which protocol
each existing writer actually uses. Where two writers of the same value disagree,
that is recorded as a gap rather than smoothed over -- see section 8.

Related: `AGENTS.md` (Transactions, Database Access) states the rules for
reaching the database at all; `docs/financial-calculation-contract.md` section 7
states that a rejected command must not already have written.

## 1. The primitive, and what it does and does not give you

```typescript
withScopedDb<T>(
  dataSource: DataSource,
  fn: (manager: EntityManager) => Promise<T>,
  isolation?: ScopedDbIsolation,
): Promise<T>
```

What it guarantees (`backend/src/common/db/scoped-db.ts`):

- One transaction, committed when the callback returns, rolled back when it
  throws.
- The tenant GUCs (`app.current_user_id`, `app.real_user_id`, or
  `app.bypass_rls`) are set as the transaction's first statements using
  `set_config(..., true)`, so they are transaction-local and cannot leak onto a
  pooled connection.
- It **throws** without an ambient identity context rather than silently falling
  back to `dataSource.manager`.
- A nested call **joins** the ambient transaction -- same connection, same
  atomicity -- so a service method calling another does not deadlock the pool.
  Requesting an `isolation` level while joining throws instead of silently
  downgrading.

What it does **not** give you:

- **Any protection against a concurrent writer of the same row.** The default
  isolation is READ COMMITTED. Two transactions may both read a value, both
  compute a new one from it, and both write; the second overwrites the first.
  Nothing in `withScopedDb` prevents that, and nothing warns about it.
- **Any ordering.** Two transactions touching two rows in opposite order can
  deadlock; the primitive has no lock-ordering opinion.

`runOutsideActiveScopedManager(fn)` deliberately escapes the ambient
transaction so a write inside becomes visible before the outer transaction
commits. It costs an extra pooled connection for its duration and is correct
only for a short statement at a phase boundary -- a progress or heartbeat write
a concurrent poller must see. It is never correct per row.

## 2. Choosing a mechanism

Work down this list and stop at the first row that applies. The ranking is by
how much the database enforces rather than the caller.

| # | Situation | Mechanism |
| --- | --- | --- |
| 1 | The new value is a function of the old value of **one column** | Atomic SQL arithmetic: `SET col = col + $1` |
| 2 | At most one row may exist for a key | `UNIQUE` or partial unique index, and handle `23505` |
| 3 | A state transition must have exactly one winner | `UPDATE ... WHERE <expected state> RETURNING id` |
| 4 | An upsert whose losing side must still see the winner's rows | `ON CONFLICT ... DO UPDATE`, then re-read inside the same transaction |
| 5 | Several columns or rows must be read, decided on, and written together | `SELECT ... FOR UPDATE` on the row that owns the decision |
| 6 | The resource is not a row (a whole computation, a materialization) | `pg_advisory_xact_lock` |
| 7 | A cross-request business operation must not repeat | A persisted idempotency key, written before the effect |

Rows 1-4 are enforced by the database and survive a caller who forgets. Rows
5-7 depend on every writer taking part, which is why they need the inventory in
section 8: a lock that one of three writers skips is not a lock.

### 1 -- atomic arithmetic

```sql
UPDATE accounts SET current_balance = ROUND(CAST(current_balance AS numeric) + $1, 4) WHERE id = $2
```

`backend/src/accounts/accounts.service.ts` `updateBalance`. Correct and
lock-free: the read and the write are one statement, so no other transaction can
interleave between them. Prefer this whenever the update is expressible as a
delta.

The import's per-row balance write is the same statement, issued on the import
transaction's `EntityManager`:
`backend/src/import/import-context.ts` `updateAccountBalance`, the one door the
QIF, OFX, CSV and investment processors move a balance through. The delta it
passes is rounded with `roundMoney` (at the account currency's precision, 4dp for fiat) and the sum is
rounded by the database. `backend/test/integration/import-balance-delta.integration.spec.ts`
holds both halves: an import's amounts land at that precision, and two deltas on two
connections compose rather than one overwriting the other.

### 2 -- unique index as the guarantee

```sql
CREATE UNIQUE INDEX idx_import_jobs_one_active_per_user
  ON import_jobs (user_id) WHERE status IN ('pending', 'running');
```

`database/schema.sql`. This is the codebase's best example of the rule in
CONC-002 below, and `schema.sql` says why in the index's own comment: it is
enforced there "rather than by a read-then-insert in the service: two concurrent
starts would otherwise both see no active job."

The application still needs to translate the violation. `MnyImportJobService`
does it with `isActiveJobConflict()`, matching on both SQLSTATE `23505` and the
constraint name, and returning the same `409` the advisory pre-check would have
returned. The pre-check is kept for a good error message and is documented as
advisory only -- it "answers the question a moment before the answer can change."

The API create's `externalId` is the same shape one level up:
`idx_transactions_account_external_id` holds one row per account and key, the
lookup before the insert is advisory, and the create whose insert loses the race
matches the violation by the index's name (`isExternalIdConflict`) and answers
with the winner's row rather than a 409, because a repeated create is a retry,
not a conflict (INV-API-001). An OFX import writes the same key from the bank's
`FITID`; the row whose insert loses there rolls back to its savepoint and is
counted as skipped, since the winner already holds that line of the file.

### 3 -- conditional update as the claim

```typescript
// mny-import-job.service.ts, claim()
UPDATE import_jobs SET status = 'running', ... WHERE id = $1 AND status = 'pending' RETURNING id
```

The `WHERE status = 'pending'` *is* the concurrency control: whichever statement
commits first updates one row, the other updates none. The caller decides it won
by whether a row came back.

**The trap that has already bitten here:** a data-modifying statement with
`RETURNING` comes back from `manager.query()` as `[rows, rowCount]`, while a
bare `SELECT` comes back as plain rows. Reading the tuple as `rows.length > 0`
makes *every* attempt look like a winner. `returnedRows<T>()` in
`mny-import-job.service.ts` exists for exactly this, and its comment records
that the bug was found by the real-database concurrency spec -- not by the unit
tests. Use the helper; never destructure a `RETURNING` result by hand.

### 4 -- upsert on a natural key

```sql
INSERT INTO exchange_rates (...) VALUES (...)
ON CONFLICT (from_currency, to_currency, rate_date) DO UPDATE SET rate = EXCLUDED.rate
```

The cheapest idempotency available, because the uniqueness is a property of the
data rather than something invented and remembered. A repeated or concurrent
refresh converges instead of duplicating. `security_prices` uses the same shape
on `(security_id, price_date)`.

The caveat is about reading afterwards, not writing: an operation that uses
`ON CONFLICT DO NOTHING` and then returns a read model must re-read the
authoritative state inside the same transaction. The request that lost the race
would otherwise return a snapshot taken before the winner's rows existed. See
`docs/financial-calculation-contract.md` section 6.

### 5 -- pessimistic lock

```typescript
manager.findOne(RefreshToken, {
  where: { tokenHash },
  lock: { mode: "pessimistic_write" },
});
```

TypeORM's `pessimistic_write` compiles to `FOR UPDATE`. It is the right tool
when the decision needs more than one column, or spans rows, and cannot be
folded into a single conditional statement.

There are exactly five such sites in `backend/src` today (four row locks and one
advisory lock); they are listed in section 8. That number is small enough that a
new one is a reviewable decision, and it should stay that way.

### 6 -- advisory lock

```typescript
await manager.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [strategyId]);
```

`backend/src/strategies/gem-signal.service.ts`. The locked thing is not a row --
it is "materializing a signal for this strategy". `pg_advisory_xact_lock`
releases on commit or rollback and is cluster-wide, so unlike a Node-level mutex
it works across replicas. Use it when the resource is a computation rather than a
record, and always the `_xact_` variant so a crash cannot hold the lock.

### 7 -- persisted idempotency key

The last resort, for an effect that cannot be folded into one transaction and has
no natural key to upsert on. It is last because it is the only mechanism on this
list whose correctness depends on constructing the key well, and a key derived
from the wrong thing provides no protection while looking like it does. Section 6
below has the construction rules.

A `Set` in process memory is not a substitute for any of the above. It
coordinates one replica with itself and silently does nothing across the two or
more replicas this application actually runs.

## 3. Normative rules

```text
CONC-001
A value used to compute a destructive or financial write must be read inside the
same transaction and under the same lock, statement, or version guard that
authorizes the write. A value read before the transaction is a snapshot, and a
write derived from a snapshot silently discards whatever committed in between.

CONC-002
A check followed by an insert is not an exclusivity mechanism. Exclusivity is
enforced by a database constraint or a single atomic statement. A pre-check may
exist for a better error message, and must be commented as advisory.

CONC-003
All writers of the same derived value must use one serialization protocol. An
atomic delta and an absolute recomputation are not compatible: the recomputation
overwrites the whole column, so a delta that commits between its read and its
write is lost. Either every writer holds the same lock, or every writer is a
delta, or the recomputation is the only writer.

CONC-004
Every scheduled or background operation with a persistent, user-visible, or
external effect must have a durable logical-operation key -- a row whose
existence means "this effect has happened" -- and must claim it atomically.
"Two replicas run this and the second one's writes are harmless" is a claim that
requires proof, not an assumption.

CONC-005
A worker may write progress, complete, fail, or reap a job only while its claim
still holds. A stale worker that wakes after being reaped must not be able to
mark a newer generation of the same job complete.

CONC-006
A retry after an unknown commit result must reconcile durable state. It may
repeat an operation only if repeating it is provably idempotent -- because the
whole effect was one transaction, because the write is an upsert on a natural
key, or because a persisted key blocks the second attempt.

CONC-007
A comment claiming atomicity, a lock, or single-use consumption must name the
mechanism. Two comments in this codebase claimed a guarantee the code beside
them did not implement, and both were believed for as long as they existed. If
the mechanism cannot be named, the comment is wrong, not merely vague.

CONC-008
An entity read before a SQL statement that writes the same row is not saved
back whole. TypeORM's save diffs the snapshot against the row and writes every
column that differs, so it reverts what the statement wrote. Write only the
columns the path owns (repo.update({ id }, { lastLogin })), and keep the
in-memory entity in step with the statement for the readers after it. The login
success path wrote failed_login_attempts = 4 back over its own reset to 0
(A26-M01; AuthService.recordLastLogin,
test/integration/credential-writes-atomic.integration.spec.ts).
The same holds for an entity read in an earlier transaction. A profile save,
a two-factor setup, a reset link or an SSO merge that had read the users row
before a password reset committed put the replaced password back
(test/integration/stale-user-row-writes.integration.spec.ts). A users row is
saved whole only when inserted or locked in the same transaction
(users/user-row-writes.guard.spec.ts). A write that rests on a value checked
earlier names it in the WHERE and refuses when no row matches:
{ id, passwordHash: provenHash }.

CONC-009
Ending a set of rows that a concurrent writer can extend is a converging
protocol under that writer's lock, not one UPDATE. Blocked on a row a refresh
rotation holds, UPDATE ... WHERE user_id = ? AND is_revoked = false resumes with
its old snapshot and misses the successor the rotation inserted. A path that
ends a user's sessions calls TokenService.revokeAllUserRefreshTokens, or
revokeRefreshSessionsAfterCommit (auth/credential-revocation.ts) where
TokenService cannot be injected, after its own commit; an in-transaction
blanket UPDATE is a first pass only (A26-M02).

CONC-010
An attempt budget reserves before it checks. Count the attempt with the
counter's single statement (AuthAttemptCounterService.increment, INSERT ... ON
CONFLICT ... RETURNING), refuse when the committed count is over the cap, then
check the code or password; a success resets the counter. A peek followed by an
increment after a failed check lets K concurrent guesses read the same count
before any of them is recorded, so all K reach the verifier (A26-L08:
StepUpAuthService.reserveAttempt, TwoFactorService.reserveUserTotpAttempt;
test/integration/two-factor-step-up-budget.integration.spec.ts). A peek may stay
in front as an advisory early refusal.

CONC-011
A delete or update that must spare a row another table is about to reference
locks its candidates first (`SELECT ... FOR UPDATE`, `SKIP LOCKED` where waiting
buys nothing) and decides in a later statement. A single
`DELETE ... WHERE NOT EXISTS (referencing row)` under READ COMMITTED evaluates
the sub-select on the snapshot it started with: it waits on the referencing
INSERT's key-share lock and then deletes without looking again, so the reference
committed while it waited is not seen. The worked example is
`MnyStagingService.deleteUnlessNeeded` and `remove` (audit A26-L14): a staged
file a job INSERT was committing against was swept or discarded, and the job ran
without its bytes. A referencing INSERT that arrives after the lock waits for
the deleter and then fails its foreign key; report that as the row being gone.
```

## 4. Retry semantics

The three cases are genuinely different and must be distinguished before writing
a retry:

| When the failure happened | What a retry means |
| --- | --- |
| Before commit | Nothing was written. A retry is a fresh attempt and needs no protection. |
| After commit, response lost | The effect happened. A blind retry duplicates it. The retry must reconcile: read the durable state and continue from it. |
| Commit result unknown | Treat as "after commit" until proven otherwise. This is the case CONC-006 exists for. |

Whole-effect-in-one-transaction is the strongest position available for the first
case, because there is no key to construct wrongly -- prefer it wherever the
effect genuinely fits in one transaction.

**The trap is the word "genuinely", and the MNY import is the worked example of
falling into it.** `writeAll` puts every business row in one `withScopedDb`
transaction, which is real and correct. But the import is not over when that
transaction commits: post-processing, verification, holdings verification,
staged-file deletion and the terminal job-status update all follow it. So a
failure lands in the *first* row of the table above only if it happened inside
`writeAll`; a failure after that commit is squarely in the second row, and the
import has no mechanism for it -- no data-committed checkpoint, no import-run id,
and fresh UUIDs on every parse. A retry replays.

The comment above `runImport` says "The whole write is one transaction, so a
failure leaves nothing behind and Retry cannot double-import." Read carefully,
the first clause describes `writeAll` and the second describes the import; the
inference between them is where the guarantee is lost. That is CONC-007's exact
failure mode -- a named mechanism that does not cover the scope claimed -- and it
is worth knowing that this document asserted the same thing in an earlier
revision, having taken the comment at its word.

So before claiming this pattern: check that the transaction's boundary and the
operation's boundary are the same boundary. If anything happens after the commit
that the caller would consider part of the operation, the operation is in the
second row of the table and needs reconciliation. See INV-IMPORT-002.

The exchange-rate and security-price refreshes are the model for repeatable
writes: `ON CONFLICT (from_currency, to_currency, rate_date) DO UPDATE` and
`ON CONFLICT (security_id, price_date) DO UPDATE` make a repeated fetch
converge instead of duplicating. Note the interaction with
`docs/financial-calculation-contract.md` section 6: an operation that uses
`ON CONFLICT DO NOTHING` and then returns a read model must re-read the
authoritative state inside the same transaction, because the request that lost
the race would otherwise return data missing the winner's rows.

## 5. Lock ordering

Deadlock is prevented by every transaction taking locks in the same order, and
the only order that is stable across a codebase is a global one. Where more than
one row must be locked:

1. Accounts before transactions before splits.
2. Within one kind, ascending by `id`.
3. A transfer locks both legs in ascending account id, never "source then
   destination" -- the two legs of a reciprocal pair would otherwise take them
   in opposite orders.

This ordering is a rule this document introduces rather than one the code
currently demonstrates: no existing site locks two rows of the same kind. It
applies from the first one that does.

**Advisory locks come before row locks, and holdings are the case that proves
it.** Every writer of a position takes `lockHoldingScope` (`common/db/locks.ts`,
`LockScope.Holdings`, keyed by account) as the *first statement* of its
transaction, naming every account whose position the transaction will re-derive:
`InvestmentTransactionsService.create`, `update`, `remove`, `updateStatus`,
`transferSecurity` and `createEmbeddedForSplit`, as well as
`HoldingsService.rebuildScopesFromTransactions` itself. A ledger write that
waited until the rebuild at the end of its transaction had already row-locked
`accounts` for its cash effects, which is the opposite order from a split status
change reaching the same rows (`applyParentStatusToEmbeddedRows` takes the
advisory lock first, then row-locks the legs): two concurrent writers of one
account can then hold each other's next lock, and PostgreSQL breaks the cycle
with `40P01` on one of them. `pg_advisory_xact_lock` is re-entrant within a
transaction, so the opening call never double-acquires and the rebuild's own call
stays where it is -- a rebuild reached from anywhere else still takes it before
reading the ledger.

**The category-owner lock is the second advisory lock of this kind.** A type
change or a move of a category (`CategoriesService.update`) takes
`LockScope.CategoryOwner` exclusive as the first statement of its transaction,
before it reads the category or the rows that hold it; every write that sets a
category on a row takes it shared, through the FIT trigger, which is re-entrant
for a path that took it first. Both come before every row lock, so the order is
advisory, then `transactions`, then `transaction_splits`, as above. A previous
release's pod reaches the trigger already holding row locks, so a cycle with a
third writer is possible there; the loser gets `40P01`.

The same obligation falls on the paths that reach a position *through* something
else, because each of them row-locks the split parent, `accounts`, or both on the
way:

- **A split parent's status change.** The reconciliation, bulk and generic
  `TransactionsService.update` routes all
  row-lock the parent (`lockTransactionRow` / `lockTransactionRows`) and then
  row-lock `accounts` for its balance, while `InvestmentTransactionsService`
  reaches the same parent the other way round -- `lockHoldingScope` first, then
  `updateEmbeddedSplitParent`'s `lockTransactionRow` on that parent. So
  `TransactionSplitService.lockEmbeddedInvestmentScopes` (which delegates to
  `InvestmentTransactionsService.lockEmbeddedHoldingScopes`) is the **first
  statement** of each split-status transaction, before the parent's row lock and
  not merely before its balance write: an advisory lock taken between the two
  row locks still leaves advisory-A-then-row-P racing row-P-then-advisory-A,
  which is `40P01` for both. The helper's own `SELECT` of the brokerage accounts
  is unlocked, so it may precede the advisory lock, and the call is
  unconditional on the reconciliation and generic-update routes because whether
  the row is a split parent cannot be known without locking it -- a row with no
  embedded investment legs locks nothing. The generic route reaches the advisory
  lock by three further ways besides the status propagation --
  `deleteSplitSideEffects`, `createEmbeddedForSplit` and the rebuild each take
  it -- which is the same cycle and the same first statement.
  `applyParentStatusToEmbeddedRows` takes the same re-entrant lock itself, so a
  caller that forgets still cannot reach the rebuild without it.
- **A split set replaced.** `TransactionSplitService.updateSplits` is the same
  cycle without a status change: it row-locks the parent, then tears the
  existing embedded investment rows down (`deleteSplitSideEffects` ->
  `reverseAndRemoveEmbedded` -> the rebuild) and builds the new ones
  (`createEmbeddedForSplit`), each under the holdings advisory lock. It takes
  `lockEmbeddedInvestmentScopes` as the first statement of its transaction for
  the same reason, and `createEmbeddedForSplit`'s own call is then the re-entrant
  one. `addSplit` refuses an investment split outright and reaches no advisory
  lock, so it needs none. The brokerage accounts the incoming lines name are
  locked in the same call: a line may name any brokerage (issue #3243), so two
  splits naming the same two in opposite orders would otherwise take their
  locks in opposite orders. `TransactionConversionService.convertToTransaction`
  takes the same call before it row-locks the two legs, for the split a
  transfer is converted into.
- **An import.** `ImportService` takes `lockHoldingScope` over every investment
  account the user already has as the first statement of both import
  transactions, because the accounts the file turns out to touch are discovered
  as it is read and the per-row balance writes row-lock `accounts` long before
  `rebuildImportedHoldings` runs. Accounts the import creates inside its own
  transaction are covered by the rebuild's call: no other transaction can see
  them, so nothing can be holding their lock.
- **An import that posts scheduled transactions** (INV-IMPORT-010). `post` locks
  the schedule, then the payroll categories it deducts into, then the accounts.
  An import locks accounts row by row, so it takes the first two for every
  confirmed schedule before its first account lock
  (`ScheduledImportOccurrencesService.stillAsRead`): schedules in id order, then
  the categories in key order. Each posting then finds them already held.

## 6. Idempotency keys

When a key is genuinely needed (the effect cannot be folded into one
transaction, and no natural key exists), it must be:

- **Derived from the logical operation, not the request.** For a scheduled
  occurrence: `(scheduledTransactionId, occurrenceDate)`. For a daily digest:
  `(userId, kind, date)`. A UUID generated by the caller identifies a *retry
  attempt*, not an operation, and two independent retries would get two keys.
- **Persisted before the effect**, in the same transaction that will be checked
  by the next attempt.
- **Unique in the database.** A key checked with a `SELECT` and inserted
  afterwards is CONC-002 again, one level up.

## 7. Multi-replica cron requirements

Every `@Cron` handler runs in **every** backend replica -- there is no separate
scheduler process. `docs/cron-jobs.md` states this and lists the jobs; what it
must also record, per job, is the answer to one question:

> What prevents two healthy replicas from producing the same effect twice?

The acceptable answers are: a conditional claim, a unique constraint, an
advisory lock, or a proof that the operation is idempotent by construction.
"The window is small" is not one of them; nor is a process-local `Set`.

Idempotent-by-construction is a real answer and several jobs legitimately use
it, but it must be argued rather than asserted. `DELETE ... WHERE expired`
qualifies because the predicate is "already expired", so a second sweep matches
nothing new. An absolute recomputation qualifies against *another copy of
itself*, and not against a concurrent delta -- which is CONC-003, and is why
the account-balance cron appears in the gap register below despite being
correctly documented as idempotent with respect to re-running.

**A lease outlasts the work it guards, and its holder's writes are fenced by
its token** (A26-L13). A lease TTL chosen apart from the work let an AI insight
generation (15-minute lease) and a receipt poll (10-minute lease) run on past
expiry inside a 20-minute Ollama call, while a second holder started the same
work and both saved. So a lease around a provider call is sized from
`PROVIDER_CALL_BUDGET_MS` (`ai/providers/provider-call-budget.ts`, the largest
provider abort) plus a margin, is renewed while the work runs
(`JobClaimService.whileLeaseHeld`, every third of the TTL, through
`renewLease`, which declares the token for the migration-143 trigger), and the
holder's own write checks `JobClaimService.holdsLease` -- the row `FOR UPDATE`
with this attempt's token, inside the write's transaction -- before writing, so
a holder whose lease was retaken writes nothing. A step whose selection is a
plain read (the receipt poll's parser draft) takes its own claim per key
(`email_receipt_parser_draft`, per sender domain). `provider-lease-overrun.integration.spec.ts`.

## 8. Mechanism inventory and gap register

This is the part of the document that goes stale fastest, and the part most
worth keeping: CONC-003 can only be checked against a list of all writers.

### Locks that exist

| Site | Resource | Why |
| --- | --- | --- |
| `auth/token.service.ts` `refreshTokens` | `RefreshToken` row by `tokenHash` | Two concurrent rotations of one token |
| `auth/two-factor.service.ts` | `User` row during backup-code consumption | Same code consumed twice |
| `accounts/accounts.service.ts` `update` | `Account` row | Concurrent balance modification |
| `accounts/accounts.service.ts` `close` | `Account` row | Race between the balance check and the close |
| `accounts/account-statements.service.ts` `ensure`, `update`, `remove`; `transactions/transaction-reconciliation.service.ts` `bulkReconcile` (through `lockStatementAccount`, `accounts/account-statement-write.ts`) | the account row, owner-scoped, first statement of the transaction: `FOR UPDATE` in the statement routes (`lockAccountRow`), `FOR KEY SHARE` in `bulkReconcile` (`lockAccountRowKeyShare`), which then row-locks its transactions ascending; a PATCH or DELETE then locks the statement row (`lockAccountStatementRow`) | Every statement writer serializes on the account (KEY SHARE conflicts with FOR UPDATE), so the PATCH date-collision read holds to the commit (INV-STATEMENT-001). `bulkReconcile` takes KEY SHARE, not FOR UPDATE, because a transaction edit (`TransactionsService.update`, `updateStatus`, `remove`) row-locks the transaction and then writes the balance with a plain `UPDATE`, a `FOR NO KEY UPDATE` that KEY SHARE does not block, so the edit never waits on the account while holding a row `bulkReconcile` waits for. Bank sync, import and recalculation (`lockAccountsForBalanceWrite`, account first) serialize with it on the account. A path that row-locks a transaction and only then takes `lockAccountsForBalanceWrite` on that row's account (the joint-register move, a rule run whose structural action targets the account) can still cross it, as it can already cross a bank sync: those paths break rule 1, not this one. `account-statements.integration.spec.ts` "bulkReconcile against a transaction edit" is the two-connection case |
| `securities/securities.service.ts` `deactivate` | `securities` row `FOR UPDATE`, its only lock, before the holdings count; every investment write reads the same row `FOR KEY SHARE` (`assertSecuritiesActiveIn`) | A write committing shares after the count said zero, leaving an inactive security holding them (INV-HOLDING-003, #2323); no two-connection test yet |
| `budgets/budget-wizard-draft.util.ts` `lockBudgetWizardDraft`, reached by `BudgetWizardDraftsService.save`, `BudgetWizardDraftsService.remove` and `BudgetGeneratorService.apply` | the caller's `budget_wizard_drafts` row `FOR UPDATE`, first statement of the transaction | A second submit of one draft, or a save racing the submit: the loser finds the draft closed and is refused (INV-BUDGET-008). A discard racing either: a save or a submit that comes second is refused, and a discard that comes second is refused after a save (the revision moved on) and changes nothing after a submit |
| `budgets/budget-period-recalc.service.ts` `settle` | the person's `budgets` rows `FOR NO KEY UPDATE` by id, then the deleted `budget_ledger_changes` rows, then the budgets' `budget_periods` rows `FOR NO KEY UPDATE` oldest first | A backdated write, a close and a second recalculation of one month (INV-BUDGET-009). The ledger is read after the marks are deleted and the periods locked, so a committed write is in the read and an uncommitted one keeps its mark. Never inside a caller's transaction |
| `strategies/gem-signal.service.ts` | advisory, per `strategyId` | Materialization interleaving with a settings save |
| `securities/investment-transactions.service.ts` `create`, `update`, `remove`, `transferSecurity`, the transfer edit (`updateLinkedTransfer`), `createEmbeddedForSplit` | advisory, per account (`lockHoldingScope`), first statement of the transaction; `update`, `remove` and the transfer edit then row-lock the rows they read (`lockUnchangedInvestmentRow`) | A ledger write and a rebuild racing on one position, and the lock order that keeps it deadlock-free |
| `transactions/transaction-reconciliation.service.ts`, `transactions/transaction-bulk-update.service.ts`, `transactions/transactions.service.ts` `update`, `transactions/transaction-split.service.ts` `updateSplits` (split-parent writes) | advisory, per brokerage account (`lockEmbeddedInvestmentScopes`), first statement of the transaction | The embedded rows' rebuild takes the same lock, and an investment write row-locks the same parent after taking it |
| `import/import.service.ts` `importOfxFile` (`lockDestination`) | the destination account row `FOR UPDATE` (`lockAccountRow`), after the import's advisory locks and before any transaction row | The destination check of an OFX statement (INV-IMPORT-009): a second import into the account, or a currency change of it, waits for the commit |
| `import/import.service.ts` | advisory, per investment account (`lockHoldingScope`), first statement of the import transaction | The import's balance writes row-lock `accounts` before `rebuildImportedHoldings` |
| `import/import.service.ts` (`ImportScheduledMatchService.lockAndVerify`) | the confirmed `scheduled_transactions` rows `FOR UPDATE` in id order, then the advisory lock of each of their payroll deduction categories (`LockScope.PayrollCategory`), after the import's advisory locks and before any account row | A schedule posted, edited or given an override since it was reviewed refuses the import before its first write (INV-IMPORT-010), and a concurrent post of the same schedule waits for the commit |
| `transaction-rules/transaction-rules.service.ts` `create`, `update`, `setEnabled`, `remove`, `reorder` | advisory, per user (`lockTransactionRuleList`), first statement of the transaction | Create's `max + 1` position, the per-user cap, delete's compaction and reorder each read the whole rule list before writing it; the deferred unique `(user_id, position)` is the backstop |
| `retirement-plans/retirement-plans.service.ts` `create`, `update`, `remove`, `putYear` | advisory, per user (`lockRetirementPlans`, `LockScope.RetirementPlans`), first statement of the transaction; `update`, `remove` and `putYear` then row-lock the plan (`FOR UPDATE`) before reading what they check. `create` and `update` then read what the plan names `FOR KEY SHARE`, held to the commit, in one order: the plan's currency row (`assertKnownCurrency`; a create, and an `update` whose `currencyCode` differs from the stored one; `putYear` too, for its decimals: its figures are money at the currency's places and `currency_min_decimal_places_in_use` scans `retirement_plan_limit_years.amount`, so a lowering waits for the figure's commit and then sees it, or commits first and the figure is refused at the new places, INV-MONEY-001), then the accounts and their pair partners in one ascending pass (`resolvePlanAccounts`; a partner linked between its unlocked link read and that pass is locked after it), then the kinds' categories, payees, tax forms and tax form lines, each ascending (`assertKindsValid`) | RA-2: one account's date ranges never overlap across the owner's plans, and a row lock on one plan cannot stop a write to another plan, or a new plan's insert, naming the same account; RA-3 and the per-plan name checks read the plan's stored years and lists under the same locks. The key-share reads are the lock each new row's foreign key would take, taken at the check: a currency delete or a kind or decimal-places change (`CurrenciesService`, `FOR UPDATE` on the currency row, the lock `assertAccountCurrencyKindIn` meets for INV-CRYPTO-001) arriving after the check waits for the plan's commit and its reference check then counts the plan, a category delete, a form or line delete or an account delete arriving after the check waits for the plan's commit, and one that committed first leaves no row and the check answers the translated 404, never a foreign-key 500 at the insert. A payee merge row-locks its source before its first UPDATE (`lockMergedPayees`, the payee merge row below): one arriving after the check waits there for the plan's commit, so its UPDATE then moves the new kind to the survivor rather than the source's delete clearing it, and a plan write arriving after the merge took that lock waits for the merge's commit and answers the translated 404. `FOR KEY SHARE`, not `FOR SHARE`: it conflicts only with a delete or a key change, so a category delete clearing a payee's default category, an account delete unlinking the pair partner or an atomic balance delta (all non-key updates) neither waits for the plan nor meets it in a cycle; a balance writer's `FOR UPDATE` does conflict, and both take accounts ascending. No inversion: no path that deletes or merges one of these rows takes `LockScope.RetirementPlans` or a plan row, the currency paths lock nothing else a plan write holds, and the plan write takes the row locks after its own two and before writing a plan row, so a category delete (category rows, then kinds, then payees) and the plan write each wait at most for the other's commit. An account delete reads the account's memberships `FOR UPDATE` after its own account lock and records them (`lockAccountPlanMemberships`); its undo re-inserts them under `lockRetirementPlans`, taken after the action-history lock and before the first plan row (`restoreAccountPlanMemberships`): no plan write takes the action-history lock, so the two orders cannot cross. The redo of a payee, category or account delete re-reads the plan links under the row locks the delete itself takes, in its order, after the action-history lock (the payee `FOR UPDATE`; the category `FOR UPDATE` and its target `FOR SHARE`, by id; the account as a balance writer locks it, then its memberships `FOR UPDATE`), clears or moves them as the delete does and writes what it found into the history entry with its `isUndone` flag (`redoPlanLinks`, `action-history/plan-link-redo.ts`), so a link a plan write made after the undo is waited for or read, never cleared unrecorded by the foreign key; it takes no `lockRetirementPlans`, since it writes plan rows only as the delete does and the plan write takes that lock before the row locks. The category-owner lock (`LockScope.CategoryOwner`) is not taken: it guards a Transfer category reaching a category row (INV-CATEGORY-001), and a kind may name any category type and carries no FIT trigger. `test/integration/retirement-plans.integration.spec.ts` races two creates naming the two halves of one pair (with the lock removed both commit), a category delete against a create that checked the category (with the unlocked read, the create's kind insert fails its foreign key), and a create against an uncommitted delete of its category (404, not the 500) |
| `bank-sync/bank-sync-writer.service.ts` `write` | `bank_sync_accounts` row `FOR UPDATE`, then the Monize account (`lockAccountsForBalanceWrite`) | Two syncs of one bank account serialize, and a re-link or a new cut-off date committed during the fetch is seen before any row is written |
| `bank-sync/bank-row-decisions.service.ts` `apply`, `undo` | `bank_sync_accounts` row `FOR UPDATE`, then the Monize account (`lockAccountsForBalanceWrite`), then the transaction (`lockTransactionRows`): the writer's order | A sync, an approval and an undo of one bank account run one after the other. The second approval of a row finds it gone and the second undo finds `undone_at` set, both read under the locks, so each writes once; a sync that was reading the bank during an undo counts the released row, and the next read goes back to it (INV-BANKSYNC-006; `bank-sync-assistant-matches.integration.spec.ts` races both on two connections) |
| `bank-sync/bank-sync-downloads.service.ts` `record`, `removeExceptions` | the owner's `users` row `FOR KEY SHARE`, then the `bank_sync_accounts` row `FOR UPDATE` | A list is not stored for an unlinked, re-linked or stopped bank account, and an exception is not taken back while a sync writes. The owner row first is the order SimpleFIN discovery takes them in (`users` `FOR UPDATE`, then the bank accounts it updates); reached only through the insert's foreign key, after the bank account, it closed a cycle with it (`bank-sync-downloads.integration.spec.ts` forces both interleavings on two connections) |
| `bank-sync/bank-sync-downloads.service.ts` `clearSimplefinDownloads` | the user's SimpleFIN `bank_sync_accounts` rows `FOR UPDATE` by id, after the caller marked their `bank_sync_connections` rows: discovery's order | A download being stored while a SimpleFIN bank is stopped or SimpleFIN is disconnected is deleted here, or finds its connection stopped and stores nothing |
| `bank-sync/bank-row-proposals.service.ts` `propose` | `bank_sync_accounts` row `FOR UPDATE`, one transaction per proposal | A sync cannot drop the waiting row between the read and the insert; the partial unique index on open `bank_sync_match` requests refuses a second open proposal for a row |
| `transaction-rules/transaction-rules-run.service.ts` `run` | `transaction_rules` row `FOR SHARE`, then the candidate `transactions` rows (`lockTransactionRows`, ascending id), then, for a structural action, every target `accounts` row of the plan in one statement (`lockRuleTargetsFindUnavailable`, which takes `lockAccountsForBalanceWrite`, ascending id) before the first write | A rule edit waits for a run on it, and the rows are re-read and re-planned under the lock before the fingerprint is compared. The account locks come after the transaction locks, the order the other transaction writers use and not the "accounts before transactions" of section 5 rule 1, and are taken together in id order so two runs converting in opposite directions cannot take two accounts in opposite orders (`transaction-rules-run-target-lock.integration.spec.ts` forces that interleaving on two connections; with the up-front locks removed one run deadlocks); the run takes no advisory lock. The targets are read again under those locks, and one closed or deleted since the plan refuses the run with 409 `PREVIEW_CHANGED` before any write (the same spec races a real close against a past-dated and a future-dated conversion and a split). The create path (`TransactionsService.create`, through `applyToNew`) row-locks every target account its rules name in one ascending statement the first time a row's plan has a structure, before that row's first rule write, and re-plans without one found closed since (INV-RULE-001; `transaction-rules-structural.integration.spec.ts` races a real close against it). A manual undo of a structural run takes no account lock beyond its atomic balance deltas (no two-connection test exists for it) |
| `ai-review/ai-review-requests.service.ts` `enqueueParserDraft` | advisory, per user and sender domain (`LockScope.AiParserDraftRequests`), first statement of the transaction | Closing the open parser-draft request for the sender and inserting the new one; the partial unique index `uq_ai_review_requests_parser_draft_open (user_id, parser_domain)` is the backstop |
| `bonds/bond-price.service.ts` `recomputeSecurity` and `clearEnginePrices`, reached by the daily cron, `POST /bonds/securities/:id/recompute`, the recompute after a link change or an investment-transaction write, the unlink in `securities/securities.service.ts` `update` and the undo or redo of a security edit in `action-history/action-history.service.ts` | advisory, per security (`LockScope.BondPriceRecompute`, 7), first statement of the transaction; `update` and the undo then lock the `securities` row `FOR UPDATE` (the advisory lock before the row lock, re-entrant for `clearEnginePrices`) and decide whether the link changed from that locked row | Recomputes of one security run one after the other, and a recompute started during an unlink reads the link after the lock and refuses (404) instead of writing engine rows the unlink just deleted; a link committed by a concurrent request is the baseline of the write that follows, not overwritten by its stale read. The upsert's `WHERE source <> 'manual'` and `IS DISTINCT FROM` make a replayed recompute write nothing, so the lock bounds cost and ordering, not correctness; no two-connection test exists for the recompute-versus-unlink ordering |
| `scheduled-transactions/scheduled-transactions.service.ts` `post`, payroll deduction caps | advisory, per user and category (`LockScope.PayrollCategory`, 9, keyed `<userId>:<categoryId>`, sorted), taken after the schedule row lock and before the paid-so-far read | Two schedules deducting into one category post one after the other, so both read the room the other left and together stay within the lowest cap of every rule on the category (INV-PAYROLL-002, INV-PAYROLL-003); the order is schedule row, then advisory lock, on every payroll poster; `payroll-deduction-cap-race.integration.spec.ts` races two posts on two connections |
| `categories/categories.service.ts` `update` (a type change or a move), and the database triggers `assert_category_fits_category_row` and `categories_sync_type` in `database/schema.sql` | advisory, per category owner (`LockScope.CategoryOwner`, 10, keyed by the owner's user id): a type change or a move takes it exclusive as the first statement of its transaction; every write that sets a category on a row takes it shared, through the trigger (re-entrant, so a path that took it first adds no second acquisition) | A Transfer category cannot reach a category row between the check and the commit: a write waits for a pending type change and then reads the new type, and a type change waits for the owner's open writes and then sees their rows (INV-CATEGORY-001). The `FOR KEY SHARE` of the foreign key does not conflict with an update of `category_type`, so it gives no protection. Lock order: the advisory lock comes before every row lock; a previous-release pod that reaches the trigger holding row locks can meet a type change in a cycle with a third writer, and PostgreSQL aborts one with 40P01 (the type change answers 409 and may be retried). The two-connection tests are in `backend/test/integration/category-type-schema.integration.spec.ts` |
| `bonds/bond-series.service.ts` `store`, reached by `POST /bonds/instruments/fetch`, `POST /bonds/instruments/manual`, the `fetch_bond_series` and `enter_bond_series_manually` tools and the daily current-offer cron | advisory, per instrument (`LockScope.BondSeriesFetch`, 8, keyed by the deterministic instrument id), first statement of the transaction; the instrument and its version 1 are read inside the lock | Two requests for one new series queue behind each other; the second finds the committed version and returns `created: false` (same content hash) or refuses `SERIES_TERMS_CONFLICT` (different hash), writing nothing. The network read happens before the lock and never inside it. The primary key `(bond_instrument_id, version)` and `ON CONFLICT DO NOTHING` are the backstop, and the immutability trigger refuses an overwrite (INV-BOND-001) |
| `action-history/action-history.service.ts` `undo`, `redo`, `recordNow` (clears the redo stack and inserts), `pruneUserHistory` | advisory, per user (`LockScope.ActionHistory`, 11, keyed by the user id), first statement of the one transaction that reads the newest entry, executes it and marks it (`recordNow` and `pruneUserHistory` take it first in their own transactions) | Two concurrent undos read the same newest entry and replayed it twice; the second now waits, then reads the next entry. A redo of a payee, category or account delete also rewrites the entry's retirement plan link keys in that transaction, read under the delete's row locks (`redoPlanLinks`, the retirement plans row above) |
| `payees/payees.service.ts` `mergePayees`, `payees/payee-auto-merge.service.ts` `applyGroup` | the payees the merge deletes `FOR UPDATE` (`lockMergedPayees`, `payees/payee-references.ts`), with the target too when `mergePayees`' source has abbreviations (its step 4 locks the target `FOR UPDATE`), in one ascending pass, after the abbreviation-namespace lock and the reconciled check's lock on the source's transactions and before `reassignPayeeReferences` | A merge's UPDATEs do not see a row another transaction is still inserting: a retirement plan write that read the source `FOR KEY SHARE` and is adding a kind on it would commit after the UPDATE passed it by, and the source's delete would clear the kind by `ON DELETE SET NULL`. With the lock first, such a write makes the merge wait before its first UPDATE, and one arriving later waits for the merge and finds the source gone (translated 404). Ascending, as the plan write takes its payee key-share locks, so the two never wait on each other in a cycle; the target is locked up front only where the merge would lock it later, since a later `FOR UPDATE` on a target a plan write holds `FOR KEY SHARE` while that write waits on the source is a cycle. The auto-merge's canonical takes only non-key updates, which a key-share lock does not block. `test/integration/retirement-plans.integration.spec.ts` races a merge against a plan write holding the source `FOR KEY SHARE` (without the lock the kind is cleared) |
| `payees/payees.service.ts` `create`, `update`, `mergePayees` (a source with codes); `categories/categories.service.ts` `create`, `update`; `action-history/action-history.service.ts` `undo`, `redo` (an entry whose entity is a payee or a category, peeked before the locks); the Money import's transaction (`import/mny/mny-import.service.ts`); the backup restore (`backup/backup-restore.service.ts`); and the database trigger `enforce_abbreviation_namespace` in `database/schema.sql` | advisory, per user (`LockScope.AbbreviationNamespace`, 13, keyed by the user id): the trigger takes it on every payee or category write that sets an abbreviation, after its row is locked and before it looks for a holder; each service path that may set one takes it first (`lockAbbreviationNamespace`), before the category-owner and action-history locks and every row lock, so the trigger's acquisition is re-entrant | Two writers of one code (a payee and a category, or two payees) are ordered, and the second sees the first's committed row and is refused with `abbreviation_namespace` (PAYEE-ABBR-1). Lock order: this lock first, then `CategoryOwner`, then `ActionHistory`; undo and redo take it before `ActionHistory` because a replayed payee or category can write abbreviations. The two-connection test is in `backend/test/integration/payee-abbreviations.integration.spec.ts` |
| `loan-installments/loan-settlement-facts.ts`, reached by `settle_loan_installment`'s planner on a create, an import, a bank sync and a manual run alike | the schedule row (`FOR UPDATE`), then `lockAccountsForBalanceWrite(source, loan)` (ascending id), before the facts (claims, `datedLoanDebts`, rates) are read | the same order `post()` takes, so a bill posted by hand and a settlement of the same slot serialize on the schedule row rather than racing on the debt; taken after the run's own transaction-row locks, since a rule holds at most one structural action and so reaches one schedule and one loan (`docs/specs/loan-installment-settlement.md` section 13) |
| `accounts/account-currency-kind.util.ts` `assertAccountCurrencyKindIn` (AccountsService create, the investment pair, update; LoanMortgageAccountService; ImportService, ImportEntityCreatorService; the MNY reference writer) and `securities/security-currency-kind.util.ts` `assertSecurityCurrencyIsFiatIn` (SecuritiesService create and update; ImportEntityCreatorService; the MNY investments writer) | `currencies` row by code, `FOR KEY SHARE`, inside the transaction that writes the account or security, before the write | The kind gate (`CurrenciesService.kindUpdates`) locks the same row `FOR UPDATE` and then checks references in a later statement, so a write and a kind change on an unreferenced code serialize: a write arriving during the change waits and re-reads the new kind, a change arriving after the read waits for the write and refuses `kindInUse` (INV-CRYPTO-001). The currencies row is the only lock the two share and the kind change takes it first, so no cycle; `crypto-accounts.integration.spec.ts` "a kind change racing an account write" covers both orders for accounts, and no two-connection test covers the security writers |
| `common/currency-places.util.ts` `loadCurrencyPlaces`, on every writer of an account-currency amount (`TransactionsService` create and update, the transfer edit's `assertLegAmountsFit`, `TransactionSplitService`, `convertRowToTransfer`, reconciliation, the rule applier, `ScheduledTransactionsService` create, update and post, the override and loan services, `AccountsService`'s opening balance and thresholds, the account statement writer (`lockStatementAccount`, for `upsertAccountStatement` and the statement PATCH), the import context, the action-history replay) | `currencies` rows by code, `FOR KEY SHARE`, ascending code, inside the write's transaction, before the precision refusal and the first write | The lowering gate (`CurrenciesService.assertDecimalPlacesFit`) locks the same row `FOR UPDATE` and then scans stored amounts (`currency_min_decimal_places_in_use`) in a later statement, so a write and a lowering of `decimal_places` serialize: a write arriving during the lowering waits and re-reads the new places, a lowering arriving after the read waits for the write and refuses `decimalPlacesInUse` (INV-MONEY-001). The currencies row is the only lock the two share and the gate takes it first and no account, transaction or advisory lock after it, so no cycle; writers' key shares do not conflict with each other. Readers (reports, detail views, previews, exports, the scheduled FX-estimate refresh) use the unlocked `loadCurrencyPlacesForRead`, which also runs in a READ ONLY transaction. A writer that reads the places in a transaction of its own before the write (transfer create's `prepareTransfer`, the frozen, cross-owner and split-leg transfer edits) only waits out a lowering in flight; the same-owner transfer edit re-reads them inside its write. `money-precision.integration.spec.ts` "a decimal-places lowering racing a write" covers both orders for `TransactionsService.create` |

| `deliveries/deliveries.service.ts` (`recordEmailEvent`, `rematchUnmatched`), every manual override in `deliveries/delivery-overrides.ts`, the replace carry-over in `deliveries/delivery-carry-over.ts`, and the email deletes (`email-receipts/receipts/receipt-disposal.ts` `deleteLockedReceipt`, `email-receipts/receipts/receipt-bulk.ts` `bulkActOnReceipts`, `email-receipts/mailbox/email-receipt-mailbox.service.ts` `remove`); the order is stated in `deliveries/delivery-recorder.ts` | row locks in one order: the target transaction `FOR KEY SHARE` (`lockTargetTransaction`, the lock a new delivery's foreign key takes), then every delivery the write touches in one statement (`lockDeliveries`, `ORDER BY id FOR UPDATE`: the target transaction's and the one an event leaves), then the email (`email_receipts`, `FOR UPDATE`; the scan and the email deletes only), then the event (`FOR UPDATE`); `recomputeDelivery`'s own lock of the delivery is re-entrant. The scan reads the email and matches it unlocked, takes the transaction and its deliveries, then locks the email and re-checks `delivery_scanned_at` and the receipt link it matched on. A transaction delete takes the transaction `FOR UPDATE` first and then, through its cascades, the email that names it (`ON DELETE SET NULL`), its deliveries and their events, so it and every delivery writer meet first on the transaction; an email delete takes no transaction or delivery lock before the email | A delivery's status is recomputed from its events under its row lock in every event write (INV-DELIVERY-001), two writers of one transaction's deliveries choose among the same rows, and a scan of an email racing the delete of the transaction it is linked to both complete (the scan used to lock the email before the transaction, the delete the transaction before the email: `40P01`). A target the user no longer has, or (for the scan and the rematch) one that may not be named for an email, leaves the event unmatched; `lockDeliveries` refuses a gone target with 409 rather than a foreign-key violation. An event's delivery is read unlocked first and re-checked under the event's lock (409 when it moved); a concurrent create of the same delivery is an `ON CONFLICT DO NOTHING` no-op on `uq_deliveries_transaction_tracking`, after which the choice is made again. The two-connection test is in `backend/test/integration/deliveries.integration.spec.ts` |

### Conditional claims that exist

`mny-import-job.service.ts` `claim` and `reapStaleJobs`; the sibling-token
voiding in the three emergency-access call sites; the emergency-access claim
consumption itself (`emergency-access-claim.controller.ts` `complete`), a
single `UPDATE emergency_access_contacts ... WHERE claim_token_hash = $1 AND claim_token_used_at IS NULL AND claim_token_expires_at >= CURRENT_TIMESTAMP RETURNING`
run before any credential is touched, so the loser of two concurrent completes
gets zero rows and is refused having written nothing (INV-CLAIM-001;
`emergency-access-claim-race.integration.spec.ts` races two completes); the Google Places monthly quota
claim (`payee-lookup-quota.service.ts`, INV-PAYEE-002), whose conditional
`ON CONFLICT DO UPDATE ... WHERE requests < cap` is both the increment and the
limit, so no caller ever reads a count it then writes back. Its compensating
`release` is deliberately NOT conditional: it is a `GREATEST(x - 1, 0)` applied
after an answered refusal, and the floor is what keeps a release that crossed a
month boundary from minting quota rather than returning it. The bank sync consent callback
(`bank-sync-connections.service.ts` `completeCallback`) claims its connection
with one `UPDATE bank_sync_connections SET auth_state_hash = NULL ... WHERE
user_id = $1 AND auth_state_hash = $2 AND auth_started_at > now() - ttl
RETURNING`, so a replayed or concurrent callback gets zero rows and is refused
having written nothing; the bank sync ledger insert
(`bank-sync-writer.service.ts`, INV-BANKSYNC-001) is mechanism 2, an
`ON CONFLICT DO NOTHING RETURNING` on the unique `(account_id, external_key)`
run before the transaction row it guards. There is no `@VersionColumn`
anywhere in the codebase -- conditional `WHERE` is the whole of its optimistic
concurrency control.

The failed-login counter is the codebase's one use of mechanism 1 on a column
the security model reads. `recordFailedLogin` (`backend/src/auth/login-lockout.ts`)
is a single `UPDATE users u SET failed_login_attempts = u.failed_login_attempts + 1,
locked_until = CASE WHEN ... END FROM prev WHERE u.id = prev.id RETURNING`, so the
increment and the lockout decision it feeds are one statement over one row: the
threshold is evaluated on the value the database just wrote, never on one read
before the bcrypt compare. The `prev` CTE carries the pre-update `locked_until`
out in the same `RETURNING` so the caller can tell "locked now" from "already
locked" without a second read. INV-AUTH-002.

Two jobs this register once listed as gaps are claimed, and are listed here
instead. Scheduled auto-posting (`scheduled-transactions.service.ts` `post`,
reached by the hourly cron and by a manual post alike) claims the occurrence
with `INSERT INTO scheduled_transaction_postings ... ON CONFLICT (scheduled_transaction_id, original_due_date) DO NOTHING RETURNING id`
inside the transaction that writes the money, so the unique key from migration
140 is the serialization point and the losing replica's `ConflictException` is
counted as a skip, not an error (INV-OCCURRENCE-001). The cron passes the
occurrence it selected as `expectedDueDate`, because the claim key is only as
good as the date it is built from: a replica that re-read the schedule after the
winner advanced it keyed the claim on the next occurrence and posted that. A
`settle_loan_installment` rule claims the same row, under the same unique key,
through `claimLoanOccurrence` (`backend/src/loan-installments/claim-loan-occurrence.ts`):
the same `INSERT ... ON CONFLICT DO NOTHING RETURNING id`, on the same
`EntityManager` as the split it books and before the cursor advance, makes
the index the arbiter between `post()` and a settlement racing the same
occurrence, whichever wrote first (INV-LOAN-008); the loser's planner refuses
`occurrence_already_posted` (a skipped action, never a thrown error) when it
read the claim first, and `ConflictException` is the throwing backstop when
it did not. The demo reset
(`backend/src/database/demo-reset.service.ts`) takes
`claimOnce(JobClaimType.DemoReset, demoUserId, "reset:<UTC day>")` before the
wipe-and-reseed. The claim is permanent, so it records "reset today" as well as
"running now": a replica whose tick arrives after the first has finished skips
rather than wiping a freshly seeded demo. It is deliberately not released on
failure -- a partial reset beats a doubled one -- so a replica killed mid-reset
leaves the demo as it is until the next UTC day's key.

The monthly budget rollover (`budget-period-cron.service.ts`) claims
`claimOnce(BudgetPeriodRollover, ownerUserId, "<YYYY-MM>")` inside each owner's
`withUserContext` before touching that owner's budgets, so a losing replica
skips the owner rather than racing it budget by budget. The claim is per owner
because `job_claims.user_id` is a `NOT NULL` foreign key to `users` -- there is
no deployment-wide claim through `JobClaimService` -- and per owner is also the
unit the rollover works in. It is **not** the record that the rollover happened
-- section 6's rule, and `JobClaimService`'s own header -- so the cron hands it
back with `releasePermanentClaim` whenever the owner's pass did not complete,
which is any budget of theirs that failed with something other than
`NoOpenPeriodError`. Handing it back cannot roll a month over twice: the
guarded writes underneath are what enforce "once", and a second pass over an
owner already rolled over finds no expired OPEN period and does nothing. Those
writes stay exactly as they were, as the second wall: `closePeriod` locks the OPEN period row, and the next period is
`ON CONFLICT (budget_id, period_start) DO NOTHING RETURNING`. What the claim
changed for the report is that a loser no longer reaches `closePeriod` at all,
and the residual case -- two processes on one replica during a rollout -- raises
a named `NoOpenPeriodError` the cron counts as a skip rather than as a failure.

The bond Refresh (`bonds/bond-series.service.ts` `fetchProgramOffer`, reached by
a linked security's Refresh) claims `fetch_sync` rows through
`FetchSyncService.claim` as a rate limit, never as the record that anything
happened: `bond-program-refresh:<country>|<program>` for
`PROGRAM_REFRESH_INTERVAL_MS` (90 s) and, for each history series it asks for,
`bond-series-attempt:<country>|<code>` for `BACKFILL_ATTEMPT_INTERVAL_MS`
(24 h). Neither lease is handed back: its expiry is the interval, so one
program is refreshed at most once per interval and a series the source refused
is asked for at most once a day, on any replica. A lost claim answers an empty
run, never an error. The writes underneath are idempotent (the series store
above), so the claim bounds cost to the issuer's site and is not what keeps the
catalog correct; its progress (`fetch_sync.progress`) is written only under the
lease token (`FetchSyncService.reportProgress`).

### Gaps

Each row is a place where the rules above are not currently met. A row leaves
this table when a mechanism lands, not when someone judges the window small.

| Value or operation | Current state | Rule breached |
| --- | --- | --- |
| `accounts.current_balance` | Three postures coexist on one column: a lock-free atomic delta (`updateBalance`, `import-context.updateAccountBalance`), an unlocked read-then-write absolute recompute (`recalculateCurrentBalance`, the hourly `applyDueTransactionBalances`, `import-post-processing`, `write-transactions`, `action-history.recalculateBalance`), and a pessimistically locked read-then-write (`update`, `close`). A delta committing between a recompute's SELECT and its UPDATE is silently discarded. | CONC-001, CONC-003 |
| `holdings.quantity` / `average_cost` | Every mutation path is a JavaScript read-modify-write inside a transaction with no lock and no atomic delta. `UNIQUE(account_id, security_id)` prevents duplicate rows and does nothing about a lost update to the same row. | CONC-001 |
| Budget rollover after a failed owner pass | The claim is handed back, so a failure is no longer recorded as a success -- but nothing re-runs it inside the month. `budget-period-cron` is `0 0 1 * *`, so there is no later tick, and the request path has no repair: `getOrCreateCurrentPeriod` has **no production caller**, and would return a previous month's still-OPEN period unchanged if it had one. The owner's previous period therefore stays OPEN until the next month's tick, which closes it and creates the month it runs in -- skipping the month that was missed. Closing it needs either a request-path repair with a caller, or a tick frequency that gives the claim somewhere to be retried. | CONC-006 |
| Logout vs rotation | Logout's family revoke is an unlocked bulk `UPDATE`. It happens to be safe because `isRevoked = true` is idempotent and the end state is order-independent -- but this is a property of the value, not a protocol, and it stops holding the moment logout writes anything else. | CONC-003 (tolerated; document, do not copy) |
| MNY import retry after a committed write | `writeAll`'s transaction commits before post-processing, verification, staged-file deletion and the terminal status update. A failure in that window leaves committed rows behind a retryable job, and a retry re-parses with fresh UUIDs. No checkpoint, run id, or per-record key. See INV-IMPORT-002. | CONC-006, CONC-007 |

Refresh-token rotation is worth reading as a positive finding rather than a gap,
with two corrections the 2026-10 audit forced. The loser blocks on the family
lock, then sees the winner's committed `isRevoked`; inside the rotation grace it
is answered with an access token only (two tabs of one browser), and outside it
it is reuse and the family is revoked. A concurrent double-rotation therefore
ends in exactly one live successor, never two. The reuse revocation commits
before the 401 is raised: it used to be thrown inside the transaction, which
rolled back the revocation it reported (A26-H01, INV-AUTH-001).

The MNY import job deserves a more careful verdict than either column allows. It
has the most complete protocol in the codebase for the races it was built to
handle -- a partial unique index for exclusivity, a conditional claim for the
worker, a heartbeat with a reaper for a dead worker -- and it is the only workflow
with real two-connection tests. Those two facts are related, and the tests are why
the `returnedRows` bug was found. What it does not have is a protocol for the
window *after* its own write commits, which is the row added above. A workflow can
be the best-defended one in a codebase against the failures it anticipated and
still be undefended against the one it did not.

## 9. Test obligation

A concurrency mechanism that has only unit tests has not been tested. A mocked
repository can be made to return whatever the "lost the race" branch needs,
which makes that branch testable, tested, and dead -- the `returnedRows` bug
above survived exactly that way, and `gem-price.integration.spec.ts` records the
same lesson: with a mock, "every lost-race branch was dead, tested and
unreachable."

Anything claiming a property of PostgreSQL -- statement snapshots, row-lock
ordering, partial-index arbitration, one-winner CAS -- needs a test that opens
two real connections and interleaves them.
`backend/test/integration/mny-import-job.integration.spec.ts` is the pattern to
copy; it states its own rationale: these are "properties of Postgres, not of the
service". `docs/verification-contract.md` records which invariant requires
which kind of test, and `docs/testing-contract.md` section on asynchronous and
concurrent operations lists the interleavings to pick from.

## SimpleFIN credential and request-budget writers

SimpleFIN first credential writes serialize on the existing users row, then lock the user/provider credential before replacement. Request reservations take the users row FOR KEY SHARE before that same credential row (the lock their INSERT's foreign key takes anyway, moved ahead of the credential so a reservation and a discovery holding the user FOR UPDATE cannot deadlock), and local removal locks the credential row. Reservations count and insert inside one withScopedDb transaction; HTTP callers must await its commit, and reserve rejects an already-active database transaction. No HTTP is performed by these storage services. The real PostgreSQL/RLS simplefin-storage integration suite exercises simultaneous first saves, the last of 24 rolling request slots, replacement retaining spent quota, and foreign-owner refusal.

### SimpleFIN setup and discovery

Setup/removal take JobClaimType.SimplefinSetup with key setup and a two-minute lease. Setup additionally records token:<SHA-256 claim URL> before HTTP. Persistence locks the live, matching lease row first, then the user, then the credential; a stale holder is refused. Cleanup uses the lease token and cannot release a successor. Discovery HTTP runs outside a scoped transaction after its committed budget reservation. Reconciliation locks the owner row, then the owned credential, verifies the current Access URL, and only then updates institution/account metadata. The owner lock serializes first-discovery inserts across replicas; no in-process lock or guessed matching participates. Missing IDs retain their historical rows and mappings and disable automatic sync for review.

### Comparing shared command and upload fingerprints

Shared command replay and attachment upload replay compare stored SHA-256 digests
with `tokenHashesEqual` (`backend/src/auth/crypto.util.ts`). This uses
`crypto.timingSafeEqual` after checking byte lengths, including for a changed
payload sharing a long prefix with the original digest. Preserve the existing
lock, receipt lookup and conflict response; the comparison does not authorize
access or replace the transaction.
