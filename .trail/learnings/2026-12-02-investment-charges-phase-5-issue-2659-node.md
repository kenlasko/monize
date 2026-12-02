---
title: "Investment charges phase 5 (issue 2659): investment lines inside split transactions"
author: Node
date: 2026-12-02
branch: claude/issue-2659
cost: { minutes: 69, tokens: 498872 }
touches:
  - docs/specs/investment-charges.md
  - backend/src/transactions/transaction-split.service.spec.ts
  - backend/src/transactions/transaction-split.service.ts
  - backend/src/transactions/transactions.service.ts
  - frontend/src/components/transactions/split-rows.charges.test.ts
  - frontend/src/components/transactions/split-rows.ts
  - backend/src/action-history/action-history.service.spec.ts
  - backend/src/transactions/investment-split-line.util.spec.ts
  - backend/src/transactions/investment-split-line.util.ts
  - frontend/src/components/transactions/InvestmentSplitFields.charges.test.tsx
---

## Decided
- The split's investment line takes `charges` and `incomeCategoryId` through `TransactionInvestmentSplitDto` (backend/src/transactions/dto/create-transaction-split.dto.ts), a subclass used only by `CreateTransactionSplitDto`. The scheduled DTOs share `InvestmentSplitDto` and would silently drop the fields until phase 6.
- `createEmbeddedForSplit` already resolved charges since phase 2; this phase opened the DTO, the payload check (`investmentSplitLineCharges`), the reads that attach lines to embedded rows (findOne, findAll, findRegisterRowsByIds, getRecent via `attachSplitInvestmentCharges`) and the client.
- Client rule, in one place (`investmentSplitPayload`, `keepsStoredCharges`, `investmentLineCommission` in frontend/src/components/transactions/split-rows.ts): a line that is the stored row with lines equal by value resends the stored commission at 4 places and no lines; every other line states `charges` (even []) and, on an income action, `incomeCategoryId` (even null). The line's amount is worked out from the same figure the payload sends.
- Lines are restated on every save when the split holds, or opened with (`sharesCarryKey`), two lines of the same security and action: the server's carry (`takeCarriedSeries`, `takeCarriedCharges`) cannot tell them apart. This clears their review marker, accepted and written in spec 11.3.
- The undo snapshot of a split line records `investmentLineSnapshot` (action, security, quantity, commission, lines, income category; not price or total), so an edit of only those is refused with UNDO_SPLIT_LEGS_CHANGED instead of half applied.

## Tried and ruled out
- Sending `charges` only when changed and `commission: 0` for a new line: a new line beside a removed stored row of the same security and action inherited that row's lines and income category through the loose carry.
- Price and total in the undo snapshot: a save rebuilds a legacy distribution at a price derived from its total (`embeddedLineEntryPrice`), so a payee-only edit became un-undoable.
- Skipping the validateSplits amount check whenever a line states neither lines nor commission: the AI/MCP preview then accepted what the commit refused. The skip is now `replacesStoredLines`, passed only by the two edit paths.

## Watch out
- Integration tests call the services directly and bypass DTO validation, so they pass whether or not a DTO field exists; the whitelist is proven by create-transaction-split.dto.spec.ts.
- The split write takes the category-owner shared lock before the holdings advisory lock (every investment line), the reverse of a standalone trade; a queued type change between them is a soft cycle PostgreSQL's deadlock detector resolves after deadlock_timeout.
- Pre-existing and left: an embedded row with a negative (rebate) commission cannot be resent, `@Min(0)` on the split DTO refuses it; the reconcile page opens splits from `getReconciliationData`, which joins no embedded rows.
