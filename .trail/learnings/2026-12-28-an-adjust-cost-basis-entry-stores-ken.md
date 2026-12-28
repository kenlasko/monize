---
title: "An Adjust Cost Basis entry stores the difference it made, and a confirmed card also states the statement's figure so a stale one is refused"
author: Ken
date: 2026-12-28
branch: feat/adjust-cost-basis
cost: { minutes: 109, tokens: 1865954 }
id: l-841023f8
scope: repo
status: active
src: agent
touches:
  - backend/src/i18n/locales/en/errors.json
  - backend/src/i18n/locales/xx/errors.json
  - backend/src/securities/basis-adjustment-write.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - docs/specs/adjust-cost-basis.md
  - frontend/src/components/investments/BasisAdjustmentFields.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.basis-adjustment.test.tsx
  - frontend/src/i18n/messages/en/investments.json
  - frontend/src/i18n/messages/xx/investments.json
---

## Decided
- Ken chose to build a dedicated Adjust Cost Basis action for issue 3344 instead of documenting the remove-and-add-back workaround, in one pull request covering every layer.
- Only the signed difference is stored. A stored target would silently absorb every later correction of an earlier trade.
- Because the difference is worked out when a card is built and written later, a confirmed assistant or MCP card sends both the difference and the statement's figure, and the write refuses when they no longer agree. Two statements for one holding in one batch would otherwise save a second change worked out before the first.
- A statement equal to the cost basis at the currency's own decimal places is no change. An averaged cost carries fractions of a cent nobody is shown.
- The form shows an exchange rate for a foreign-currency security although nothing is paid: the row's rate turns the change into the account's currency for gains, and the server refuses a date with no rate.

In the code:
- `resolveBasisAdjustmentWrite` (backend/src/securities/basis-adjustment-write.ts), spec in docs/specs/adjust-cost-basis.md, invariant INV-HOLDING-005.
- The MCP tools/list byte caps were met by trimming descriptions, not by raising them.

## Tried and ruled out
- Refusing a request that states both the difference and the target: it left the batch and stale-card cases unprotected.
- Judging a report row that pools accounts against the pooled cost: an account whose own cost could not cover a decrease then looked known, against the lots.
- Rebuilding only the adjusted account's rows for the stored average: shares that arrived by transfer then took the transfer's recorded price, not what the source account released, so the stored figure missed the statement's.

## Watch out
- Correcting the source account of a transfer still does not refresh the receiving account's stored average until something writes to it, and the custom investment report still prices a transfer in from its own recorded price. Both are older than this change and apply to every edit.
- Changing a priced trade into an unpriced action on the same date leaves the old trade's price in the security's price history. Also older.
