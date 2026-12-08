---
title: "Issue 2925: FX computed-double nudge and the WIP portfolio fixes"
author: Node
date: 2026-12-08
branch: claude/issue-2925
cost: { minutes: 23, tokens: 107465 }
touches:
  - frontend/src/lib/currency-total.ts
  - frontend/src/lib/fx-conversion.test.ts
  - frontend/src/lib/fx-conversion.ts
  - backend/src/securities/portfolio-calculation.service.spec.ts
  - backend/src/common/fx-conversion.ts
---

## Decided
- FxConversion.hasComputedParts (server backend/src/common/fx-conversion.ts and client frontend/src/lib/fx-conversion.ts): an amount with more than 8 places or a rate with more than 10 marks the aggregate as holding float components, so FxAggregate / sumConverted read it with roundMoney's nudge (41919.852249999996 reads .8523) instead of integer rounding.
- primeLiveRates deletes the pair's inverse:<pair> cache entry when it seeds a live rate; otherwise conversionToDefault keeps dividing by the old inverse observation.
- A holding's marketValueDefaultCurrency is FxAggregate.of(conversion).unroundedSubtotal, the same exact product the total folds (100 PLN at 0.07 is 7, not 7.000000000000001).

## Tried and ruled out
- Rewording the worker's WIP commit: would rewrite history already on draft PR #2926; follow-up commits instead.

## Watch out
- test:changed against origin/main covers this whole 270-file branch; set TEST_CHANGED_BASE to the commit before the session's work to keep it scoped (backend 437 specs, frontend 282 files, about 10 min).
- `git checkout -- file` to undo a temporary revert also drops your own uncommitted edits to that file; copy to /tmp first.
