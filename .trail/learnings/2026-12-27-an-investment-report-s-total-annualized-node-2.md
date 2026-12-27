---
title: "An investment report's Total Annualized Return is each holding's XIRR, and is blank where a split makes a close unreadable"
author: Node
date: 2026-12-27
branch: claude/issue-3319
cost: { minutes: 3, tokens: 3354 }
id: l-50205ac1
scope: repo
status: active
replaces: l-19e1c471
src: agent
touches:
  - backend/src/investment-reports/annualized-return.util.ts
  - backend/src/common/time-series/xirr.util.ts
  - docs/specs/investment-report-period-returns.md
---

## Decided
Issue #3319, Ken agreed to every recommendation: the existing column changed meaning (no second column beside it), it starts at 30 days like the portfolio's money-weighted return, and shares that arrived without a cost count at the close on their date, as the period columns do. The column stays blank when no single rate exists; it never falls back to the old formula. Beyond what Ken was asked: shares valued at a close and split later leave it blank, because a stored close may be raw or restated for the split and nothing says which.

## Tried and ruled out
- A separate "Money-Weighted Return (XIRR)" column: it leaves the misleading figure on offer beside the right one.
- Keeping the raw-close convention across a split for consistency with the other columns: a flat holding then printed about 41% a year. The performance report already withholds a price change across a split for the same reason.
- Reading the combined row's quantity from the pooled replay: a split recorded in two accounts scales the pooled shares twice, so the quantity check blanked healthy rows. Each account's own shares are added up instead.
- Solving a short position: its money comes in before it goes out, so the rate reads a gain as a loss. It is blank.

## Watch out
- The period columns (1 week to 3 years) and the portfolio's money-weighted figure still value a share movement before a split at the stored close. That belongs at the price series, not in one column.
- A total loss is a known -100%, which the solver itself cannot reach.

In the code: backend/src/investment-reports/annualized-return.util.ts, backend/src/common/time-series/xirr.util.ts, docs/specs/investment-report-period-returns.md section 7.
