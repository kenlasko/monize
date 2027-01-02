# Spec: KMyMoney sync (incremental re-import of a whole KMyMoney file)

Status: **approved; implemented** (issue kenlasko/monize#2982, work packages WP1 to WP7 and WP9 of
`docs/future-plans/kmymoney-sync-tasks.md`). Scope from issue kenlasko/monize#2977 ("Incremental KMyMoney Import /
Synchronization"). The maintainer agreed the eight recommendations on the issue: the existing import
screen detects a file it has seen and syncs; the match is kept in new key tables; a profile imported
before this feature needs one start-fresh import; an edit made in KMyMoney is applied only to a row
Monize has not changed; nothing is deleted; new investment rows are imported and edited ones reported;
other entities are created when new and otherwise left alone; this spec and its plan come before code.
Everything below that goes past those eight answers is listed in section 12 for approval.

Owner: import. Related: INV-IMPORT-001, INV-IMPORT-002, INV-BALANCE-001, INV-CACHE-001,
INV-TRANSFER-001, `docs/specs/kmymoney-import.md` ("the import spec"), `docs/kmymoney-data-model.md`
("the reference"), `docs/future-plans/kmymoney-sync.md` (the plan) and
`docs/future-plans/kmymoney-sync-tasks.md` (the work packages).

---

## 1. What this adds

A person who keeps using KMyMoney while moving to Monize exports nothing special: KMyMoney has no
incremental export, so they upload the whole `.kmy` file again, as often as they like. Monize
recognises the file, works out what changed since the last upload, shows it, and writes only that:

- a KMyMoney transaction Monize has not seen is **added**;
- a KMyMoney transaction that changed since it was imported is **updated** in Monize, provided nobody
  changed it in Monize since, it is not reconciled in Monize, and its shape is the same (section 5.3);
  otherwise it is a **conflict**: reported once, and Monize's version is kept;
- a KMyMoney transaction that is unchanged is left alone, whatever was done to it in Monize;
- a transaction deleted in KMyMoney is **reported** once and kept in Monize;
- accounts, categories, payees, tags, securities and schedules new in KMyMoney are created as the
  import creates them today; the ones Monize already has keep their Monize settings, and a rename in
  KMyMoney does not create a second one;
- prices and exchange rates are added for dates Monize does not have.

The first import of a file is the first sync: from this release on, every KMyMoney import records the
keys this spec needs, so the second upload of the same file syncs.

### Non-goals (v1)

- Deleting anything in Monize because it was deleted in KMyMoney (agreed answer 5).
- Rewriting an investment row that changed in KMyMoney (agreed answer 6): it is a conflict.
- Changing an existing account's, category's, payee's, tag's, security's or schedule's settings from
  the file, including closing an account closed in KMyMoney (agreed answer 7).
- Matching a profile imported before this release row by row (agreed answer 3): it starts fresh once.
- Syncing in the other direction (Monize to KMyMoney), or syncing a Microsoft Money file.
- Remembering a person's per-account include choices between uploads (section 6.4).
- Comparing synced rows with hand-entered or bank-synced rows as possible duplicates (INV-IMPORT-004
  does not cover the KMyMoney import today and this spec does not extend it).

## 2. Format facts the design relies on

| Fact | Reference | Consequence here |
|---|---|---|
| The file-level `KEYVALUEPAIRS` carries `kmm-id`, a `{uuid}` naming the file (`MyMoneyFile::storageId`), created by `fixFile_3`, so every file at fix version 4 or later that KMyMoney itself wrote has one | 2.3, 13.1 | The file's identity (4.1). A file without one cannot be synced (4.2) |
| Account ids (`A000123`), payee ids (`P000012`), tag ids, security ids, schedule ids and transaction ids (`T000000000000000123`) are opaque strings KMyMoney allocates once and keeps; editing an object keeps its id | 3.4 | Keys (4.3) |
| Ordinals, and therefore the import's numbered handles (`acct-<ordinal>`, `TRN` handles), are positions in the file and move when anything is added before them | 3.4, import spec 4.6 | A key is never a handle or a `MappedAccount.key` |
| Split ids are renumbered on load (`S0001`...) and are not identities | 3.4 | A split is identified only through its transaction and position |
| A transaction carries no modification date (`entrydate` is when it was entered) | 6.1 | A change is found by comparing content with what was imported (4.4) |
| Matching an imported transaction with one entered by hand keeps the hand-entered one (its id) and deletes the imported one, whose copy lives on in the kept split's `kmm-matched-tx` KVP | 6.8 | Seen here as one transaction edited and one deleted |
| A share move between investment accounts is two transactions, a RemoveShares and an AddShares, which the import pairs (`pairShareTransfers`, import spec 5.7.4) | 7.5 | A pair can straddle two uploads (5.6) |

## 3. Terms

- **Sync file**: one KMyMoney file this user has imported, identified by its `kmm-id`.
- **Key**: the KMyMoney id of a transaction (or entity) within a sync file.
- **Group**: the top-level Monize rows one KMyMoney transaction produced: one row for an ordinary
  transaction, two for a transfer, the investment row and the cash row for a trade. A split parent
  counts as one row and its split children are part of it; the row a transfer split creates in the
  other account (`transaction_splits.linked_transaction_id`, written by `writeTransactions`) is a
  top-level row of the group in its own right, linked and counted like a transfer's second leg.
- **Source hash**: SHA-256 of the canonical form of the KMyMoney transaction (4.4).
- **Monize fingerprint**: SHA-256 of the canonical form of the group's Monize rows as they are in the
  database (4.5).

## 4. Identity and storage

### 4.1 The file's identity

The reader collects the file-level `kmm-id` (today it reads `kmm-baseCurrency` from the same
`KEYVALUEPAIRS` and drops the rest) into `KmyFileInfo`. It is normalised by stripping the braces and
lowercasing; anything that is then not 36 characters of hex digits and hyphens in the 8-4-4-4-12 layout
reads as absent.

### 4.2 What the upload is

Decided at parse time for the preview, and decided **again inside the import's write transaction** for
the commit, by the same function (`resolveKmySyncMode`). The request never says which mode it is, and
the start path does not decide it either: the start has only the staged file's id and the options,
and nothing about the file's identity is stored with the staged bytes. The job already re-reads and
re-parses the staged bytes (import spec K2), so it has the `kmm-id` when `writeAll` opens its
transaction, and every decision that depends on the mode (the gate of 6.3, the content hash of 6.6)
is made there. No column is added to `import_staged_files`.

| `kmm-id` | `kmy_sync_files` row for (user, `kmm-id`) | The user's keyless marker (4.3) | Mode | Preview notice |
|---|---|---|---|---|
| present | yes | any | **sync** | `kmySyncKnownFile` with the last sync date |
| present | no | no | **first import** (records keys) | none |
| present | no | yes | **first import**, gated (6.3) | `kmySyncPreviousImportWithoutKeys` |
| absent | no | no | **import without keys** | `kmySyncNoFileIdentity` |
| absent | no | yes | **import without keys**, gated (6.3) | `kmySyncNoFileIdentity` and `kmySyncPreviousImportWithoutKeys` |

A job whose options have "start fresh" (`wipeExistingData`) is always a first import (or an import
without keys) and never gated: the wipe runs at start, before the job, and removes the sync tables,
the marker included, with everything else (6.5). The resolver reads that option from the job, not
from the database, so the order of the wipe and the resolution does not matter.

A profile with a sync file under a different `kmm-id` gets the notice `kmySyncOtherFile` ("This is not
the KMyMoney file you synced on {date}"): a person who recreated their KMyMoney file would otherwise
get a second copy of everything without warning. It does not gate the start; two KMyMoney books into
one profile is legitimate.

### 4.3 Key tables

One migration, four user-owned tables in the RLS **Direct** bucket (each has `user_id` and the
uniform policy), all included in the backup (section 9). Column types follow the existing tables. No
column references `import_jobs`, which the backup does not carry.

```sql
CREATE TABLE kmy_sync_files (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kmm_file_id VARCHAR(36),                   -- normalised kmm-id (4.1); NULL is the keyless marker
  last_synced_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_kmy_sync_files_user_file UNIQUE (user_id, kmm_file_id)
);
-- At most one keyless marker per user (UNIQUE above treats NULLs as distinct).
CREATE UNIQUE INDEX uq_kmy_sync_files_user_keyless ON kmy_sync_files(user_id) WHERE kmm_file_id IS NULL;

-- One row per Monize entity a KMyMoney id produced. Exactly one target column is set and it is the
-- one the kind names.
CREATE TABLE kmy_sync_entities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL,                 -- account | category | payee | tag | security | schedule
  kmy_id VARCHAR(100) NOT NULL,              -- e.g. A000123; a synthesized cash side is A000123#cash
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  category_id UUID REFERENCES categories(id) ON DELETE CASCADE,
  payee_id UUID REFERENCES payees(id) ON DELETE CASCADE,
  tag_id UUID REFERENCES tags(id) ON DELETE CASCADE,
  security_id UUID REFERENCES securities(id) ON DELETE CASCADE,
  scheduled_transaction_id UUID REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
  CONSTRAINT ck_kmy_sync_entities_one_target CHECK (... kind matches the one non-null column ...),
  CONSTRAINT uq_kmy_sync_entities_key UNIQUE (sync_file_id, kind, kmy_id)
);

CREATE TABLE kmy_sync_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
  kmy_transaction_id VARCHAR(100) NOT NULL,
  hash_version SMALLINT NOT NULL,            -- canonical form of 4.4 and 4.5; 1 in this release
  source_hash CHAR(64) NOT NULL,
  monize_fingerprint CHAR(64) NOT NULL,
  row_count SMALLINT NOT NULL,               -- rows the group had when last written or acknowledged
  source_deleted_at TIMESTAMPTZ,             -- set when a sync first finds the key missing (5.2)
  synced_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_kmy_sync_transactions_key UNIQUE (sync_file_id, kmy_transaction_id)
);

-- The group: one row per top-level Monize row. ON DELETE CASCADE removes the link when a person
-- deletes the Monize row, which is how 5.2 sees "deleted in Monize".
CREATE TABLE kmy_sync_transaction_rows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sync_transaction_id UUID NOT NULL REFERENCES kmy_sync_transactions(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
  investment_transaction_id UUID REFERENCES investment_transactions(id) ON DELETE CASCADE,
  CONSTRAINT ck_kmy_sync_transaction_rows_one_target
    CHECK (num_nonnulls(transaction_id, investment_transaction_id) = 1)
);
```

**The keyless marker** is the `kmy_sync_files` row with a NULL `kmm_file_id`. It says "this profile
holds KMyMoney data no key describes", which is what the gate of 6.3 needs to know, exactly:

- the migration inserts one for every user with a committed KMyMoney job (`import_jobs` with
  `source_format = 'kmy'` and `data_committed = true`), since every such import predates the keys;
- an import without keys (4.2) inserts one (`ON CONFLICT DO NOTHING`);
- the start-fresh wipe and a Settings "delete my data" delete it with the other sync rows.

`import_jobs` itself cannot answer the question: the wipe keeps a user's job history (it only clears
`content_sha256`, `releaseCommittedContent`), so "has a committed KMyMoney job" stays true after the
data it wrote is gone. The marker has no entities or transactions under it.

Every foreign key column gets an index (a cascade from `transactions` or `accounts` otherwise scans
the table, as the comment on `bank_sync_imported_transactions` explains). Each new column referencing
`accounts(id)` is classified `part` in `ACCOUNT_REFERENCES`
(`backend/src/accounts/account-references.ts`): the mapping is the account's own bookkeeping and goes
with it; a delete is still refused by the account's transactions.

A transaction's key is its KMyMoney id; a second copy of an id the reader keeps under another post
date is keyed `<id>@<postDate>`, the first copy in the file keeping the bare id. An id (or key) longer
than the 100-character key columns is stored as `sha256:<hex>` of it.

`transactions.external_id` is **not** used: it is the API's idempotency key, unique per account, and
cannot carry the file identity, the hashes or a group spanning two accounts.

### 4.4 Source hash (canonical form, version 1)

Over the raw transaction **after** `applyKmyFileFixes` and `applyKmyNameFixes`, so that what is
hashed is what is mapped. UTF-8 JSON of an array, no whitespace, fields in this order:

`[postDate, memo, commodity, [split...]]`, each split `[account, payee, value, shares, price, action,
reconcileFlag, reconcileDate, memo, number, sortedTagIds]`, splits in document order, rationals as
their canonical `num/den` text, absent values as `null`.

Not hashed: `entrydate`, `bankid`, cost centers, KVPs and split ids (none is imported, and split ids
are renumbered). A change to an entity the transaction references (a payee renamed, an account moved)
does not change the hash: it is not an edit of the transaction, and entity settings stay Monize's
(agreed answer 7).

The canonical form is frozen per `hash_version`. A release that changes it adds version 2 and keeps
the version 1 function to compare stored version 1 hashes; a version it cannot compute is treated as
**changed** and goes through 5.3, which only updates a row Monize has not touched.

### 4.5 Monize fingerprint (canonical form, version 1)

Read from the database by one path (`readKmySyncRows`, then `kmySyncFingerprintOf` over the group), used both when a group is written
and when it is classified, never from the mapped model. Rows in id order; for each:

- `transactions`: `account_id`, `TO_CHAR(transaction_date, 'YYYY-MM-DD')`, `amount::text`,
  `currency_code`, `exchange_rate::text`, `status`, `reconciled_date`, `payee_id`, `category_id`,
  `description`, `reference_number`, `is_transfer`, `linked_transaction_id`, its tag ids sorted, and
  its split children in id order (`kind`, `category_id`, `transfer_account_id`,
  `linked_transaction_id`, `amount::text`, `memo`, tag ids sorted);
- `investment_transactions`: `account_id`, `action`, the date, `security_id`, `quantity::text`,
  `price::text`, `commission::text`, `total_amount::text`, `description`, `transaction_id`.

Numerics are read as text so the fingerprint never passes through a float (the "A raw `SELECT` of a
DATE or numeric" rule in `backend/CLAUDE.md`). Running balances, `updated_at` and attachment links are
not part of it: they change without anyone editing the row's content (`updated_at` is touched by
balance and rule bookkeeping), and an attachment survives an in-place update.

`payee_name` is not part of it either. Renaming a payee rewrites `payee_name` on every transaction
that payee holds (`PayeesService`), so a fingerprint that included it would turn one rename into a
conflict on every one of those rows; `payee_id` already carries which payee the row has. The other
bulk rewrites cannot be left out the same way, because the column they touch is the person's own
choice for the row: merging or deleting a payee or a category, or deleting a tag, changes `payee_id`,
`category_id` or the tag set on many rows at once, and a later KMyMoney edit to any of those rows is a
`changedInMonize` conflict (section 12, item 7).

The fingerprint is taken **after** the transaction-rules pass and the payee extras, inside the
import's transaction: what a rule did at import time is part of the row as synced, not a later edit.

## 5. Classification

### 5.1 Who classifies

`classifyKmySync` is pure: it takes the mapped file, the parsed raw file's transaction ids and source
hashes, and the stored key rows with their current fingerprints and row counts, and returns one
outcome per KMyMoney transaction and per stored key.

Only a group whose stored source hash differs from the file's (rows 4 to 9 of 5.2) can be written,
so only those groups are fingerprinted, and in the commit only those are locked. Every other stored
key needs its source hash, which is in `kmy_sync_transactions`, and, for rows 10 and 11, the number
of rows still linked, one grouped count; neither reads a transaction row. A sync of a large book in
which ten transactions changed fingerprints ten groups.

The preview calls the classifier over a read with no lock. The commit calls it again inside the write
transaction, after taking the locks of 6.2 for the differing groups and re-reading their fingerprints
under them (CONC-011: lock, then decide). The commit's answer is the one that is written and
reported; a group a person edited between preview and commit therefore moves from "update" to
"conflict", never the other way.

### 5.2 Truth table

Evaluated top to bottom; the first matching row wins. "Rows present" is the number of
`kmy_sync_transaction_rows` still linked.

| # | In the file | Key stored | Source hash | Monize side | Outcome | Written |
|---|---|---|---|---|---|---|
| 1 | yes, and the mapper writes at least one row for it | no | | | `new` | the group, its key and its rows (6.1) |
| 2 | yes | yes, `source_deleted_at` set | | | as rows 3 to 9, and `source_deleted_at` cleared | |
| 3 | yes | yes | equal | | `unchanged` | nothing (a Monize edit is kept silently) |
| 4 | yes | yes | differs | rows present < `row_count` | conflict `deletedInMonize` | key acknowledged (5.4) |
| 5 | yes | yes | differs | fingerprint differs | conflict `changedInMonize` | key acknowledged |
| 6 | yes | yes | differs | a row has status RECONCILED | conflict `reconciledInMonize` | key acknowledged |
| 7 | yes | yes | differs | the group has an investment row, or the new mapping does | conflict `investmentChanged` | key acknowledged |
| 8 | yes | yes | differs | shape differs (5.3) | conflict `shapeChanged` | key acknowledged |
| 9 | yes | yes | differs | | `updated` | the rows in place (6.2), key refreshed |
| 10 | no | yes, `source_deleted_at` null, rows present > 0 | | | `deletedInKmy` | `source_deleted_at` set |
| 11 | no | yes, otherwise | | | nothing | nothing |
| 12 | yes, and the mapper writes no row for it (an opening-balance transaction folded into the account, a skipped or unimported row, an account the person excluded) | no | | | not a sync outcome, and not counted as `new` | nothing; the import's own warnings say why, as today |

An opening-balance transaction folded into its account's opening balance (row 12) is the one
exception to "no key": the commit records its key with no rows, so a later upload in which the fold no
longer applies (a transaction dated before it was added) finds it `unchanged` instead of writing it a
second time; a still-folded key whose hash changed is `unchanged` too, its difference being the
opening balance's own report (6.5).

Rows 1 and 12 are disjoint by the mapper's output, so the order between them does not matter. A
stored key whose transaction the mapper now writes no row for (its account excluded since, say) is a
changed shape when its hash differs (row 8) and `unchanged` when it does not.

Row 6 reads the Monize status, whoever set it: a row KMyMoney marked reconciled and the import wrote as
RECONCILED is reconciled in Monize too, and a reconciled row is never rewritten by a file.

### 5.3 Same shape

A changed transaction is updated in place only when the new mapping has the same shape as the group:
the same number of top-level rows, each on the same Monize account (through the account map, 6.4), the
same `isTransfer` on each, the same number of splits on each, and each split of the same kind
(category or transfer) and, for a transfer split, the same transfer account. Amounts, the date, the
payee, categories, memos, the description, the reference, the status, the reconciled date, the
exchange rate and tags may all differ.

Anything else (a split added or removed, a transaction moved to another account, a category row turned
into a transfer) is `shapeChanged`: an in-place update would have to delete and re-create rows, and a
re-created row loses its id and with it every link a person made to it in Monize (attachments, a
bill's posted occurrence, a shared expense).

### 5.4 Acknowledging a conflict

Agreed answer 4: Monize's version is kept and the conflict is reported. So that the same difference is
not reported on every upload, a committed sync **acknowledges** it: the key's `source_hash` becomes the
file's, `monize_fingerprint` and `row_count` are re-read from the current rows, and `synced_at` is
updated. A later edit in KMyMoney is then a new difference and is classified afresh. The report says,
per conflict, what KMyMoney now has (date, amount, payee, account) so the person can bring Monize into
line by hand.

`deletedInKmy` is reported once in the same way: `source_deleted_at` records that it was reported. If
the transaction comes back (an undo in KMyMoney), row 2 clears it.

### 5.5 Numerical example

Chequing (CAD), opening balance 0. First import of `book.kmy` writes three keys:

| Key | KMyMoney | Monize |
|---|---|---|
| T...001 | 2026-11-02, -45.00, Groceries | same |
| T...002 | 2026-11-05, -120.00, Hydro | same |
| T...003 | 2026-11-10, 2000.00, Salary | same |

Balance 1835.00. Then, in KMyMoney: T...002 becomes -125.40; T...004 is added (2026-11-15, -60.00, Gas);
T...003 is deleted. In Monize: T...001's description is edited. The second upload of `book.kmy`:

| Key | Outcome | Effect on the balance |
|---|---|---|
| T...001 | `unchanged` (row 3): KMyMoney did not change it; the Monize edit stays | 0 |
| T...002 | `updated` (row 9): the amount delta is `roundMoney(-125.40 - (-120.00), 4)` = -5.40 | -5.40 |
| T...003 | `deletedInKmy` (row 10): reported, kept | 0 |
| T...004 | `new` (row 1) | -60.00 |

Monize's balance: 1835.00 - 5.40 - 60.00 = **1769.60**. KMyMoney's balance is -230.40. The
verification report (import spec section 6) shows the account with a difference of 2000.00, and the
sync summary names T...003 as kept in Monize after its deletion in KMyMoney. Uploading the same file a
third time writes nothing and reports nothing new: T...003 has `source_deleted_at` set (row 11 after
row 10 fired once).

Had the person edited T...002's amount in Monize to -121.00 before the upload, row 5 would fire: the
row keeps -121.00, the conflict reports "KMyMoney has -125.40", and the key is acknowledged.

### 5.6 Share transfers that straddle two uploads

`pairShareTransfers` runs over the whole mapped file, as today. When exactly one row of a pair is
`new`, the new row is written as its unpaired action (ADD_SHARES or REMOVE_SHARES, its cost basis as
the import computes for an unpaired row) and raises the warning `kmySyncTransferPartnerSynced` naming
the security, the date and both accounts. Linking it to the row an earlier sync wrote would change that
earlier row's action, which agreed answer 6 rules out.

## 6. Writing

One `withScopedDb` transaction, the existing `writeAll` shape, under the existing job fence and
INV-IMPORT-001 (one active import per user). Sync mode changes the inputs to the writers, not the
writers' rules.

### 6.1 New groups

The `new` transactions and investment rows, and only those, go through `writeTransactions`,
`applyImportRules`, `writeInvestments` and the holdings rebuild exactly as an import writes them,
with the entity ids of 6.4. Each group's key, rows, source hash and fingerprint are inserted after the
rules pass and the payee extras. A key insert that conflicts with `uq_kmy_sync_transactions_key` aborts
the transaction: under the one-active-import index that can only be a concurrent writer this spec did
not foresee, and the abort is what keeps a retry from doubling a row (INV-IMPORT-002).

### 6.2 Updated groups

**Locks, in this order**, taken once for all the differing groups, before `writeTransactions` or any
other write of the job, and following `docs/concurrency-and-idempotency.md` section 5:

1. `lockHoldingScope` over the user's investment accounts, as the first statement of the
   transaction, whenever the job will write an investment row (the same rule the CSV/QIF import
   follows there). In-place updates never touch an investment row (5.2 row 7), so this lock is the
   new rows' and the rebuild's.
2. The accounts every differing group's rows are on, and the transfer accounts of their splits, read
   unlocked first, together with the mapped accounts a row whose key is not stored lands in (6.5
   credits those in place), locked with `lockAccountsForBalanceWrite(manager, ids, userId)` in one
   ascending pass. A mapped account the sync writes nothing new into is not locked.
3. The groups' `transactions` rows, `SELECT ... FOR UPDATE` ascending by id; then their
   `transaction_splits`, ascending by id.

A row whose account changed between the unlocked read and the lock has a fingerprint that differs
from the stored one, so it is a conflict and nothing of it is written; the lock set never needs to
grow after the fact.

**Then, per group**, rows in id order:

1. The changed fields of section 5.3 are written on the existing row (`repo.update({ id }, {...})`
   with only those columns, CONC-008), and on its split children by position.
2. The balance moves by the row's change in **contribution**: `contribution(new) - contribution(old)`,
   rounded with `roundMoney(..., moneyDecimalsFor(places))` for the account's currency, through the
   atomic `UPDATE accounts SET current_balance = current_balance + $1 WHERE id = $2`. A row's
   contribution is its amount when it moves the ledger (`LEDGER_MOVEMENT_PREDICATE`, so a VOID row,
   INV-TRANSFER-001) and is dated on or before the user's today (`todayYMD()`, the date
   `ImportPostProcessingService` and `AccountsService.recalculateCurrentBalance` use), and 0
   otherwise. So a row that moves from the future into the past adds its whole amount, one that moves
   the other way removes it, a VOID row moves nothing before or after, and a row that becomes VOID
   removes what it contributed.
3. The other rows of the group follow the same rule in their own accounts and currencies: a
   transfer's second leg, and the far row of a transfer split, whose amount is the far side the
   mapper produced for the new version (import spec 5.6.3 and 5.6.4), never the negated split amount
   recomputed here.
4. Tags are replaced on the row and its splits with the file's.
5. The row joins the transaction-rules pass with the new rows: an updated row is an imported row again.

Then the key's source hash, fingerprint and row count are refreshed. Every account touched joins the
job's `affectedAccountIds`, recomputed by `ImportPostProcessingService` after the commit (INV-CACHE-001).

### 6.3 Gated starts

A first import or an import without keys into a profile with the keyless marker (4.2, 4.3) is
**gated**: it writes only when the job's options have `wipeExistingData` or the new boolean
`importAlongside` (`MnyImportOptionsDto`, optional, default false). A sync is never gated: its keys
say exactly which rows are already there.

The gate is decided in one place, inside `writeAll`'s transaction, after `resolveKmySyncMode` and
before the first write (a rejected command must not already have written). A refused job throws a
non-retryable `KmySyncNeedsStartFreshError` before anything is written, so the transaction has nothing
to roll back and the job fails with `errorKey` `kmySyncNeedsStartFresh` and `dataCommitted` false. The
start path does not refuse it: it has no `kmm-id` to decide with (4.2).

The preview carries `needsStartFresh` from the same resolver, so the wizard never sends a start that
will fail: it pre-ticks "start fresh" and offers "This is a different KMyMoney file; import it
alongside" as the alternative, and keeps the start button disabled until one is chosen. The job's own
check is what holds; the wizard is the courtesy.

### 6.4 Entities

For each KMyMoney account, category, payee, tag, security and schedule the file maps:

| Mapping for its id in `kmy_sync_entities` | Outcome |
|---|---|
| present, target exists | the target's id is used; the target is **not** modified (name, type, currency, closed state, institution, payee aliases and default category, security symbol and settings, schedule amount and dates) |
| absent | the existing writer's find-or-create by name runs as today and the result is recorded |

A cascade-deleted mapping (the person deleted the entity in Monize) reads as absent; a deleted
account with KMyMoney transactions cannot have been deleted (its rows refuse the delete), so this is
only ever an empty account, re-created if the file still has it.

Consequences, each named so the review can disagree:

- An investment account maps its brokerage side under its own id and its cash side under its
  KMyMoney brokerage account's id, or under `<id>#cash` when the cash side was synthesized (import spec
  5.2.2). Stock accounts (type 15) map to securities, not accounts.
- A category's mapping is by its KMyMoney account id, so a category moved under another parent in
  KMyMoney stays where it is in Monize.
- A mapped security keeps its Monize currency even where KMyMoney's differs (imported before the
  currency was part of the match, or changed in Monize since). New trades and prices are still written to
  it with the file's figures, and the commit reports `kmySyncSecurityCurrencyDiffers` naming the security
  and both currencies; a sync that adds neither reports nothing (INV-PRICE-001).
- `writePayeeExtras` and `writeLoans` run only for payees and loan accounts this sync created.
- A schedule (bill) is created only when new. A mapped bill's next due date is not advanced; the
  preview reports a mapped bill whose KMyMoney next due date is later than Monize's
  (`kmySyncScheduleBehind`), so a person does not post an occurrence KMyMoney already entered (that
  posted row would then arrive again as a new KMyMoney transaction). See section 12, item 3.
- Account include choices (`options.accounts`) apply to accounts that are not mapped yet; a mapped
  account is always included. An excluded new account's transactions are not written and carry no key,
  so the next upload offers it again.

### 6.5 Prices, rates, balances, closures, verification

- **Prices**: in sync mode `writeSecurityPrices` inserts with `ON CONFLICT (security_id, price_date)
  DO NOTHING` (today `DO UPDATE`, which would overwrite a provider's close with the file's). The first
  import keeps `DO UPDATE`.
- **Exchange rates**: unchanged (`DO NOTHING` already).
- **Balances**: `writeAccountBalances` already skips a reused account; in sync mode every mapped
  account is reused, so their balances come from 6.1 and 6.2's atomic updates and the post-commit
  recompute. A new account gets the file's balance as today.
- **Opening balance**: a mapped account whose mapped `openingBalance` differs from Monize's
  `opening_balance` is reported (`kmySyncOpeningBalanceDiffers`, with both figures) and not changed.
- **Closures**: applied to new accounts only (`applyDeferredClosures`).
- **Verification**: the report compares every mapped and new account, as today; the sync summary
  explains that a kept conflict or deletion is a legitimate difference.
- **Wipe**: `UsersService.deleteData` deletes the four tables with the rest, the keyless marker
  included, so a start-fresh import starts a new sync history and is not gated. A Settings "delete my
  data" does the same.

### 6.6 The duplicate-file refusal

The start-time refusal over committed bytes (`MnyImportJobService.create`, INV-IMPORT-002) is
**unchanged** and applies to every KMyMoney start, because the start cannot tell a sync from a first
import (4.2). It refuses only bytes a job of this user recorded, and only a first import records
them, so it refuses re-uploading the exact bytes of a first import. Nothing is lost by that: those
bytes hold nothing the profile lacks.

What changes is what a sync job records. `markDataCommitted` gains a parameter that says whether to
copy the staged file's hash into `content_sha256`; `writeAll` passes `false` in sync mode, decided in
the same transaction as the mode. A sync's bytes are therefore never recorded, a later upload of the
same bytes is not refused at start and is a no-op by key (every group `unchanged`), and
`idx_import_jobs_committed_content` never aborts a sync. The keys are this mode's retry guarantee: a
retried or repeated sync finds its own keys and writes nothing twice (INV-IMPORT-005).

## 7. Preview and result

`MnyPreview` gains an optional `kmySync`, set only for a KMyMoney file (the Money path is unchanged):

```ts
interface KmySyncPreview {
  mode: "sync" | "firstImport" | "withoutKeys";
  lastSyncedAt: string | null;           // ISO, sync mode only
  otherFileSyncedAt: string | null;      // 4.2 kmySyncOtherFile
  needsStartFresh: boolean;              // 6.3: the keyless marker is present and the mode is not sync
  mappedAccountKeys: readonly string[];  // 6.4: accounts always imported, in their Monize currency
  counts: { new: number; updated: number; unchanged: number; conflicts: number; deletedInKmy: number };
  conflicts: readonly KmySyncRowSummary[];   // at most 200, sorted by date then account
  deletedInKmy: readonly KmySyncRowSummary[]; // at most 200
  openingBalanceDiffers: readonly { accountName: string; kmyAmount: number; monizeAmount: number; currencyCode: string }[];
  schedulesBehind: readonly { name: string; kmyNextDueDate: string; monizeNextDueDate: string }[];
}
interface KmySyncRowSummary {
  reason: "deletedInMonize" | "changedInMonize" | "reconciledInMonize" | "investmentChanged" | "shapeChanged" | "deletedInKmy";
  date: string; accountName: string; amount: number | null; currencyCode: string; payeeName: string | null;
  kmyDate: string | null; kmyAmount: number | null; kmyPayeeName: string | null; // what KMyMoney now has
}
```

The lists are capped so a first sync over a large book cannot produce a megabyte preview; the counts
are exact. `MnyImportResult` gains the same counts and lists, from the commit's own classification
(5.1). In sync mode the review step shows the sync panel above the existing warnings and hides the
counts that describe a whole-file import; the wipe option stays (it turns the upload back into a first
import, 4.2).

Every number a person reads goes through `useNumberFormat()`; every string is translated
(`import` namespace on the client; the job error key `kmySyncNeedsStartFresh` and the warning on the
server).

## 8. Invariants

Proposed, added to `docs/system-invariants.md` by the implementing PR with the status the tests earn:

- **INV-IMPORT-005, a KMyMoney transaction is written at most once per sync file.** Source of truth
  `kmy_sync_transactions`; enforced by `uq_kmy_sync_transactions_key` inside the import's
  transaction, so a retry, a repeated upload or a concurrent writer aborts rather than doubles.
- **INV-IMPORT-006, a sync never overwrites a Monize change.** A group is updated only when its
  fingerprint, read under the locks of 6.2 in the write transaction, equals the stored one, no row is
  RECONCILED, and the shape is the same; otherwise nothing of the group is written.

Touched and not weakened: INV-IMPORT-001 (the sync is an import job), INV-IMPORT-002 (6.1, 6.6),
INV-BALANCE-001 (atomic deltas of contribution, 6.2), INV-TRANSFER-001 (VOID moves nothing), INV-CACHE-001 (recompute
after the commit).

## 9. Backup, RLS, support backup

- **RLS**: the four tables are Direct; the migration ships each `CREATE POLICY` and
  `ENABLE ROW LEVEL SECURITY` (`database/CLAUDE.md`).
- **Backup**: exported and restored (not `INTENTIONALLY_EXCLUDED_TABLES`): a restored profile keeps
  its keys and its next upload syncs instead of doubling. Restored after the rows they reference
  (users, accounts, categories, payees, tags, securities, scheduled transactions, transactions,
  investment transactions); none references `import_jobs`, which the backup leaves out, so nothing
  has to be nulled on the way. The keyless marker is restored like any other row.
- **Support backup**: ids, kinds, dates and counts `keep`; `kmm_file_id`, `kmy_id` and
  `kmy_transaction_id` `keep` (opaque identifiers KMyMoney allocates, no personal content);
  `source_hash` and `monize_fingerprint` `drop` (a hash of a person's transaction content).
- **Demo clear** (`backend/src/database/demo-clear.ts`) classifies the four tables as cascading from
  the user's rows.

## 10. Missing data

| Missing | Behaviour |
|---|---|
| `kmm-id` | import without keys (4.2), with a notice saying the file cannot be synced and how to get one (open and save it in KMyMoney 5) |
| a mapped entity deleted in Monize | the mapping reads as absent; find-or-create by name (6.4) |
| a group's rows deleted in Monize | `deletedInMonize` when KMyMoney changed it (5.2 row 4), else `unchanged` (row 3) or nothing (row 11) |
| a hash version this release cannot compute | treated as changed; updated only if untouched in Monize (4.4) |
| a rate for an updated cross-currency leg | the import's own rule for that leg (import spec 5.6.4), never 1 for an unknown rate |

## 11. Tests

| Case | Kind | Where |
|---|---|---|
| Every row of the truth table 5.2, one case each, including row 2 and row 12; an opening-balance transaction is not counted `new` on any upload | unit | the classifier's spec |
| Source hash: stable across a re-save with new gzip bytes, an added transaction before it, split ids renumbered, `entrydate` changed; different on each hashed field | unit | the hash spec, over `kmy-raw-builders` fixtures |
| Fingerprint: equal for an untouched group; different after each fingerprinted column changes (split `kind` and `linked_transaction_id` included); not changed by a balance recompute, a rule pass already folded in, or a payee rename through `PayeesService`; changed by a payee merge | integration (real PostgreSQL) | sync integration spec |
| Only differing groups are fingerprinted and locked: a second connection holding `FOR UPDATE` on an unchanged group's row does not block a sync | integration, two connections | |
| A transfer split's amount edited in KMyMoney: the parent, its split and the far row in the other account are updated, and both balances move | integration | |
| Contribution deltas (6.2): a row moved from the future into the past, from the past into the future, a VOID row edited, a row made VOID; `current_balance` before the post-commit recompute equals the recompute's | integration | |
| Mode resolution 4.2, every row | unit and integration | |
| First import records keys for every written group and none for row 12 | integration | |
| Same file uploaded twice: nothing written, nothing reported, balances identical | integration | |
| The numerical example 5.5, balances asserted to the cent | integration | |
| A Monize edit between preview and commit turns `updated` into `changedInMonize` | integration, two connections | |
| A retry after a failure inside the write, and a repeated start, write nothing twice | integration, failpoint | beside the INV-IMPORT-002 cases |
| Start fresh clears the keys and the keyless marker; a delete-my-data clears them | integration | |
| The migration's backfill: a user with a committed KMyMoney job gets the keyless marker, one without gets none; re-applying the migration adds none | migration lint, `scripts/verify-schema.sh`, integration | |
| A gated job without `wipeExistingData` or `importAlongside` fails with `kmySyncNeedsStartFresh`, `dataCommitted` false and no row written; with either option it writes | integration | |
| A sync job leaves `content_sha256` null and a re-upload of its bytes syncs as a no-op; a re-upload of a first import's bytes is refused at start as today | integration | beside the INV-IMPORT-002 cases |
| Straddling share transfer 5.6 | unit and integration | |
| A mapped security in another currency: a new trade or a new price warns, a sync that adds neither does not, and the security is unchanged | unit and integration | |
| Prices: a provider's close on a date is kept by a sync, overwritten by a first import | integration | |
| RLS: the four tables return no other user's rows under enforcement | integration | `rls-enforcement.integration.spec.ts` buckets |
| Backup round-trip keeps the keys and the keyless marker; the next sync writes nothing | integration | `backup-restore.integration.spec.ts` |
| Review step: sync panel, counts, conflict and deletion lists, gated start, notices | frontend unit | |
| Upload the synthetic file, then an edited copy: one new row, one updated, one conflict | e2e | one spec |

Fixtures are synthetic: the import's `sample-synthetic.xml` (which carries a `kmm-id`) and an edited
copy built from it in the fixture builders; no real KMyMoney file is committed.

## 12. Decisions beyond the agreed answers (for approval)

1. **Conflicts are acknowledged on commit** (5.4), so each is reported once rather than on every
   upload. The alternative, reporting until the person resolves it, has no way to resolve it.
2. **In-place updates only for the same shape** (5.3); a changed shape is a conflict. Delete and
   re-create was rejected because it breaks every Monize link to the row.
3. **A mapped bill is not advanced** (6.4) and is reported when behind. Advancing an untouched bill's
   next due date to KMyMoney's is the natural v2, and would reuse the fingerprint idea for bills.
4. **The previous-import gate** (6.3) refuses a start unless the person starts fresh or says the file is
   a different one, rather than refusing outright: two separate KMyMoney books in one profile is
   legitimate.
5. **Prices: the provider's close wins** over the file's for a date both have (6.5).
6. **Keys are in the backup** (9).
7. **The fingerprint keeps `payee_id`, `category_id` and tags, and leaves out `payee_name`** (4.5). A
   payee rename is therefore invisible to the sync, but a payee or category merge or delete, or a tag
   delete, counts as a Monize edit of every row it touched: a later KMyMoney edit to one of those rows
   is a `changedInMonize` conflict, reported once, and Monize's version is kept. Leaving those columns
   out would let a KMyMoney edit overwrite a category the person chose in Monize, which agreed answer 4
   rules out.
8. **A keyless marker row** (4.3), backfilled by the migration, is what gates a first import into a
   profile that holds unkeyed KMyMoney data. The job history cannot say it, because a wipe keeps the
   jobs.
9. **The gate fails the job rather than refusing the start with a 409** (6.3), because only the job
   knows the file's identity; the wizard keeps the start disabled until a choice is made, so a person
   following the screen never sees the failure.
