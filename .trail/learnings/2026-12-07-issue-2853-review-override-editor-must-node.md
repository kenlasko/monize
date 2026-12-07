---
title: "Issue #2853 review: override editor must not save a prefilled received amount; the client forecast is a second consumer"
author: Node
date: 2026-12-07
branch: claude/issue-2853
cost: { minutes: 7, tokens: 60150 }
touches:
  - docs/specs/scheduled-split-received-amount.md
  - docs/system-invariants.md
  - website/docs/bills-and-deposits.html
  - website/docs/bills-and-deposits.md
  - website/docs/search-index.json
  - backend/src/scheduled-transactions/dto/post-scheduled-transaction.dto.spec.ts
  - backend/src/scheduled-transactions/dto/post-scheduled-transaction.dto.ts
  - backend/src/scheduled-transactions/dto/scheduled-transaction-override.dto.spec.ts
  - backend/src/scheduled-transactions/dto/scheduled-transaction-override.dto.ts
  - backend/src/scheduled-transactions/scheduled-occurrence.service.spec.ts
---

## Decided
- Review of issue #2853 (2026-12-07): the override editor must not save a rate-prefilled received amount. `useSplitTransferFxAutofill` now marks a derived figure on the row (`transferTargetDerived`) and `occurrenceReceivedAmount(..., { statedOnly: true })` sends `null` for it. The Post dialog keeps sending the prefill, since its date is the posting date.
- There are two balance forecasts. The client's (`frontend/src/lib/forecast.ts`, three sites: `buildForecast`, `buildMultiAccountForecast`, `getProjectedBalanceAtDate`) builds transfer lines from the override's `splits` itself; `statedLineCredit` applies the server's pair rule there.
- A figure loaded from an override is "stated": changing the line amount in a dialog does not re-price it, as with a typed figure on the transaction form.

## Tried and ruled out
- Exempting only `null` in `@ValidateIf`: the backend rule is `v !== null && v !== ""`; an empty string is turned into `null` with `@Transform` instead.

## Watch out
- `ResolvedScheduledOccurrence.transferLines` is server-side only; a change to what a transfer line credits needs the client forecast changed in the same commit.
- Dialog tests that mock `getRateForDate` to `null` never exercise the prefill; the prefill-then-save path needs a non-null rate and a `waitFor` on the field (the hook waits 300 ms).
- Account ids inside an override's JSON keep the request's case; lowercase both sides of any map lookup.
