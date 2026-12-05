---
title: "Issue #2800: MSN minor-unit quotes with no currency"
author: Node
date: 2026-12-05
branch: claude/issue-2800
cost: { minutes: 1, tokens: 50198 }
touches:
  - backend/src/common/quote-minor-unit.util.ts
  - backend/src/securities/msn-finance.service.spec.ts
  - backend/src/securities/msn-finance.service.ts
---

## Decided
Refuse an MSN quote or history answer that names no currency when the listing's exchange (via EXCHANGE_TABLE) prices in GBP, ZAR or ILS. Helper hasMinorUnitQuote in quote-minor-unit.util.ts.

## Tried and ruled out
The old fallback on opts.currencyCode (security currency) can never fire: it is the major currency. Dividing for TASE was ruled out because the real MSN answer for XTAE was never checked.

## Watch out
The worktree has no node_modules, so jest and tsc could not run; the new specs are unrun. LSE answers with no currency are now refused too, a behaviour change.
