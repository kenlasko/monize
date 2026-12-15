---
title: "Back to report after a drill-down: report settings are snapshotted at the click, not keyed by URL"
author: Node
date: 2026-12-15
branch: claude/issue-3061
cost: { minutes: 22, tokens: 190704 }
id: l-5c31460a
scope: repo
status: active
src: agent
touches:
  - docs/frontend/ui-conventions.md
  - frontend/src/hooks/useReportState.test.ts
  - frontend/src/hooks/useReportState.ts
  - frontend/src/store/reportReturnStore.test.ts
  - frontend/src/store/reportReturnStore.ts
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
---

## Decided
- Issue #3061 (Ken): Transactions shows a "Back to report" button, left of Quick Add, only on the visit a report drill-down opened; any other route drops it. It is passed as PageHeader `actions` (drawn at every width) only while the store has an origin, since a non-empty `actions` turns the action row on below `xl`.
- A report's settings come back through `useReportState` (a useState drop-in). Each mounted instance registers its live value; the click/keydown capture listener in `ReportReturnTracker` snapshots them into the origin; the mount the button (or popstate Back) causes reads them. Opening the report from the menu still starts from defaults.
- Only the reports that drill into Transactions, plus useDateRange / useReportPeriod offset / useTaggedFundsFilter, were converted.

## Tried and ruled out
- Keying remembered values by `window.location.pathname` read in the hook: during a client navigation the new page renders while the URL still holds the page being left, so values were filed under /transactions or /reports. `usePathname()` would be right but ~40 report tests mock next/navigation without it.

## Watch out
- Tests that leave the button mounted must reset the store inside act() in afterEach, or the act guard fails the NEXT test.
- interactive-row.guard flags any `key === 'Enter' || key === ' '` check, so the tracker records every keydown.

In the code: frontend/src/store/reportReturnStore.ts, frontend/src/hooks/useReportState.ts, frontend/src/components/providers/ReportReturnTracker.tsx, frontend/src/components/transactions/BackToReportButton.tsx
