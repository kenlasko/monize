# Bank sync review: task list

> Companion to [`bank-sync-review.md`](./bank-sync-review.md) (the plan). One
> task per sub-issue of #3485 and per PR, in order. The sub-issue is the scope;
> where it and this list differ, the sub-issue wins.

## How to use this list

- Branch from `main`, one PR into `main`, whose body says "Part of #3485".
- Anything another task covers is noted in the PR, not done.
- Each PR updates the specification and the invariant entries it makes untrue
  and names their IDs.
- Develop in English, then `npm run i18n:pseudo`, and translate every added or
  changed string into every locale as the PR's final commit
  (`frontend/src/i18n/messages.parity.test.ts`). The user guide and its
  screenshots are 10/10.
- Gates: what `AGENTS.md` lists for each layer touched, once, quoted in the PR.
- Tests and examples use made-up transactions.

## Tasks

| # | Issue | Task | Builds on | Status |
|---|---|---|---|---|
| 1/10 | #3488 | This plan; `bank_sync_waiting_rows`; a skipped row is not imported by the next sync | -- | [x] |
| 2/10 | #3489 | Sync the clear rows while others wait | 1 | [x] |
| 3/10 | #3490 | The wider date window for possible duplicates | 2 | [x] |
| 4/10 | #3491 | Reopening a review reuses the stored download | 1 | [x] |
| 5/10 | #3492 | The account shows that rows need a decision | 1, 2 | [x] |
| 6/10 | #3493 | Review, apart from a read-only Downloaded transactions list | 4, 5 | [x] |
| 7/10 | #3494 | A notification opens the account it is about | 5, 6 | [x] |
| 8/10 | #3495 | Unsaved choices, a live balance and Merge all | 6 | [x] |
| 9/10 | #3496 | Find a match in the register by hand | 6 | [ ] |
| 10/10 | #3497 | User documentation and end-to-end tests | all | [ ] |

### 1/10 Skipped rows wait

Observe: an account synced before, one new row skipped: it needs its preview, and
the daily sync, Sync all and Sync now leave the row. Deciding it lets the daily
sync run. Re-linking leaves no waiting row.

### 2/10 Keep syncing the clear rows

- Split `bankAccountNeedsPreview` into "never confirmed" (blocks) and "has rows
  to review" (does not). Callers: the daily sync, `syncConnection`, `syncAll`,
  the SimpleFIN check in `attemptAccountSync`, the account view.
- Settle the window, absent rows and the schedule (plan section 4). Rewrite
  INV-BANKSYNC-004; the statement of INV-BANKSYNC-005 stays as it is.
- Observe: one waiting row and one clear row: the daily sync imports the clear
  one, holds the other, and still does so 60 days later on SimpleFIN.

### 3/10 The wider window

- 10 days either side; 14 for money coming in on a credit card; exact amount.
- Update INV-IMPORT-004, which states 3 days, and
  `docs/specs/import-duplicate-review.md` section 2.
- Observe: 10 days apart pairs and 11 does not; a card refund pairs at 14; a cent
  off never pairs; two candidates still pair one to one.

### 4/10 Reopen without downloading

- A review opens with the stored download (`openPreview(false)`).
- A download that waiting rows came from is kept until they are decided or a
  newer one replaces it, past `SIMPLEFIN_READ_REUSE_HOURS`.
- Observe: closing and reopening a review spends no SimpleFIN request.

### 5/10 The account says so

- Show "Needs review: N" in place of the green "Succeeded", with a Review
  button. N is `waitingRowCount`, in the account view since 2/10.
- Until then the account row names only `heldDuplicateCount`, what the last sync
  held. An account whose waiting rows were all skipped, or whose held row is older
  than the daily sync's window, shows no hint beside its Preview button.
- Correct the texts that name the first import when the cause is a waiting row:
  `account.firstSyncPreview`, `connection.syncAllNeedsPreview`, `all.needsPreview`
  and `sync.needsPreview`. Since 2/10 only a blocked account shows them, so check
  whether any still needs the change.

### 6/10 Review and Downloaded transactions

- Review (N) lists only the rows that need a decision. Downloaded transactions
  is read-only, makes no request and writes nothing; each row's outcome comes
  from the ledger and the waiting rows.
- Since 2/10 a review can hold fewer rows than N: on SimpleFIN, rows more than 88
  days old follow once the newer ones are decided, and a bank can refuse to list a
  row that old. The review says so (`waitingAbsent`).
- Observe: opening Downloaded transactions changes no table and makes no request;
  after one import, merge, keep and exception the list names each.

### 7/10 The notification opens the account

- The held-duplicates and the failed-sync notifications carry the bank account
  ids and open `/settings/bank-sync?review=<id>`; several accounts show a short
  list. `notification-target.contract.test.ts` reads the targets from the
  backend source.
- Settled: one account is named by its id; several by their connection
  (`reviewConnection`, `failedConnection`), since their ids would not all fit the
  target. The parameters and what the page does with each are in
  `docs/specs/bank-sync-notifications.md` section 5.
- A daily sync can also make a skipped row wait again (it was unlisted and the
  bank lists it again). The write's result counts only possible duplicates
  (`newlyHeldDuplicates`), so nothing is sent for it yet.

### 8/10 Inside the review

- Closing with unsaved choices asks first, the footer's Close included. The
  balance after the import follows the choices. "Merge all exact matches" fills
  in the choices and the person still confirms.

### 9/10 Find a match

- Register entries of that account from 2 weeks before to 2 weeks after the
  bank's date, closest first, without those already matched; a search reaches
  further. The pick is merged or kept by the write that clears the waiting row,
  under the checks of the plan's section 4.

### 10/10 Finish

- The user guide and its screenshots, the Playwright specs.
