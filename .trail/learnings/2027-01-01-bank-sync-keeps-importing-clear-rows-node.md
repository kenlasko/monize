---
title: "Bank sync keeps importing clear rows while others wait; the waiting rows are found again by their own dates, not by holding the sync window back"
author: Node
date: 2027-01-01
branch: claude/issue-3489
cost: { minutes: 14, tokens: 75360 }
id: l-c6236b5b
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-waiting-rows.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/bank-sync/bank-sync.service.ts
  - backend/src/bank-sync/entities/bank-sync-waiting-row.entity.ts
  - backend/test/integration/bank-sync-waiting-rows.integration.spec.ts
  - backend/test/integration/simplefin-import.integration.spec.ts
  - database/schema.sql
  - docs/future-plans/bank-sync-review.md
  - docs/specs/bank-sync.md
---

## Decided
- "Blocked" (first import, re-link, new cut-off, unfinished SimpleFIN history) and "has rows to review" are two questions. Only the first stops a sync. Issue #3489.
- The last success date moves with every complete read, whether or not rows wait. A sync that decides nothing reads only its own short window; a preview and its confirmation read back to the waiting rows. Holding the date back made the window grow and, on SimpleFIN, would have stopped new rows after about five weeks.
- A SimpleFIN review takes the newest waiting rows first, at most 88 days (two requests). Starting at the oldest let one row skipped months ago hide the duplicate the daily sync had just reported.
- The held-duplicates notice counts only rows held for the first time, because the daily sync meets the same held row every day for a week.

In the code: `bankAccountNeedsPreview` and `bankAccountRowsToReview` in `bank-sync-views.ts`, `bankReadFor` in `bank-sync-window.ts`, `readBank` in `bank-sync.service.ts`.
- A confirmation reads exactly the download its preview showed, even when the daily sync has downloaded since. So everything that write stores on the account has to ask whether its data is older: the bank balance, the held-duplicates count, and which waiting rows are gone from the bank's list. Issue #3489.
- For the balance, the time the bank gives it decides first, because a refresh stores a balance without counting as a sync. The last successful sync only breaks a tie.
- A row the bank lists again begins its wait anew. The start of the wait is compared with the download time, so keeping the original start let an older download end the wait.

In the code: `isOlderBalance` in `bank-sync-writer.service.ts`, `updateWaitingRows` in `bank-sync-waiting-rows.ts`, `fetchedAt` is null for data read just now.

## Tried and ruled out
- Falling back to a fixed 89 days and then the sync's window when a bank refuses an old period: confirming then ended the wait of rows the bank still listed. The waiting rows' own dates are tried instead, by halving.
- Reusing any stored SimpleFIN download that covers the dates: the review's download is longer than the daily sync's, so the older, longer one answered without the row just held, and confirming ended that row's wait.
- Telling pre-#3488 held rows from new ones by the last sync time alone: a failed sync moved it too.
- Refusing any download older than the last successful sync: after a partly decided review the next preview rightly reuses that download, so confirming it would be refused every time.

## Watch out
- Only a waiting row dated inside the confirmed dates, and waiting since before the data was downloaded, may be marked as no longer listed.
- A new message key fails the locale parity test until every locale has it, so an English-only PR cannot add one.
- Keeping SimpleFIN downloads for longer than a day makes this case common. Any new column the sync outcome writes needs the same question.
