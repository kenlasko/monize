---
title: Account Balances chart keeps zero-balance accounts only when the reader picked accounts
author: Node
date: 2026-12-17
branch: claude/issue-3099
cost: { minutes: 6, tokens: 78757 }
id: l-f0b0e42d
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/app/transactions/page.tsx
  - frontend/src/components/transactions/AccountBalancesBarChart.test.tsx
  - frontend/src/components/transactions/AccountBalancesBarChart.tsx
  - website/docs/search-index.json
  - website/docs/transactions.html
  - website/docs/transactions.md
---

## Decided
Issue #3099 (Ken approved in discussion #3094): zero-balance accounts stay hidden in the Transactions Account Balances bar chart by default (many closed/emptied accounts would crowd it), but any non-empty Accounts filter keeps them. With a selection, an all-zero scope draws $0 bars instead of the zero-balances banner.

## Watch out
A zero has no logarithm: on a log axis the zero bar's value is set to null (account keeps its slot and label) rather than handing recharts 0. The average/total/count include the zero accounts when shown.

In the code: showZeroBalances = filters.filterAccountIds.length > 0 in frontend/src/app/transactions/page.tsx; plottedData in frontend/src/components/transactions/AccountBalancesBarChart.tsx. Page tests drive the filter with mockSearchParams.value = 'accountIds=...'.
