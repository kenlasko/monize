---
title: "An assistant's bank match proposals use main's waiting rows; looking at a preview or undoing a decision never changes what a sync may import"
author: Node
date: 2027-01-01
branch: claude/issue-3486
cost: { minutes: 121, tokens: 903310 }
id: l-8f94c47d
scope: repo
status: active
src: agent
touches:
  - backend/src/ai-review/bank-match-requests.ts
  - backend/src/bank-sync/bank-row-decisions.service.spec.ts
  - backend/src/bank-sync/bank-row-decisions.service.ts
  - backend/src/bank-sync/bank-row-proposals.service.spec.ts
  - backend/src/bank-sync/bank-sync-waiting-rows.ts
  - backend/src/bank-sync/bank-sync-window.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/bank-sync/bank-sync.service.spec.ts
  - backend/src/bank-sync/bank-sync.service.ts
---

## Decided
- There is one table of undecided bank rows. The assistant work (issue #3486) only adds what the bank said about a row, because Enable Banking stores no download to read it from again. The rule that an assistant never decides is its own invariant, INV-BANKSYNC-006.
- A preview stores its possible duplicates only for an account that needs its preview anyway. Otherwise just looking at a preview would stop the daily sync.
- A preview stores nothing that would change the dates its confirmation reads, or the confirmation is refused because "the bank's data changed".
- An undo makes the row wait in the bank account linked now, if the bank gives it the same identity. The imported-rows ledger belongs to the Monize account, so a bank connected again finds the released key free.

In the code: `backend/src/bank-sync/bank-sync-waiting-rows.ts`, `windowIncluding` in `bank-sync-window.ts`, `waitAgain` in `bank-row-decisions.service.ts`.
- The decision log stores the id of the imported-rows ledger row a decision wrote, and the undo deletes only that id. An exception can be taken back in the preview and added again, and the newer one has the same key and flag.
- A proposal and the log store the source (monize or mcp) beside the name. A name lookup can fail without refusing the call, and a missing name alone read as the assistant inside Monize. Anything not explicitly "monize" is shown as an unnamed connection.

In the code: `ledger_row_id` and `assistant_source` in `bank_sync_decision_log`, `releaseKey` in `backend/src/bank-sync/bank-row-decisions.service.ts`, `bankRowAssistant` in `bank-row-decisions.types.ts`.
- When issue #3489 landed, its window design replaced this branch's. The widening of every read to the oldest waiting row and the 89-day limit are gone. An undone row waits like any other: the syncs leave it alone by its key, a review reads back to its date, and it can be decided again from its stored content.
- The count of held duplicates is taken from the waiting rows and the register when a row waits that the write was not given. That covers rows older than the window, rows held after an older download, and rows an undo released meanwhile.

In the code: `storePreviewedRows` and `updateWaitingRows` in `backend/src/bank-sync/bank-sync-waiting-rows.ts`, `keepPreviewedRows` in `bank-sync.service.ts`.
- The register's Copy menu and the shared "More actions" menu close only on a scroll that moved their button. They used to close on any scroll event.
- The cause: a browser delivers the scroll event a frame after the scroll itself. Playwright scrolls a control into view and clicks at once, so on a slow runner the click came first, the menu opened in the right place, and the event of the earlier scroll closed it. It looked like a flaky test, failing all three attempts on one CI shard.

## Tried and ruled out
- Moving the last success date back on an undo: the account then read far back for ever, and a SimpleFIN cursor repeated history. The read is widened to the oldest waiting row instead.
- Moving the count of held duplicates by one per decision: a skipped row can come to look like an entry later, so the count hid a duplicate that still waited. It is counted from the pairs.
- Counting every waiting row against the SimpleFIN cursor: a row dated after the batch being read stopped it, and the same batch was offered for ever.
- Comparing the exception's timestamp with the log's: both are the transaction start time, but a JavaScript Date loses the microseconds, and a keep or a merge has no such timestamp.
- Blaming the two-replica stack or a register reload: the log of page events shows the row never remounts. Load only changes the order of the two events.
- Retrying the click in the spec: it would hide a menu that closes itself for a person too.

## Watch out
- Closing a proposal because the bank left a row out must also clear its link to the row, or the assistant is told the person dismissed it.
- Issue #3489 reworks the same window, count and waiting-row code. Whichever lands second has to merge the designs, not only the lines.
- The ledger row id is deliberately not a foreign key: the log outlives the row, and an id that is gone is what refuses the undo.
- An account upgraded from before #3488 counts held rows it never stored, and that gap is what protects the skipped rows beside them. A preview that stored only the duplicates would close the gap, and the next sync would import the skipped rows unasked. It stores everything the next write would hold.
- Ten runs at one CPU did not reproduce it; the two-replica stack with two workers and 1.5 CPUs failed 2 of 10. Logging click, scroll and menu changes from an init script named the cause in one run.
- jsdom lays nothing out, so a test that a scroll closes the menu must move the button by hand.

In the code: useRowMenuPlacement (frontend/src/components/ui/row-actions/), RowActionsOverflow.test.tsx, e2e/tests/shared-expenses-from-transaction.spec.ts.
