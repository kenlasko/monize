---
title: "An investment report's Total Annualized Return is each holding's XIRR, not its cost-basis return compounded"
author: Node
date: 2026-12-27
branch: claude/issue-3319
cost: { minutes: 29, tokens: 408394 }
id: l-19e1c471
scope: repo
status: active
src: agent
touches:
  - backend/src/investment-reports/annualized-return.util.spec.ts
  - backend/src/investment-reports/annualized-return.util.ts
  - backend/src/investment-reports/investment-report-data.service.ts
  - docs/specs/investment-report-period-returns.md
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/en/reports.json
  - frontend/src/i18n/messages/es/reports.json
---

## Decided
Issue #3319, Ken agreed to every recommendation: the existing column changed meaning (no second column beside it), it starts at 30 days like the portfolio's money-weighted return, and shares that arrived without a cost count at the close on their date, as the period columns do. The column stays blank when no single rate exists; it never falls back to the old formula.

## Tried and ruled out
- A separate "Money-Weighted Return (XIRR)" column: it leaves the misleading figure on offer beside the right one.
- Reading the combined row's quantity from the pooled replay: a split recorded in two accounts scales the pooled shares twice, so the quantity check blanked healthy rows. Each account's own shares are added up instead.
- Solving a short position: its money comes in before it goes out, so the rate reads a gain as a loss. It is blank.

## Watch out
- Stored closes are taken as raw everywhere, while a provider's backfilled history may be restated for later splits. Shares added or transferred in before a split can then be undervalued, here and in the period columns and the portfolio's figure alike. Fix that at the price series, not in one column.
- A total loss is a known -100%, which the solver itself cannot reach.

In the code: backend/src/investment-reports/annualized-return.util.ts, backend/src/common/time-series/xirr.util.ts, docs/specs/investment-report-period-returns.md section 7.
