---
title: "Rule split parts: precision refusal and locked currency places (issue 2961 review)"
author: Node
date: 2026-12-10
branch: claude/issue-2961
cost: { minutes: 17, tokens: 104401 }
touches:
  - backend/src/ai/query/rule-language.ts
  - frontend/src/lib/rule-errors.test.ts
  - frontend/src/lib/rule-split-amount.test.ts
  - frontend/src/lib/rule-split-amount.ts
  - website/docs/rules.html
  - website/docs/rules.md
  - website/docs/search-index.json
  - backend/src/transaction-rules/rule-effects.split-amounts.spec.ts
  - backend/src/transaction-rules/rule-effects.ts
  - backend/src/transaction-rules/rule-split-places.spec.ts
---

## Decided
- Supersedes part of the earlier 2961 learning: `loadRuleSplitPlaces` now loads places for EVERY rule with a `split` (not only percentage ones) and returns undefined when no rule splits.
- The planner refuses any named split part (fixed or captured) with more decimals than `moneyDecimalsFor(row currency places)` as `split_amount_precision`, because `writeSplit` -> `validateSplits` -> `assertAmountPrecision` throws past it and a throw escapes `applyToNew`'s row loop, failing the whole create/import. Preview and Test panel never reach the write, so they looked fine.
- Write paths (applyToNew, run commit) call it with `{ lock: true }` (`loadCurrencyPlaces`, FOR KEY SHARE, safe anywhere in a writer per docs/concurrency-and-idempotency.md INV-MONEY-001 row) and `seedPlacesCache` files the map under every code the plan asked for, so writeSplit does not re-read. Previews use `{ lock: false }`.
## Tried and ruled out
- Seeding the cache only under codes found in the map: a fixture (or a code with no currency row) left the code unseeded and the write read again; seed by requested codes.
- Seeding when nothing was read: a loan settlement's write would then see an empty map and lose a coin's places.
## Watch out
- Run specs build the manager with `createScopedDbMocks`; any split rule now needs a `Currency` repo with `find` (preview) and `query` (commit) registered.
