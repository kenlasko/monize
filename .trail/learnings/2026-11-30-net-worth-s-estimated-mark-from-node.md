---
title: "Net worth's Estimated mark from long-closed accounts is the provisional count, not an FX gap (#2624)"
author: Node
date: 2026-11-30
branch: claude/issue-2624
cost: { minutes: 22, tokens: 179269 }
touches:
  - backend/src/net-worth/net-worth-rows.ts
  - backend/src/net-worth/net-worth.service.spec.ts
  - backend/src/net-worth/net-worth.service.ts
  - backend/test/integration/provisional-count.integration.spec.ts
  - docs/specs/provisional-amounts.md
  - docs/system-invariants.md
  - website/docs/currency-management.html
  - website/docs/currency-management.md
  - website/docs/search-index.json
---

## Decided
- A report of current net worth showing "Estimated" because of missing FX rates means the `ProvisionalMark` (`≈`, "includes estimated amounts"), drawn from `provisionalCount`. Its tooltip mentions "the historical exchange rate", which reads to a person as a rate problem. A real FX gap is the amber `*` "Partial total" (`fxComplete`).
- In `foldMonthlyNetWorth`, a closed account (`a.is_closed`, now selected by both snapshot queries) counts no provisional legs in a month where its value is zero. Months where it still held money keep their count. Open accounts at zero still count, because their legs can still be confirmed and move the balance. This matches `accountCarriesBalance`, which the Accounts page totals and the daily totals already apply.

## Tried and ruled out
- Looking for an FX cause: `convertAtDate` and `getAccountMarketValues` already skip the rate lookup for a zero amount, so a zeroed account cannot make `fxComplete` false.
- Dropping closed-at-zero accounts from the series altogether with `accountCarriesBalance`: that would also unmark the past months when the account held money, which the issue wants kept.

## Watch out
- In the integration spec, an account's snapshots start at its first ledger row, so an earlier month contains only the accounts that existed then.
- The live pods' logs carry no rate-gap lines for this. The diagnosis came from the copy (`common.provisionalTotal` vs `common.partialTotal`).
