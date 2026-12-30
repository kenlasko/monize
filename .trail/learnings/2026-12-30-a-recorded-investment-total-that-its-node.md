---
title: "A recorded investment total that its price does not reproduce is kept on edit, and replacing it is an explicit choice"
author: Node
date: 2026-12-30
branch: claude/issue-3427
cost: { minutes: 24, tokens: 366534 }
id: l-4f4ecc1e
scope: repo
status: active
src: agent
touches:
  - backend/src/investment-reports/investment-transaction-summary.service.spec.ts
  - backend/src/investment-reports/investment-transaction-summary.service.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/test/integration/redemption-recorded-total.integration.spec.ts
  - docs/frontend/financial-figures.md
  - docs/ms-money-data-model.md
  - docs/specs/redemption-accrued-interest.md
  - docs/system-invariants.md
  - frontend/src/components/investments/InvestmentTransactionForm.recordedTotal.test.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.test.tsx
---

## Decided
- Issue #3427: when Money renews a CD, its total, interest and cash agree with each other, but its quantity times price less the fee comes to the whole cash payout, interest included. The recorded total is the fact, so the import is unchanged and the edit form keeps that total until the person restates it. A note names what the other fields come to and a button takes that figure.
- While it keeps the total the form sends none, so the server moves the cash only by a changed fee or interest and leaves the price alone.
- Reports that list trades print a redemption with its interest, because the interest's own row is left out of that list.

In the code: `unreproducedTradeTotal` and `investmentRowTotal` in frontend/src/lib/investment-actions.ts; `keptTotal` in InvestmentTransactionForm.tsx; `resolveEditedInvestmentAmounts` on the server.

## Tried and ruled out
- Deriving the price from the total at import: it shows a price (0.9702) Money never showed.
- Treating every stated total beside a changed fee as the person's choice: a client that resends the stored total would then stop the fee from moving it. Only a total the new figures come to exactly is honoured.

## Watch out
- A form test fixture whose total is rounded to the cent now opens on that stored total, not on quantity times price.
- Money gives no reason for the renewal figures; whether it intends the interest to be inside the payout is unknown.
