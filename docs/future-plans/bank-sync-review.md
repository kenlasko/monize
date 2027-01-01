# Bank sync review

Plan for issue #3485: a bank row that needs a decision waits for the person, the
rest of the account keeps syncing, and the page leads to the decision. The task
list is [`bank-sync-review-tasks.md`](./bank-sync-review-tasks.md), one task per
sub-issue (#3488 to #3497).

Status: **approved to build**, with the decisions of section 3. The
specifications stay [`docs/specs/bank-sync.md`](../specs/bank-sync.md) and
[`docs/specs/import-duplicate-review.md`](../specs/import-duplicate-review.md);
each task updates them for what it ships. This plan says what is stored, which
task changes it, and what each task must not break.

## 1. Where this starts

Read from the code on 2027-01-01, before #3488:

- A row left with "Skip now" was counted during the write and forgotten. An
  account that had synced before did not need its preview, so the next daily sync
  imported the row.
- One held possible duplicate stops the whole account: `bankAccountNeedsPreview`
  is one yes or no for "the first import was never confirmed" and "a row needs a
  decision".
- `last_success_at` does not move while a row is undecided, so the window grows
  from the last complete sync.
- A possible duplicate is a transaction of the same amount at most 3 days away
  (`DUPLICATE_WINDOW_DAYS`), on bank sync and on file imports alike.
- SimpleFIN downloads are stored for 24 hours and a preview can reuse one.
  Enable Banking stores no download: its preview always reads the bank.

## 2. How a waiting row is stored (settled by #3488)

`bank_sync_waiting_rows`: one row per bank account and external key, with the
booking date and when it first waited.

| Choice | Why |
|---|---|
| Its own table, not `bank_sync_imported_transactions` | A ledger row claims its key. `findHeldRows` would report a waiting row as already imported, and the import could not claim it later. |
| Every undecided row: skipped, and possible duplicates left for later | Both wait for the same thing. A possible duplicate whose register entry is deleted must not turn into a clear row by itself. |
| No reason column | Whether a row is a possible duplicate depends on the register now. `matchPossibleDuplicates` answers it at each read; a stored answer would go stale. |
| The key and the date, not the content | The content is the bank's and is in the download. The date is what 2/10 needs to read far enough back. |
| Keyed on the bank account, not the Monize account | The wait belongs to the link. A new link, a new cut-off date or a disconnect ends it, and the next preview asks again. |
| `bank_sync_accounts.waiting_row_count` beside it | The account list, the daily sync and Sync all read the account row alone. It is set in the transaction that writes the rows, under the same row lock. |

`backend/src/bank-sync/bank-sync-waiting-rows.ts` is the one place that reads and
writes the table. INV-BANKSYNC-005 is the rule it holds: a waiting row is
imported only by a decision that names it. The writer checks it, so a later task
can relax who may sync an account without touching the rule.

`held_duplicate_count` stays for now: accounts that held duplicates before #3488
have a count and no waiting rows, and the account page shows it. 5/10 stops
reading it. Dropping the column is a contract step for a later release.

## 3. Decisions

From the maintainer, on #3488:

1. **Possible duplicates: 10 days either side, and 14 for money coming in on a
   credit card.** Exact amount only, never merged automatically.
2. **An account with waiting rows keeps syncing its clear rows.** Only a first
   import that was never confirmed blocks it.

Made in #3488:

3. A row the bank no longer lists stops waiting when the person confirms a
   preview without it. A sync nobody confirmed never ends a wait.
4. Rows skipped before #3488 are not recovered: nothing recorded which they were.

## 4. What the later tasks must keep

- **The window (2/10).** While a row waits, `last_success_at` stays where it was.
  Once clear rows sync daily, that window grows without end, and a SimpleFIN read
  is one batch of 45 days from its start (`simplefinBatchWindow`): after about
  five weeks the batch ends before today and new rows stop arriving. The
  proposal: `last_success_at` moves with each sync, because INV-BANKSYNC-005 no
  longer depends on the window, and the review reads from the oldest waiting
  `booking_date` instead. 2/10 settles it in the specification.
- **Ending a wait by absence (2/10).** Decision 3 holds because a preview today
  covers every waiting row. Once the windows differ, it may end only the wait of
  a row whose `booking_date` is inside the range that was read.
- **The daily sync's schedule (2/10).** The daily sync and its `stillOwed` check
  read `last_success_at` to know what is owed. If it does not move, an account
  synced by hand is read again the same day.
- **The fingerprint (9/10).** `planFingerprint` covers the pairs the matcher
  found. A match picked by hand is not one of them, so the request must name the
  register entry, and the write must check it under the lock.
- **One matcher (3/10).** `matchPossibleDuplicates` serves bank sync and file
  imports. The task says whether the wider window applies to both.
- **Stored downloads (4/10, 6/10).** Only SimpleFIN has them. The tasks say what
  a review and the Downloaded transactions list do for Enable Banking.

## 5. Out of scope

Business-day calendars, automatic merging, pending rows, and matching a transfer
between two synced accounts (BS14 in
[`bank-sync-tasks.md`](./bank-sync-tasks.md)).
