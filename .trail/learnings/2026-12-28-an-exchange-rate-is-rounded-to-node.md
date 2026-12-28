---
title: "An exchange rate is rounded to ten places before it converts anything, in every path that previews, books or stores it"
author: Node
date: 2026-12-28
branch: claude/issue-3378
cost: { minutes: 36, tokens: 231019 }
id: l-bdb17dc5
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-amount-estimate.service.spec.ts
  - backend/src/scheduled-transactions/scheduled-amount-estimate.service.ts
  - backend/src/scheduled-transactions/scheduled-transactions.service.spec.ts
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - docs/financial-semantics.md
  - frontend/src/components/scheduled-transactions/PostTransactionDialog.test.tsx
  - frontend/src/components/scheduled-transactions/PostTransactionDialog.tsx
  - frontend/src/components/transactions/TransactionForm.test.tsx
  - frontend/src/components/transactions/useTransactionFormModel.ts
  - frontend/src/i18n/messages/de/transactions.json
---

## Decided
Issue #3378: a rate read from a pair stored the other way round is a raw 1/x. The rate lookup the forms call now returns it at ten places, because the form sends that figure back on save and the server refuses more places. Every scheduled path that converts and then stores or reports the rate had to round first as well: posting, the nightly estimate refresh, the history-based estimate. Otherwise the amount booked is not the one the post dialog previewed.

## Tried and ruled out
Rounding only the lookup the forms call. It fixes the reported error, but the post dialog sends no rate unless the reader typed a total, so the server looks the rate up again and multiplied by the raw one. Review caught this.

## Watch out
- The gap is invisible in ordinary fixtures: it needs a raw reciprocal and a very large fiat amount, or a coin account. 100,000,000 JPY at 1/184.37 gives 542387.59 rounded and 542387.5902 raw.
- A tiny positive rate rounds to zero, which must read as "no rate", so check for zero after rounding, not only before.
- A converted total typed with the opposite sign derives a negative rate; the forms refuse it before sending.

In the code: `resolveFxRateOrNull` in `backend/src/common/fx-entry.util.ts`, `resolveFxForPosting` and `refreshForeignCurrencyEstimates` in `backend/src/scheduled-transactions/scheduled-transactions.service.ts`, `rateFor` in `backend/src/scheduled-transactions/scheduled-amount-estimate.service.ts`, `docs/financial-semantics.md` "Precision".
