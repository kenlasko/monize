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

Read from the code on 2027-01-01, before #3488 (sections 2 to 4 say what has
changed since):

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
booking date, when its wait began, and `unlisted_at` (decision 3).

| Choice | Why |
|---|---|
| Its own table, not `bank_sync_imported_transactions` | A ledger row claims its key. `findHeldRows` would report a waiting row as already imported, and the import could not claim it later. |
| Every undecided row: skipped, and possible duplicates left for later | Both wait for the same thing. A possible duplicate whose register entry is deleted must not turn into a clear row by itself. |
| No reason column | Whether a row is a possible duplicate depends on the register now. `matchPossibleDuplicates` answers it at each read; a stored answer would go stale. |
| The key, the date and what the bank said about the row | A review reads back to the oldest date. The content was added by #3486: an assistant proposes from it without a download, which Enable Banking does not store. It is refreshed by every sync and preview that finds the row. |
| Keyed on the bank account, not the Monize account | The wait belongs to the link. A new link, a new cut-off date or a disconnect ends it, and the next preview asks again. |
| `bank_sync_accounts.waiting_row_count` beside it | The account list, the daily sync and Sync all read the account row alone. It counts the rows with `unlisted_at` NULL and is set in the transaction that writes them, under the same row lock. |

`backend/src/bank-sync/bank-sync-waiting-rows.ts` is the one place that reads and
writes the table. INV-BANKSYNC-005 is the rule it holds: a waiting row is
imported only by a decision that names it. The writer checks it, so 2/10 could
relax who may sync an account without touching the rule.

`held_duplicate_count` stays for now: accounts that held duplicates before #3488
have a count and no waiting rows until their next write, and `waitingRowCount`
in the account view includes it. Since 5/10 the account page shows that count and
no longer a separate held-duplicates note. Dropping the column is a contract step for a later release.

## 3. Decisions

From the maintainer, on #3488:

1. **Possible duplicates: 10 days either side, and 14 for money coming in on a
   credit card.** Exact amount only, never merged automatically.
2. **An account with waiting rows keeps syncing its clear rows.** Only a first
   import that was never confirmed blocks it.

Made in #3488:

3. A row the bank no longer lists stops counting as waiting when the person
   confirms a preview without it, and is kept with `unlisted_at` set: if the bank
   lists it again it waits once more, and is not imported.
4. Rows skipped before #3488 are not recovered: nothing recorded which they were.

Made in #3489 (the full text is in `docs/specs/bank-sync.md` sections 7, 7a, 7b):

5. `last_success_at` moves with each read that reached today, whether or not rows
   wait. A sync that decides nothing reads only its own window; a preview and its
   confirmation read back to the waiting `booking_date`s.
6. A review on SimpleFIN reads at most 88 days, two requests, newest rows first,
   and is not a history batch. On Enable Banking, when the bank refuses the period,
   it falls back to the waiting rows' own dates, then to the sync's window.
7. Only a waiting row dated inside the confirmed range can be marked unlisted. When
   the bank refused a row's own date, confirming still ends its wait: nobody can
   decide a row the bank no longer serves.
8. The held-duplicates notification counts only the rows newly held, so the daily
   sync does not repeat it for the same rows.
9. A stored SimpleFIN download does not answer a preview for days a newer one that
   runs up to the present covers, because the daily sync's is now shorter than the
   review's. 4/10 keeps this when it stores downloads for longer.

Made in #3490 (the full text is in `docs/specs/import-duplicate-review.md`
section 2):

10. The wider window serves bank sync and file imports alike. The closest date
    still wins, so a weekly series that is 4 days or more behind in every week
    leaves one entry unpaired.
11. The scheduled match takes a transfer or a loan payment as already recorded
    only within 3 days, so a weekly or fortnightly one is not taken for the
    previous one.
12. In a file import, a possible duplicate more than 3 days off gives way to a
    matching scheduled occurrence dated nearer than it: the row is listed only
    as a scheduled match (`docs/specs/import-scheduled-match.md` section 3).

## 4. What the later tasks must keep

- **The window, absent rows and the schedule (settled by 2/10).** Decisions 5 to
  7. A later task that reads the bank for a review goes through `bankReadFor`, and
  one that syncs without a decision must not widen its window for a waiting row.
- **The fingerprint (9/10).** `planFingerprint` covers the pairs the matcher
  found. A match picked by hand is not one of them, so the request must name the
  register entry, and the write must check it under the lock.
- **One matcher (settled by 3/10).** `matchPossibleDuplicates` serves bank sync
  and file imports, and `duplicateWindowDays` is the only answer to how far apart
  a pair may be.
- **Stored downloads (4/10, 6/10).** Only SimpleFIN has them. The tasks say what
  a review and the Downloaded transactions list do for Enable Banking.

## 5. Out of scope

Business-day calendars, automatic merging, pending rows, and matching a transfer
between two synced accounts (BS14 in
[`bank-sync-tasks.md`](./bank-sync-tasks.md)).
