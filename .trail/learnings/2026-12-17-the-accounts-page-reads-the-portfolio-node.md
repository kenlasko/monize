---
title: "The Accounts page reads the portfolio valuation, not the summary, so its first load does not wait for since-inception returns"
author: Node
date: 2026-12-17
branch: claude/issue-3109
cost: { minutes: 5, tokens: 66680 }
id: l-6963665a
scope: repo
status: active
src: agent
touches:
  - docs/backend/securities-and-providers.md
  - frontend/src/app/accounts/page.test.tsx
  - frontend/src/app/accounts/page.tsx
---

## Decided
Issue #3109 (Accounts page slow to show its list on a first load): the page waited on GET /portfolio/summary inside the same Promise.all as the account list, and the summary walks every calendar day of history for TWR/MWR/CAGR. The page reads only holdingsByAccount (market value, unpriced count, quantities, valuationComplete), so it now calls getPortfolioValuation, as the dashboard has since #2075's follow-up.

## Watch out
The speed-up was found by reading the code, not timed on a real portfolio. If the page is still slow, look next at GET /accounts (findAll's per-account counts) and at whether the list should draw before the valuation lands.

In the code: frontend/src/app/accounts/page.tsx fetchAccounts; the page snapshot field is now portfolioValuation (an old snapshot reads as null and is replaced by the mount load).
