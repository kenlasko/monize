---
title: "Bank sync keeps importing clear rows while others wait; the waiting rows are found again by their own dates, not by holding the sync window back"
author: Node
date: 2027-01-01
branch: claude/issue-3489
cost: { minutes: 1, tokens: 2306 }
id: l-c6236b5b
scope: repo
status: active
src: agent
---

## Decided
- "Blocked" (first import, re-link, new cut-off, unfinished SimpleFIN history) and "has rows to review" are two questions. Only the first stops a sync. Issue #3489.
- The last success date moves with every complete read, whether or not rows wait. A sync that decides nothing reads only its own short window; a preview and its confirmation read back to the waiting rows. Holding the date back made the window grow and, on SimpleFIN, would have stopped new rows after about five weeks.
- A SimpleFIN review takes the newest waiting rows first, at most 88 days (two requests). Starting at the oldest let one row skipped months ago hide the duplicate the daily sync had just reported.
- The held-duplicates notice counts only rows held for the first time, because the daily sync meets the same held row every day for a week.

In the code: `bankAccountNeedsPreview` and `bankAccountRowsToReview` in `bank-sync-views.ts`, `bankReadFor` in `bank-sync-window.ts`, `readBank` in `bank-sync.service.ts`.

## Tried and ruled out
- Falling back to a fixed 89 days and then the sync's window when a bank refuses an old period: confirming then ended the wait of rows the bank still listed. The waiting rows' own dates are tried instead, by halving.
- Reusing any stored SimpleFIN download that covers the dates: the review's download is longer than the daily sync's, so the older, longer one answered without the row just held, and confirming ended that row's wait.
- Telling pre-#3488 held rows from new ones by the last sync time alone: a failed sync moved it too.

## Watch out
- Only a waiting row dated inside the confirmed dates, and waiting since before the data was downloaded, may be marked as no longer listed.
- A new message key fails the locale parity test until every locale has it, so an English-only PR cannot add one.
