---
title: "The Pebble account page draws the portfolio history as the dashboard hero's chart, not as the faint backdrop"
author: Node
date: 2026-12-22
branch: claude/issue-3227
cost: { minutes: 14, tokens: 196705 }
id: l-1d9fd1d8
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/accounts/investment-detail/InvestmentDetailView.test.tsx
  - frontend/src/components/accounts/investment-detail/InvestmentDetailView.tsx
  - frontend/src/components/investments/PortfolioHistoryChart.test.tsx
  - frontend/src/components/investments/PortfolioHistoryChart.tsx
  - frontend/src/components/investments/PortfolioSummaryCard.test.tsx
  - frontend/src/components/investments/PortfolioSummaryCard.tsx
  - frontend/src/components/investments/PortfolioValueBackdrop.tsx
  - frontend/src/components/investments/portfolio-value-series.ts
  - frontend/src/components/investments/usePortfolioHistorySeries.ts
  - frontend/src/components/investments/variants/PortfolioHeadline.test.tsx
---

## Decided
- Issue #3227 asked for the chart to look as it does "in the Hero top section". That was read as the dashboard hero's portfolio set: a readable chart beside the figure with high/low bubbles and a tooltip. It was not read as the faint shape behind the Investments page headline.
- Pebble only, as the issue says; the other styles never send the request.
- It plots the securities without cash, like every other portfolio value chart, so on an account holding cash the line ends below the headline. That is deliberate and the user guide says so.

In the code: `PortfolioHistoryChart` via the `valueChart` slot of `PortfolioSummaryCard`; `usePortfolioHistorySeries` is shared with `PortfolioValueBackdrop`.

## Tried and ruled out
- Falling back to the hero's empty plot when no month could be valued: it says nothing about why, so the cause (price or rate) is carried on the point and named.

## Watch out
- The refresh key is the page's write key plus its price refresh key, because the headline moves on both; the value chart further down only takes the write key.
