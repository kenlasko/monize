---
title: "Strip the ' - Brokerage' suffix on investment surfaces"
author: Node
date: 2026-12-03
branch: claude/issue-2731
cost: { minutes: 9, tokens: 83362 }
touches:
  - frontend/src/components/investments/InvestmentTransactionList.test.tsx
  - frontend/src/components/investments/InvestmentTransactionList.tsx
  - frontend/src/components/reports/InvestmentReportForm.test.tsx
  - frontend/src/components/reports/InvestmentReportForm.tsx
  - frontend/src/components/reports/InvestmentReportViewer.tsx
  - frontend/src/components/reports/InvestmentTransactionHistoryReport.test.tsx
  - frontend/src/components/reports/InvestmentTransactionHistoryReport.tsx
  - frontend/src/components/reports/MonteCarloHoldingStatsTable.tsx
  - frontend/src/components/reports/MonteCarloReport.tsx
  - frontend/src/components/reports/PortfolioValueReport.tsx
---

## Decided
Any surface showing an investment account name goes through useMainAccountName (hooks/useMainAccountName.ts), never account.name or the server's accountName: the investment register list, the transaction history, portfolio value, sector weighting and Monte Carlo reports, and the investment report pickers now do.

## Tried and ruled out
Stripping server-side (backend accountName in portfolio/monte-carlo payloads): the localized suffix words live in the client catalog, so the client strips.

## Watch out
Test fixtures with accounts lacking a name throw in getMainAccountName; fixtures must carry a name.
