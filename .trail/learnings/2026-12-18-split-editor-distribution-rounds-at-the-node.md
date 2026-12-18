---
title: "Split editor distribution rounds at the line's displayed places, and its rounding tests need the real format helpers"
author: Node
date: 2026-12-18
branch: claude/issue-3118
cost: { minutes: 7, tokens: 102096 }
id: l-9cea0835
scope: repo
status: active
src: agent
touches:
  - docs/frontend/forms-and-formatting.md
  - frontend/src/components/transactions/SplitEditor.distribute.test.tsx
  - frontend/src/components/transactions/SplitEditor.test.tsx
  - frontend/src/components/transactions/SplitEditor.tsx
---

## Decided
Distribute Evenly / Proportionally allocate each share at the places the line is shown and entered in (`decimals` in SplitEditor: cents for fiat, Intl's 0 for JPY, a coin's registered places), with the last line taking the remainder. Balance is still judged at the money precision (four for fiat). Rounding shares at the money precision produced -49.995 twice for -99.99 EUR (issue #3118): balanced exactly, shown as -50.00 + -50.00.

## Watch out
SplitEditor.test.tsx mocks `@/lib/format` (getDecimalPlacesForCurrency always 2, roundMoney/roundToDecimals as Math.round), so it cannot see which places a share is rounded at and rounds half differently from the real helper (-49.995 gave -49.99 there, -50 for real). Rounding regressions go in a suite that uses the real helpers, like SplitEditor.distribute.test.tsx or SplitEditor.coin.test.tsx.

In the code: frontend/src/components/transactions/SplitEditor.tsx `allocate`; regression introduced by ef458fe41 (cent rounding replaced by four-place roundMoney).
