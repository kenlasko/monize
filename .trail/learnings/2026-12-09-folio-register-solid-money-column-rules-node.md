---
title: "Folio register: solid money-column rules, tinted date rows, no balance rule (#2948)"
author: Node
date: 2026-12-09
branch: claude/issue-2948
cost: { minutes: 8, tokens: 127282 }
touches:
  - frontend/src/app/ui-styles-register.css
  - frontend/src/components/transactions/TransactionList.tsx
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/components/transactions/register-style-data.test.ts
  - frontend/src/components/transactions/register-style-data.ts
  - frontend/src/components/transactions/variants/FolioDayRow.tsx
  - frontend/src/components/transactions/variants/FolioRegisterFoot.tsx
  - frontend/src/components/transactions/variants/folio-columns.ts
  - frontend/src/i18n/messages/de/transactions.json
---

## Decided
- Folio date rows in the tier table draw one cell per drawn column (`variants/FolioDayRow.tsx`), walked from `folioDrawnColumns` (`variants/folio-columns.ts`), the same walk the totals footer uses. The label is a `th scope="colgroup"` in the Payee cell (always visible), carrying `ui-register-payee` so its nowrap text cannot widen the column; it overflows into the empty cells after it.
- Payment, Deposit and Balance cells (th, td, foot, date row) all carry `ui-register-money`; CSS rules both sides via `--ui-register-column-rule`. Collapsed borders merge neighbours into one line.
- Date row tint `--ui-register-day` (blue 14% light / 16% dark); band lightened to 4% / 6%.
- Balance rule (balanceRulePercents, legendRule string) removed entirely.

## Tried and ruled out
- A label th with colSpan over the leading columns: tier classes hide columns with display:none, so any span sized from the DOM misaligns at mid widths (#2305).
- Label in the first cell: Account is tiered (hidden <900px), so the label would vanish.

## Watch out
- Phone card layout (`wrapped`) keeps the single colSpan=1 date cell with the day net/closing balance.
- Investments' Folio list shares `.ui-register-group` and `.ui-register-money` CSS but still uses full-width day rows, so its rules still break per day.
- Tests that pick `tbody td.ui-register-balance` now also hit empty date-row cells; scope to `tr.ui-register-row`.
