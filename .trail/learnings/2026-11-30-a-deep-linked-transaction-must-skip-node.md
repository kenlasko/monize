---
title: "A deep-linked transaction must skip useRetainScrollPosition's restore (issue 2611 review)"
author: Node
date: 2026-11-30
branch: claude/issue-2611
cost: { minutes: 5, tokens: 53259 }
touches:
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/app/transactions/page.tsx
  - frontend/src/hooks/useHighlightTarget.test.ts
  - frontend/src/hooks/useHighlightTarget.ts
  - frontend/src/hooks/useRetainScrollPosition.test.ts
  - frontend/src/hooks/useRetainScrollPosition.ts
  - frontend/src/lib/scroll-settle.test.ts
  - frontend/src/lib/scroll-settle.ts
  - frontend/src/test/intl-harness.guard.test.ts
---

## Decided
- On /transactions the targeted load ends with setTransactions and setIsLoading(false) in one commit. Child effects run before parent effects, so the row's scrollIntoView ran first and the page's useRetainScrollPosition restore ran after it. The restore went to scrollTo(0, 0) for a place kept under another register, or to the old offset, re-applied on its own body ResizeObserver. That moved the page off the linked row, and is likely the main cause of the bug, more than late-loading content above the list.
- useRetainScrollPosition(ready, contentKey, yieldToTarget) skips the restore for the whole visit when yieldToTarget is true. Transactions passes !!filters.highlightTransactionId, which the filter init sets in the same commit as filtersInitialized, so it is already set when ready turns true.
- The "re-apply while the page grows, give way to the reader" loop is written once, as holdScrollWhileSettling in frontend/src/lib/scroll-settle.ts, with READER_SCROLL_INPUT_EVENTS (wheel, touchstart, keydown, pointerdown).
## Tried and ruled out
- Two independent ResizeObservers on document.body, one per hook. Whichever registered last wins every resize.
## Watch out
- page.test.tsx mocks TransactionList, so it can only assert that window.scrollTo was not called on a deep-linked visit. The row's own scroll is covered in TransactionRow.test and TransactionList.uiStyles.test.
- This supersedes the cause named in the earlier 2611 learning; that learning's hook details still hold.
