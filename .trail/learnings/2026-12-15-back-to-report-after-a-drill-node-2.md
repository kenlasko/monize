---
title: "Back to report after a drill-down: only a report's own router push to filtered Transactions marks it, and settings restore once"
author: Node
date: 2026-12-15
branch: claude/issue-3061
cost: { minutes: 9, tokens: 51086 }
id: l-13b78ca3
scope: repo
status: active
replaces: l-5c31460a
src: agent
touches:
  - docs/frontend/ui-conventions.md
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/components/providers/ReportReturnTracker.tsx
  - frontend/src/components/reports/AccountBalancesReport.tsx
  - frontend/src/components/reports/CashFlowReport.tsx
  - frontend/src/components/reports/CashFlowSankeyReport.tsx
  - frontend/src/components/reports/CustomReportViewer.tsx
  - frontend/src/components/reports/DuplicateTransactionReport.tsx
  - frontend/src/components/reports/ForeignCurrencyFeesReport.tsx
  - frontend/src/components/reports/IncomeBySourceReport.tsx
---

## Decided
- Issue #3061 (Ken): Transactions shows "Back to report", left of Quick Add, only on the visit a report drill-down opened; any other route drops it. It is passed as PageHeader `actions` only while the store has an origin, since a non-empty `actions` turns the action row on below `xl`.
- The drill-down is marked explicitly: report components use `useReportRouter` instead of `useRouter`, and its `push` of a `/transactions?...` URL (filters present) calls `markReportDrillDown`, which snapshots the href, scroll and every mounted `useReportState` value while the URL is still the report's.
- `useReportState` (useState drop-in) reads a snapshot value back once, on the mount the button or popstate Back caused; the key is deleted from the restore copy in an effect (not the initializer, for StrictMode), so a card remounted later in the same stay starts from its default.

## Tried and ruled out
- Recording any click/keydown on a /reports page as the gesture (review finding): the header's Transactions link and global shortcuts then showed the button too.
- Keying remembered values by `window.location.pathname` in the hook: mid client-navigation the new page renders while the URL still holds the page being left. `usePathname()` would work but ~40 report tests mock next/navigation without it.

## Watch out
- A new report that drills into Transactions must use `useReportRouter`, or it gets no button.
- Tests that leave the button mounted must reset the store inside act() in afterEach, or the act guard fails the NEXT test.

In the code: frontend/src/hooks/useReportRouter.ts, frontend/src/hooks/useReportState.ts, frontend/src/store/reportReturnStore.ts, frontend/src/components/providers/ReportReturnTracker.tsx, frontend/src/components/transactions/BackToReportButton.tsx
