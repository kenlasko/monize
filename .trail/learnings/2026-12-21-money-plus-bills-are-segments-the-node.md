---
title: "Money Plus bills are segments: the head counts payments, the latest row holds the settings, and the next due date comes from the segment rule"
author: Node
date: 2026-12-21
branch: claude/issue-3167
cost: { minutes: 16, tokens: 240548 }
id: l-babedf06
scope: repo
status: active
replaces: l-c6adfb2b
src: agent
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/map/bill-series.spec.ts
  - backend/src/import/mny/map/bill-series.ts
  - backend/src/import/mny/map/map-bills.spec.ts
  - backend/src/import/mny/map/map-bills.ts
  - backend/src/import/mny/model/mny-import-model.ts
  - backend/src/import/mny/writers/write-bills.spec.ts
  - backend/src/import/mny/writers/write-bills.ts
  - docs/ms-money-data-model.md
---

## Decided
- Issue #3167 (Money Plus Sunset, no sample file). BILL rows of one series are segments of a schedule, not occurrences. The head (hbill == hbillHead, iinst 0) holds the start and iinstNextUnpaid (count paid). Each later row records a change from occurrence iinst on and is dated at that occurrence. The latest row (highest iinst) holds the current frq/cFrqInst, cInstMax, dtMax and lHtrn.
- Next due = the row with the greatest iinst not above the head's iinstNextUnpaid, advanced by the occurrences in between on its own day of month. The money-redux importer (github.com/seud0nym/money-redux, its Money notes under "Scheduled bills") measured this on a real file: 32 of 33 bills matched Money. Projecting from the head got 24.
- Finished = latest row's positive cInstMax reached by the head's count. This replaces the #3080 rule of reading both from the head.
- Last paid = newest posted, non-void, non-template TRN row whose hbillHead names the series. It is written to last_posted_date.
- A series without a head or with iinstNextUnpaid < 0 (Money 2001 and earlier template bills read -1) keeps the old representative row: the earliest due on or after the anchor, else the newest.

## Tried and ruled out
- The old representative rule on Money Plus. A row for an occurrence past the next unpaid one became the representative. That gave the wrong day (16th imported as 25th), and a row dated beyond the 400-day horizon silently dropped the series. That is the likely cause of the reporter's two lost bills with 2045/2048 end dates, but it is unconfirmed without the file.

## Watch out
- Still no committed fixture with BILL rows. The rule rests on money-redux's real-file notes plus unit tests.
- The occurrence-selection guard allows calculateNextDueDate in a loop only in map-bills.ts, so advanceOccurrences and rollForward must stay there. The helpers without loops live in bill-series.ts.
- map-bills.ts sits near the 800-line cap.

In the code: backend/src/import/mny/map/bill-series.ts (seriesHead, seriesLatest, segmentRow, isFinished, lastPaidBySeries), map/map-bills.ts (countedSchedule, advanceOccurrences, rollForward anchorDay), writers/write-bills.ts (lastPostedDate).
