---
title: "A closed account shows on a trade that already uses it, and is never copied into a new one"
author: Node
date: 2026-12-26
branch: claude/issue-3308
cost: { minutes: 7, tokens: 39073 }
id: l-dc2dff81
scope: repo
status: active
replaces: l-17845028
src: agent
touches:
  - docs/frontend/forms-and-formatting.md
  - frontend/src/components/investments/InvestmentTransactionForm.closedAccounts.test.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - frontend/src/components/investments/row-account-options.ts
---

## Decided
The pages that open the trade form hand it every account, closed ones included, and the form decides what to offer. A closed account is offered only when the opened trade stores it or it is the current pick. A copied trade (Duplicate or the history list) takes no closed account: the funding account starts on the default, and a brokerage or transfer account starts blank. The server refuses a transfer edit only when it moves the destination to a closed account, because the form resends the stored one on every save.

In the code: `rowAccountOptions` in `frontend/src/components/investments/row-account-options.ts`; `copiedAccountId` in `InvestmentTransactionForm.tsx`; `updateLinkedTransfer` in `investment-transactions.service.ts`.

## Tried and ruled out
Keeping only the current pick, as the cash form does: once the person picks another account, the closed one vanishes and they cannot go back to it.
Dropping only a closed funding account from a copy: review caught that a closed brokerage was still carried over, and creating a trade has no closed check on the brokerage itself.

## Watch out
The server still refuses an edit that moves money in a closed cash account (`updateBalance` is open-only). An option exercise stores its accounts on the linked stock row, which loads after the form opens, so that row's accounts must be kept too.
