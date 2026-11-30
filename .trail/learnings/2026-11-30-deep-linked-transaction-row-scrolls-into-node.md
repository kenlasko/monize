---
title: Deep-linked transaction row scrolls into view and holds while the page settles (issue 2611)
author: Node
date: 2026-11-30
branch: claude/issue-2611
cost: { minutes: 7, tokens: 95796 }
touches:
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
  - frontend/src/hooks/useHighlightTarget.test.ts
  - frontend/src/hooks/useHighlightTarget.ts
---

## Decided
- The Transactions deep-link (`targetTransactionId`) row scroll goes through the shared `useScrollIntoViewWhen` in `frontend/src/hooks/useHighlightTarget.ts`, the same one PayeeList, SecurityList, CategoryList and ScheduledTransactionList use. TransactionRow and PebbleRow both attach its ref.
- The hook centers the row, then re-centers it on every `document.body` ResizeObserver callback for `SCROLL_SETTLE_MS` (3s). It stops early on wheel, touchstart, keydown or mousedown, or when `active` goes false. It uses behavior 'auto' under prefers-reduced-motion.
## Tried and ruled out
- Scrolling once on mount. The account widget, the dynamic BalanceHistoryChart and the filter panel draw in afterwards and push the row back off screen, which was the reported bug.
- Stopping on the `scroll` event. Our own scrollIntoView fires it.
## Watch out
- The hook skips an element that is not `isConnected`, so a test's fake `{ scrollIntoView }` object no longer scrolls. Append a real element to document.body.
- trail check flags the help-panel learning that ruled out scrollIntoView. That learning is about a jump inside a side panel that must not move the page; moving the page is intended here.
