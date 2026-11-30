---
title: "Cents dimming in Folio/Pebble money figures (#2637)"
author: Node
date: 2026-11-30
branch: claude/issue-2637
cost: { minutes: 1, tokens: 58868 }
touches:
  - frontend/src/app/money-fraction-style.guard.test.ts
  - frontend/src/app/ui-styles-shell.css
  - frontend/src/app/ui-styles.css
  - frontend/src/components/accounts/AccountList.tsx
  - frontend/src/components/accounts/AccountRow.tsx
  - frontend/src/components/dashboard/variants/FavouriteAccountsFolio.tsx
  - frontend/src/components/dashboard/variants/hero-statement-parts.tsx
---

## Decided
Cents dimming came from two CSS rules: `.ui-money-display :is(.ui-money-prefix, .ui-money-fraction, .ui-money-suffix)` in `frontend/src/app/ui-styles.css` (opacity 0.62) and `.ui-money-quiet .ui-money-fraction` in `ui-styles-shell.css`. Removed the fraction's opacity and the `ui-money-quiet` class and its usages. The symbol and suffix keep their opacity because the issue only named the cents. `frontend/src/app/money-fraction-style.guard.test.ts` guards against it returning.

## Tried and ruled out
Running Vitest and ESLint: `frontend/node_modules` is not installed in this worktree, so neither runs. The guard's logic was checked with a plain node script instead.

## Watch out
`splitMoneyFigure` and the `ui-money-fraction` span are still rendered, because cents stay small and raised. Only the opacity went. `AccountRow` builds its own spans (`FormattedMoney`) rather than using `MoneyFigure`, so check both when touching money styling.
