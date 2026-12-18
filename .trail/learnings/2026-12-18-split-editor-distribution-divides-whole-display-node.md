---
title: "Split editor distribution divides whole display units by largest remainder, and its rounding tests need the real format helpers"
author: Node
date: 2026-12-18
branch: claude/issue-3118
cost: { minutes: 4, tokens: 49796 }
id: l-d7d60808
scope: repo
status: active
replaces: l-9cea0835
src: agent
touches:
  - docs/frontend/forms-and-formatting.md
  - frontend/src/components/transactions/SplitEditor.coin.test.tsx
  - frontend/src/components/transactions/SplitEditor.distribute.test.tsx
  - frontend/src/components/transactions/SplitEditor.test.tsx
  - frontend/src/components/transactions/SplitEditor.tsx
  - frontend/src/lib/split-distribution.test.ts
  - frontend/src/lib/split-distribution.ts
---

## Decided
Distribute Evenly / Proportionally divide the total in whole units of the places the line is shown in (cents for fiat, Intl's 0 for JPY, a coin's registered places) by the largest-remainder method: floor of each exact share, leftover units one each to the largest fractional parts, ties to the earlier line. Balance is still judged at the money precision (four for fiat). Issue #3118.

## Tried and ruled out
Rounding each share at the money precision: -99.99 EUR became -49.995 twice, balanced exactly but shown as -50.00 + -50.00.
Rounding each share to the unit and putting the remainder on the last line: drifts with more lines; -0.02 over four lines gave -0.01, -0.01, -0.01, +0.01 (an income line in an expense), -1000 JPY over six gave a -165 line.

## Watch out
SplitEditor.test.tsx mocks `@/lib/format` (getDecimalPlacesForCurrency always 2, roundMoney/roundToDecimals as Math.round), so it cannot see which places a share is rounded at. Rounding regressions go in a suite that uses the real helpers (SplitEditor.distribute.test.tsx, SplitEditor.coin.test.tsx) or in the pure helper's tests.

In the code: frontend/src/lib/split-distribution.ts `allocateByWeight` / `allocateEvenly`, built on `toMoneyUnits` / `fromMoneyUnits`; the original regression came from ef458fe41.
