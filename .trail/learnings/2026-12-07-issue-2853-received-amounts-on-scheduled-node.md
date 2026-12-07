---
title: "Issue #2853: received amounts on scheduled split transfer lines, at posting and on an override"
author: Node
date: 2026-12-07
branch: claude/issue-2853
cost: { minutes: 47, tokens: 284296 }
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.spec.ts
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - docs/financial-semantics.md
  - docs/future-plans/split-cross-currency-transfer-tasks.md
  - docs/future-plans/split-cross-currency-transfer.md
  - docs/specs/scheduled-split-received-amount.md
  - docs/specs/split-cross-currency-transfer.md
  - docs/system-invariants.md
  - docs/verification-contract.md
  - frontend/src/components/scheduled-transactions/OverrideEditorDialog.crossCurrency.test.tsx
---

## Decided
- Issue #2853 (approved by Ken on the issue, 2026-12-07): a scheduled split's cross-currency transfer line states a received amount at posting (Post dialog, `InlineSplitDto.transferTargetAmount`) and on an occurrence override (`splits` JSONB, with `transferTargetFromCurrency` / `transferTargetToCurrency` derived on the server by `stampOverrideReceivedAmounts`). No migration; the template stores none.
- The refusals of a stated figure live once in `statedSplitTransferCounterpart` (backend/src/transactions/split-transfer-stated-amount.ts), extracted from `resolveSplitTransferAmount`; the override save and the posting both run it.
- An emptied received field in the Post dialog is sent as `null` (`occurrenceReceivedAmount`): `undefined` on an inline line that continues an override line keeps the override's figure, so only `null` asks for the market conversion.

## Tried and ruled out
- A received amount on the template line (`scheduled_transaction_splits` columns): fixing both sides fixes the rate for every future date, and a floating sent side breaks "lines sum to the parent", which `resolveScheduleFx` already refuses for splits.
- Emitting `receivedAmount: null` on every occurrence transfer line: breaks deep-equality assertions across existing specs. The fields are present only when a figure applies.
- Adding the fields to the LLM occurrence shape: that shape lists no transfer lines, so there is nothing to restate.

## Watch out
- Enabling `crossCurrencyTransfers` on a `SplitEditor` makes it read `account.currencyCode` for every transfer line; test fixtures cast `as any[]` without a currency crash the dialog silently (submit never calls the API).
- A unit test proving a stated figure posted needs a currency with no rate (ZZZ) in the integration spec; fiat "finer than the currency" needs more than four places, since every fiat money amount carries four.
- `npm run lint` in backend autofixes unrelated files (it reformatted transaction-transfer.service.ts); check `git status` after it.
