# Spec: possible duplicates on bank sync and file import

Status: **approved to build.** Scope from issue kenlasko/monize#2233
("Detect duplicate transactions on bank sync/import"), which follows
discussion kenlasko/monize#2169 (a bill entered by hand, or posted from its
schedule, is imported again by bank sync). The maintainer agreed the matching
rule, the four actions, holding back on an unattended sync and the scope
(bank sync, then CSV, QIF and OFX, in one PR) on the issue.

Owner: import. Related: INV-IMPORT-004 (this spec), INV-BANKSYNC-001,
INV-BANKSYNC-004, INV-BANKSYNC-005, INV-BALANCE-001, INV-CACHE-001, `docs/specs/bank-sync.md`
sections 7a and 7b, `docs/specs/bank-sync-notifications.md` section 5,
`docs/future-plans/unified-import-preview.md` (this is the first piece of its
"duplicate" outcome that is not a key match).

---

## 1. What this adds

Before an import writes a row, it compares the row with the transactions
already in the destination account. A row that looks like one of them is a
**possible duplicate**: it is not written until the person decides what to do
with it, from a list that shows the incoming row beside the transaction it
looks like, immediately before the final import.

Two sources:

- **Bank sync.** The preview (`docs/specs/bank-sync.md` 7a) gets a
  `possible_duplicate` outcome. A sync without the preview (the daily sync, "Sync
  all" or "Sync now") holds such rows back for a decision and imports the others.
- **CSV, QIF and OFX file imports** into one account
  (`ImportService.importParsedTransactions`). The wizard asks for the possible
  duplicates after the review step and shows them before it imports.

Out of scope: the Microsoft Money import (a whole-database migration into a
fresh setup), the multi-account QIF import (the same, from Quicken), the
investment rows of a brokerage file, and rows repeated inside one file or one
bank answer (two identical coffees on one day are two coffees).

## 2. The matching rule

An incoming row and an existing transaction are a **pair** when:

| Condition | Rule |
|---|---|
| Account | The existing transaction is in the destination account |
| Amount | Exactly equal, sign included, at the storage scale |
| Date | Within the incoming row's window, in calendar days, either side: `CARD_CREDIT_WINDOW_DAYS` (14) for money coming in (a positive amount) on a credit card account, `DUPLICATE_WINDOW_DAYS` (10) for every other row |
| Existing row | Not VOID, not a split child, not the cash leg of an investment transaction |
| Bank sync only | The existing transaction is not one bank sync wrote or linked (no `bank_sync_imported_transactions` row names it) |
| Payee | Not compared: a bank's text rarely matches a payee typed by hand |

Transfer legs and split parents are compared like any other row: a card
payment entered by hand as a transfer is the common case.

**One to one.** Every candidate pair is ranked by the day difference, then the
incoming row's position, then the existing row's date, then its id; the pairs
are taken in that order and a pair whose incoming row or existing transaction
is already taken is dropped. An existing transaction is therefore the
possible duplicate of at most one incoming row, and an incoming row has at
most one. `matchPossibleDuplicates` (`backend/src/import-preview/possible-duplicates.ts`)
is the one implementation; the preview, the bank sync write and the file
import all call it over rows read by `loadDuplicateCandidates` in the same
file.

**The window.** `duplicateWindowDays` (same file) answers it from the type of
the account and the row's amount. The read and the pairing both ask it, and
the candidates of a batch are read over one date range, widened by the widest
window in the batch, so a row inside that range can still be outside a
narrower row's window. A payment can clear more than a few days after it was
entered (a weekend, a bank holiday), and a card refund later still. The window
is fixed (not a setting) in this release.

**Repeated amounts.** A weekly payment of one amount is within the window of
its neighbours too. The closest date wins:

- A series whose bank dates are all at most 3 days from their register entries
  pairs each week with its own, and a week the register does not have stays new.
- A series in which every week is 4 days or more behind is nearer the next
  entry than its own. The closest dates pair, one entry is left over and one
  incoming row is treated as new.
- A single new week whose previous entry is in the account pairs with it. A
  bank sync holds it; a file keeps it unless the person chooses otherwise, so
  the step says that a row left on "Keep mine" is not imported.
- In a file, a row that matches a scheduled occurrence dated nearer than the
  transaction it pairs with, more than 3 days off, is no possible duplicate:
  it is listed as a scheduled match instead
  (`docs/specs/import-scheduled-match.md` section 3).

**Which incoming rows are compared.**

- Bank sync: a planned row whose key the ledger does not hold (a `new` row).
  A row the ledger holds is a `duplicate` or an exception, as before.
- File import: every row of a non-investment file, except a transfer row or a
  loan payment (a non-split row whose category is mapped to a loan; the
  transfer path writes those), a void row, and a row whose
  OFX FITID the account already holds on a row of the same date and amount (it
  is skipped as `alreadyImported`, as before). The transaction holding such a
  FITID stands for the skipped row, so it pairs with no other row of the
  file.
- File import: a transfer leg that a transfer or loan payment row of the same
  file records pairs with no other row of it. The row takes one leg of the
  same amount on the same day (never one going to another account than the row
  names; a row naming an account takes its leg first), and a row that is the
  total of a split's lines takes every one of those legs, as the transfer
  check does (`isDuplicateTransfer`, `isQuickenMergedSplitTransfer`).

## 3. The actions

The list shows, per pair, the incoming row (date, amount, payee text,
description, reference) beside the existing transaction (date, amount, payee,
category, description, reference, status, transfer account). Per pair, the
person picks one:

| Action | Ledger (bank sync) | Existing transaction | Incoming row |
|---|---|---|---|
| **Leave for later** (bank sync default) | nothing | unchanged | not written; offered again |
| **Import anyway** | key claimed for the new row | unchanged | written as new |
| **Merge** | key claimed for the existing row | takes the incoming date, the incoming reference (when it has one) and status Cleared; a file import also stores the row's FITID when the existing row has none, no other row holds it and the merge moves the date (recognition needs the file's date) | not written |
| **Keep mine** (file import default) | key claimed for the existing row | unchanged | not written |
| **Delete mine and import** | key claimed for the new row | deleted through `TransactionsService.remove`, with no history entry (`recordHistory: false`; neither import records one per row) and its recomputes deferred to after the commit | written as new |
| **Add to the exceptions** (bank sync) | exception, as today | unchanged | never imported |

Merge keeps the existing row's payee, category, splits, tags, memo and
attachments: it is the "match and merge" of discussion #2169.

**What each action is offered for.** Merge and delete-and-import are not
offered, and are refused (400) when named, for a Reconciled existing row (its
statement is closed; "Keep mine" is the answer). Delete-and-import is not
offered for a transfer leg or a split parent: deleting it removes the other
account's leg, or a split's transfer legs in other accounts, too. A bank sync
deletes only once it has claimed the bank row's key, so a key a concurrent
sync claimed first deletes nothing.
Merge does not move the date of a transfer leg or of a split parent (the
other legs keep theirs); it still takes the reference and the status.

A file has no "later": an undecided pair is kept (the incoming row is
skipped and listed among the skipped rows as `possibleDuplicate`).

## 4. Bank sync

**Preview.** A `new` row that pairs with an existing transaction is reported
with `outcome: "possible_duplicate"`, `existingTransaction` (section 3's
fields) and `duplicateActions` (the actions section 3 allows for it). It is
resolved like a `new` row (payee, category, rules), since "Import anyway"
writes it so. The summary counts it in `possibleDuplicate`, not in `new`, and
`balanceAfter` leaves it out: by default nothing is written for it. Its
`balanceEffects` say what each decision would move the balance by
([`bank-sync.md`](./bank-sync.md) 7a).

**Merge all exact matches.** The bank sync preview can set Merge on every
possible duplicate nobody has decided about that allows it
(`mergeableUndecided`); a pair is exact in its amount, never necessarily in its
date. It writes nothing: the choices show in the list, can be changed, and are
sent only when the person confirms. A decision already made, "Decide later"
included, is left as it is, and it says how many were set and how many were not
because their transaction is Reconciled. Each row shows the bank's date and, in
its panel, the date of the transaction already in the account, without anything
being opened.

**A decision belongs to its pair.** When the preview is read again (after a 409,
"Download again" or a removed exception), a decision about a possible duplicate
is kept only while its row pairs with the same transaction
(`keysWithSamePair`). A row that now looks like another one is undecided again,
so no merge or delete is sent for a transaction the person was never shown
(INV-IMPORT-004).

**Fingerprint.** `planFingerprint` covers, in addition, the pairs as
`[key, existing transaction id]` sorted by key, so a pair that changed between
the preview and the commit (a transaction entered by hand in another tab) is a
changed plan (409). With no pair, the fingerprint is what it was.

**Sync body.** `{ planFingerprint, importKeys, excludeKeys, mergeKeys,
keepKeys, replaceKeys }`. The five lists are disjoint (400). `importKeys` and
`excludeKeys` may name a possible duplicate (import anyway, add to the
exceptions). `mergeKeys`, `keepKeys` and `replaceKeys` must each name a
possible duplicate of the plan the write makes under the lock, need
`planFingerprint` (400 without it) and are checked against section 3's
allowed actions (400). Every check runs before the first write.

**What a write does with a possible duplicate it has no decision for.** It is
held: not written, and `bank_sync_accounts.held_duplicate_count` records how
many possible duplicates wait after this write (0 when none). The row waits in
`bank_sync_waiting_rows` like a skipped one (`docs/specs/bank-sync.md` 7b, "Rows
waiting for a decision"), so it is not imported as new when the transaction it
looked like is edited or deleted before the person decides, and a review still
finds it after the daily sync's window has moved past it.

**The account keeps syncing.** A held row is a row to review
(`bankAccountRowsToReview`), not a reason to block the account
(`bankAccountNeedsPreview`, INV-BANKSYNC-004): the daily sync, "Sync all" and
"Sync now" import the other rows and leave this one. When a row waits that the
write was not given, because it is older than the window read, was held after the
download a review was confirmed from, or was released by an undo meanwhile, the
count is taken from the waiting rows and the register as they are then
(`countWaitingPairs`): such a row is missing from the data, not decided.

**An AI assistant can propose what to do with a held row** without a download,
from what the waiting row keeps
([`bank-sync-assistant-matches.md`](./bank-sync-assistant-matches.md)). The
proposals never include "Import anyway" or "Delete mine and import".

**The result** of a sync adds `merged`, `kept`, `replaced`, `heldDuplicates` (the
possible duplicates this write held) and `newlyHeldDuplicates` (those of them
that were not waiting already).

**Notification.** A daily sync that newly held possible duplicates in a
connection writes `BANK_SYNC_DUPLICATES_HELD` (category `BANK_SYNC`, severity
warning, `data = { connectionId, institutionName, held, accounts, bankAccountIds }`
counting only those, target the review of the account or the list of them
([`bank-sync-notifications.md`](./bank-sync-notifications.md) section 5), dedupe key
`bsc:dup:<connection id>:<UTC date>`), apart from the success notice and whatever
its mode. The sync reads a held row again every day for about a week, so a row
that waited already is not counted: the same rows are announced once, and the
next notice is about another row. A held row the bank stopped listing and lists
again counts as new. A sync the person starts says in its toast how many it held,
waiting already or not.

**Merge and delete in the write transaction.** Both run inside the one write
transaction of `BankSyncWriterService.write`, under its link and account
locks (accounts before transactions, `docs/concurrency-and-idempotency.md`
section 5). The ledger row is claimed first, `ON CONFLICT DO NOTHING`, exactly
as for an import: a key a concurrent sync claimed is skipped. The balance is
recalculated from the ledger when anything was written, merged or deleted,
and the net-worth recompute is dispatched after the commit (INV-CACHE-001).

## 4a. Find a match by hand (bank sync, issue #3496)

The matcher pairs equal amounts inside the window. When it finds nothing, or the
wrong transaction, the person picks the right one: every `new` and
`possible_duplicate` row of a preview or a review has **Find a Match**.

**The list.** `POST /bank-sync/accounts/:id/register-entries` answers the
transactions of the linked account, closest amount first, then closest date, 20
to a page (`BankSyncRegisterEntriesService`). It is a POST because its body
carries the excluded ids; it writes nothing, takes no lease and no lock, and
asks nothing of the bank.

| Body | Meaning |
|---|---|
| `date`, `amount` | the bank row's, which the order is measured from |
| `search` | the register's search. Blank: the 14 days either side of `date` (`REGISTER_ENTRY_WINDOW_DAYS`). Otherwise every date |
| `offset` | the `nextOffset` of the page before |
| `excludeTransactionIds` | transactions already chosen for another row of this review |

It leaves out what no bank row can be matched to (`PAIRABLE_TRANSACTION_SQL`:
VOID, a split's child line, the cash leg of an investment transaction) and what
the ledger already names. Both are the conditions the write checks. Each item
has section 3's fields and `version`, `actions` (of merge and keep),
`mergeMovesDate` and `mergeBalanceEffect`.

**What can be done with a pick.** Merge or Keep mine, as section 3 defines
them. A Reconciled transaction can only be kept, and so can one booked in Shared
expenses, whose date and reference are changed there alone
(`shared_protect_ledger_transaction`). Nothing is imported or deleted.

**The amount may differ.** The dialog then shows both amounts and the difference
and says that the register's stays as it is. No merge changes an amount. What a
merge moves the balance by is therefore worked out from the register's amount:
nothing, or that amount when the merge brings a transaction entered ahead onto
the bank's date ([`bank-sync.md`](./bank-sync.md) 7a).

**The date is said first.** Before Merge can be pressed, the dialog names the date
the merge moves the transaction from and to, or says that a transfer leg or a
split parent keeps its own.

**One transaction, one bank row.** A transaction picked for one row, or decided
for the row it was paired with, is not listed for another. One that only looks
like an undecided row is listed, and picking it sets that row free: the row can
still be left for later, imported, excepted or matched to something else, and
left alone it **waits** (INV-BANKSYNC-005). It is never imported as new because
its transaction went to another row. The rows are not paired again around a
pick: a third row the preview showed as `new` is written as it was confirmed.

**What is sent.** The sync body gains `handPicks: [{ key, bankDate, transactionId,
version, action }]`. The fingerprint covers the matcher's pairs and not these, so each
one carries `version`, a hash of the transaction's last change and of the facts
a merge depends on (`transactionVersion`), and `bankDate`, the date the person was
shown a merge would give: the fingerprint covers keys and amounts, and a key can
hold no date. `handPicks` needs `planFingerprint`,
and its keys are in none of the other five lists.

**What the write checks.** In the write transaction, with the bank account, the
Monize account and then the named transactions row-locked, before the first
write (`checkHandPicks`):

| Refused (400 unless said otherwise), nothing written | |
|---|---|
| The bank row is not a `new` row of the plan, or is in another list too | the same refusal as for any other key |
| The bank dates the row another day than `bankDate` | 409, a changed plan: the review is read again and the row asks for a match again |
| One transaction picked for two rows, or picked for one and merged, kept or replaced as another's pair | `transactionPickedTwice` |
| The transaction is another user's, in another account, VOID, a split's child line, an investment's cash leg, already matched to a bank row, deleted, or changed since it was listed | `handPickChanged`, `errorCode: BANK_SYNC_HAND_PICK_CHANGED`, `errors: [{ key }]` naming the bank rows |
| A merge into a Reconciled transaction, or one booked in Shared expenses | `handPickNotMergeable` |

One refused pick refuses the whole write. A refusal is not recorded as a failed
sync. A pick that passes claims the ledger key for the transaction exactly as
the same action on a possible duplicate does, so no later sync brings the row
back (INV-BANKSYNC-001).

**In the review.** A matched row's checkbox or decision is set aside, not
changed: removing the match brings it back, and closing Find a Match without a
decision changes nothing. A row whose match the server refused, or whose date or
amount the bank changed when it is read again, is marked "match again": nothing
is sent for it, so it waits and is not imported in its place. A review lists a
matched row even when a new read finds that it needs no decision any more.

## 5. File import

**Check.** `POST /import/qif/duplicates`, `POST /import/ofx/duplicates` and
`POST /import/csv/duplicates` take the body of the matching import, parse the
file the same way and write nothing. The answer lists the pairs:
`{ accountId, currencyCode, rows: [{ row, transactionDate, amount, payee,
memo, referenceNumber, existingTransaction, duplicateActions }] }`, where
`row` is the row's position in the parsed file.

**Import.** The import body gains `duplicateDecisions: [{ row, transactionId,
action }]` (`action` one of `import`, `merge`, `keep`, `replace`; at most
`MAX_DUPLICATE_DECISIONS`). Inside the import's transaction, before the first
write, the import re-reads the candidates and re-pairs the rows through the
same functions. A decision whose `(row, transactionId)` is not a pair now, or
whose action section 3 does not allow, refuses the whole import (409, nothing
written; "check again"). A pair without a decision is kept (section 3).

The wizard asks for the pairs when the person presses Import on the review
step. When there are none it imports at once; otherwise it shows the list
(every pair "Keep mine" until changed) and imports from there. The list says
that a row left on "Keep mine" is not imported, and that a repeated amount can
look like an earlier entry. A bulk CSV
import checks every file first and shows one list grouped by file; a pair
that only appears because an earlier file of the same run was imported has
no decision and is kept. A later file whose pair changed because an earlier
file of the same run was imported (both chose to replace one transaction,
say) is refused with nothing written for it and reported among the per-file
results; importing that file again lists its pairs afresh.

A row this check pairs with nothing may still pay a scheduled bill or deposit;
the same answer lists those (`docs/specs/import-scheduled-match.md`).

## 6. Invariants

**INV-IMPORT-004, a possible duplicate is never written without the person's
decision.** Mechanism: the write paths (`BankSyncWriterService.write`,
`ImportService.importParsedTransactions`) pair the rows inside their write
transaction through `matchPossibleDuplicates` and write a paired row only for
"import anyway" or "delete mine and import"; a decision about a pair that is
not the one shown is refused before the first write (the fingerprint for bank
sync, the re-pairing for a file). A pair made by hand (section 4a) is a
decision of its own and is checked against the transaction itself
(`checkHandPicks`), because neither of those covers it; a possible duplicate
whose transaction was picked for another row is still one, and waits.

P1 to P3 of `docs/future-plans/unified-import-preview.md` hold for the new
lists: the commit pairs through the same functions as the preview, a key is
claimed at most once, and a rejected selection writes nothing.

## 7. Missing-data policy

- An existing row whose payee, category or transfer account has no name
  shows that field as empty, not as "unknown payee".
- An incoming bank row with an unreadable amount or date is never planned, so
  it is never compared.
- A failed duplicate check in the wizard is an error with a retry, never an
  empty list: an empty list would import every row.

## 8. Test matrix

| Case | Kind |
|---|---|
| Same amount, dates up to 10 days apart either side pair (0, 1, 4, 10); 11 days, a cent off or the other sign do not | unit, `possible-duplicates.spec.ts` |
| Money in on a credit card pairs at 14 days, not 15; a charge on the same card does not at 11; money in elsewhere does not at 11 | unit, `possible-duplicates.spec.ts` |
| The candidates are read over the widest window of the batch | unit, `possible-duplicates.spec.ts`, `bank-sync-duplicates.spec.ts` |
| A weekly series, every entry in the register, and with the newest missing, for bank sync and for a file | unit, `possible-duplicates.spec.ts`, `bank-sync-duplicates.spec.ts`, `import-duplicates.spec.ts` |
| The scheduled match takes a recorded transfer only within 3 days, not last week's or last fortnight's | unit, `scheduled-match-rows.spec.ts` |
| Two incoming rows and one existing row: the closer date pairs, the other is new; ties by position | unit |
| Bank sync preview: a possible duplicate row carries the existing row and its allowed actions, and is left out of `new` and `balanceAfter` | unit, `bank-sync-preview.service.spec.ts` |
| Fingerprint: unchanged with no pair; changes when a pair's existing id changes | unit, `bank-sync-plan-fingerprint.spec.ts` |
| Merge all sets only undecided pairs that allow a merge, and writes nothing | unit, `import-duplicates.test.ts`, `BankSyncPreviewModal.test.tsx` |
| The preview's balance is the account's after the sync, for each choice, and both layers add the same cases | unit, `bank-sync-balance-effects.spec.ts`, `bank-sync-preview.test.ts`; integration, `bank-sync.integration.spec.ts` |
| Write without a selection holds the pair, imports the rest, records `held_duplicate_count` and the waiting row, moves `last_success_at` | unit, `bank-sync-writer.service.spec.ts`; integration, `bank-sync-waiting-rows.integration.spec.ts` |
| Write with merge, keep, replace, import anyway: ledger, existing row and new row as section 3 says | unit |
| merge/keep/replace without a fingerprint, or naming a row that is not a pair, or merge on a Reconciled row: 400 before any write | unit |
| A held row makes the account one with rows to review, not a blocked one | unit, `bank-sync-views.spec.ts` |
| A daily sync writes `BANK_SYNC_DUPLICATES_HELD` for newly held rows, once per connection and day, and not again for the same rows the next day | unit, `bank-sync-outcome-notifier.service.spec.ts`; integration, `bank-sync-waiting-rows.integration.spec.ts` |
| Find a match lists 14 days either side and no more, in order, without what is matched, excluded or cannot be matched; a search reads every date; pages do not overlap | integration, `bank-sync-find-match.integration.spec.ts`; unit, `bank-sync-register-entries.service.spec.ts` |
| A hand-picked merge and keep claim the key, move the balance as shown, leave a differing amount alone, and the next sync brings nothing back | integration, same file; unit, `bank-sync-balance-effects.spec.ts` |
| Each refused pick writes nothing | integration, same file; unit, `bank-sync-writer.service.spec.ts`, `bank-sync-hand-picks.spec.ts`, `bank-sync-selection.spec.ts` |
| A row whose transaction was picked for another row waits | integration, same file; unit, `bank-sync-writer.service.spec.ts` |
| Opening and closing Find a Match keeps every other choice; the differing amount and the moved date are shown before the decision; a refused or outdated match is asked for again | unit, `BankSyncFindMatch.test.tsx`, `bank-sync-hand-picks.test.ts` |
| File import: no decision keeps the row; a decision about a stale pair refuses with nothing written; merge and replace | unit, `import.service.spec.ts` |
| File import: a leg that a transfer, loan payment or split-total row of the file records pairs with no other row | unit, `import-duplicates.spec.ts`; integration, `import-duplicates.integration.spec.ts` |
| Wizard: no pair imports at once; pairs show the list; the decisions reach the import | unit, `useImportWizard` and step tests |
