---
title: Mortgage fee settlement by payment matching (issue 2855)
author: Node
date: 2026-12-06
branch: claude/issue-2855
cost: { minutes: 23, tokens: 276368 }
touches:
  - backend/test/integration/mortgage-fee-settlement.integration.spec.ts
  - docs/specs/mortgage-fees.md
  - docs/system-invariants.md
  - docs/future-plans/mortgage-fees-tasks.md
  - docs/future-plans/mortgage-fees.md
  - docs/specs/loan-installment-settlement.md
  - website/docs/accounts.html
  - website/docs/accounts.md
  - website/docs/rules.html
  - website/docs/rules.md
---

## Decided
- The settlement planner (`plan-loan-settlement.ts`) reprices each fee line at the matched slot on `debtBefore` (the folded debt), via `priceInstallment` purpose `settlement` (now `reprice: purpose !== "posting"`). It never reads the stored template line: the bank debited what the slot charged.
- Fees are collected first. The amount policy (`applyAmountPolicy`) runs unchanged on `paid - fees` against the loan's P/I/E/T. A row that pays no more than the fees is `installment_amount_shortfall` under either policy. Refusal `expected` is the bill (T + fees).
- `pricingColumn` adds `fees` after `lines` only when there are fees, so a no-fee record (and its fingerprint) is byte-identical. `booked`, `lines` and `difference` describe the loan portion.
- A PERCENT_ORIGINAL_BALANCE fee without an original principal is named as missing `originalPrincipal` at row 13, before the slot is chosen.
- The four refusals of fees with payment matching (mortgage create, payment setup, createMatchingRule, LoanFeesService.replace), their backend error key and the two frontend notes are removed.

## Tried and ruled out
- Pricing settlement fee lines from the stored template amounts (as the posting does): wrong for every slot but the cursor, and stale even there after a fold.

## Watch out
- `loadLoanSettlementFacts` now reads `LoanFee`. Unit specs that mock the scoped manager must register `LoanFee` in `createScopedDbMocks`, or `getRepository` throws.
- The Loan Details settled-installments table (`LoanSettlementsTable`, `listSettlements`) shows principal, interest and extra only. The fee amounts live in the claim's `pricing.fees` and are not surfaced there yet.
- PG check: `backend/test/integration/mortgage-fee-settlement.integration.spec.ts`. A throwaway `mirror.gcr.io/library/postgres:18` on another port works with `DATABASE_PORT`.
