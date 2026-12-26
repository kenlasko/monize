---
title: A closed account shows in the investment trade form only on a trade that already uses it
author: Node
date: 2026-12-26
branch: claude/issue-3308
cost: { minutes: 18, tokens: 195652 }
id: l-17845028
scope: repo
status: active
src: agent
touches:
  - docs/frontend/forms-and-formatting.md
  - frontend/src/components/investments/InvestmentRegisterPanel.test.tsx
  - frontend/src/components/investments/InvestmentRegisterPanel.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.closedAccounts.test.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - frontend/src/components/investments/row-account-options.ts
  - frontend/src/hooks/useInvestmentData.test.tsx
  - frontend/src/hooks/useInvestmentData.ts
  - website/docs/accounts.html
  - website/docs/accounts.md
---

## Decided
The pages that open the trade form hand it every account, closed ones included, and the form decides what to offer. A closed account is offered only when the opened trade stores it or it is the current pick. A copied trade (Duplicate or the history list) drops a closed funding account and starts on the default, because a new entry cannot post to a closed account. The brokerage, settlement and transfer pickers follow the same rule as the funding one.

In the code: `rowAccountOptions` in `frontend/src/components/investments/row-account-options.ts`; `accountsApi.getAll(true)` in `useInvestmentData` and `InvestmentRegisterPanel`.

## Tried and ruled out
Keeping only the current pick, as the cash form does: once the person picks another account, the closed one vanishes and they cannot go back to it.

## Watch out
The server still refuses an edit that moves money in a closed account (`updateBalance` is open-only). An edit of only the memo saves. An option exercise stores its accounts on the linked stock row, which loads after the form opens, so that row's accounts must be kept too.
