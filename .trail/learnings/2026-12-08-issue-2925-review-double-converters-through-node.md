---
title: "Issue 2925 review: double converters through variables, remainder semantics"
author: Node
date: 2026-12-08
branch: claude/issue-2925
cost: { minutes: 27, tokens: 199567 }
touches:
  - docs/future-plans/report-rounding-and-aggregation-tasks.md
  - docs/specs/report-rounding-and-aggregation.md
  - docs/system-invariants.md
  - frontend/src/hooks/useExchangeRates.ts
  - frontend/src/lib/currency-total.ts
  - frontend/src/lib/fx-conversion.test.ts
  - backend/src/ai/ai-usage.service.spec.ts
  - backend/src/securities/disposal-in-reporting.spec.ts
  - backend/src/securities/security-detail.service.spec.ts
  - backend/src/built-in-reports/monthly-comparison.service.spec.ts
---

## Decided
- fx-conversion.guard.spec.ts now flags any call of convertAtDate / convertRateBasis / convertToDefault unless its first argument is the literal 1 (a rate probe) or the file:converter is in SANCTIONED_DOUBLE_CONVERSIONS (monte-carlo and gem-price price points). Shrink-only; a stale entry fails.
- foldExternalFlow's rateFor may return a unit FxConversion (conversionAtDate(1, ...)); FxConversion.withAmount applies its multiplier/divisor to the subtotal, so an inverse observation divides.
- The daily movement remainder closes on the listed four-place row changes (popup promise), not on their exact sum.
- Monthly Comparison keeps reportFigureOrNull after getPeriodResult's reportPlaces as an idempotent final step.
- Client sumConverted accumulates at max(places + 16, 20), matching the server's 10^-20.

## Tried and ruled out
- Deriving the Monthly Comparison returnPercent from the exact aggregates: it is a time-weighted ratio of sub-period closes, not a sum; documented on investedFiguresAtPlaces instead.

## Watch out
- Midpoint fixtures that tell an exact divide from a reciprocal multiply at four places are rare; 1,245,797.6201 / 1.3579246801 (exact .6293, reciprocal .6294) works; 22,349,822.5976 / 2.9432616628 is the two-place one (.11 vs .12).
- A daily-movement test day needs a held security struck that day, or decideDailyMovement reports no trading day and the movement is null.
