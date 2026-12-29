---
title: "The rolling annual forecast shows unbudgeted spending, keeps transfers out of the result, and counts a trading fee once"
author: Node
date: 2026-12-29
branch: claude/issue-3396
cost: { minutes: 87, tokens: 753121 }
id: l-7edf2297
scope: repo
status: active
src: agent
touches:
  - backend/src/budgets/budget-spending.util.ts
  - backend/test/integration/annual-forecast.integration.spec.ts
  - docs/specs/rolling-annual-forecast.md
  - website/docs/budgets.html
  - website/docs/images/report-rolling-forecast.light.png
  - website/docs/images/report-rolling-forecast.png
  - website/docs/reports.html
  - website/docs/search-index.json
  - backend/src/built-in-reports/annual-forecast.service.ts
  - frontend/src/components/reports/RollingForecastReport.test.tsx
---

## Decided
Ken answered "All A" on issue #3396 (2026-12-29):
- Categories the budget has no line for get rows of their own, with actuals in finished months and nothing after. A float line keeps covering them where the budget has one.
- Transfers have a section of their own and are in no result.
- While realized gains are shown, categorized trading fees of the finished months are added back on their own line, so each counts once, shares still held included.
- Realized gains of every investment account count, even accounts the budget excludes.
- The current month always shows the budget.

A categorized transfer is on one row, once. An outgoing transfer line takes it. An income line or the transfers-in switch takes a month's transfers only while the month's net is above zero, because those rows stop at zero.

In the code: `unlinedCategoryIds` and `leaveShownTransfers` in `backend/src/budgets/budget-spending.util.ts`; `docs/specs/rolling-annual-forecast.md`.

## Tried and ruled out
- Leaving out only the leg a transfer line reads. Both legs hold the category, so the other one stayed behind as money in under Expenses.
- Leaving out every leg that faces an income source. In a month with more going out than coming in, the income row shows zero and the money was on no row.

## Watch out
- The budget's own lines, its float included, still count a categorized transfer beside a transfer line, as on the budget page. That is the documented rule, not a bug of the forecast.
- Only the integration spec against real PostgreSQL shows these cases; the unit spec mocks the spending query.
