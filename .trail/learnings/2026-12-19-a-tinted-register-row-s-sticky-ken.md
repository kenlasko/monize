---
title: "A tinted register row's sticky Actions cell needs the tint pre-mixed into an opaque colour, not the row's translucent one"
author: Ken
date: 2026-12-19
branch: fix/scheduled-row-actions-tint
id: l-e0b59879
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/app/ui-styles-register.css
---

## Decided
The Actions column on the Transactions register is sticky, so its cell must paint an opaque background or the cells scrolling under it show through. A row whose own background is translucent (scheduled Bills & Deposits rows: purple-50/60, dark purple-900/10) therefore cannot simply pass its class to the cell. The cell takes the same tint composited over the tbody's base colour with color-mix in srgb, which is exactly what alpha compositing gives, so it reads identically and stays opaque.

## Tried and ruled out
Layering a translucent gradient as background-image over the opaque background-color: in the Folio UI style the row's tint is overridden by unlayered CSS (the row becomes paper), but a background-image would survive on the sticky cell alone and re-create the mismatch there. The color-mix background-color is overridden by Folio's `background-color: inherit` like every other row colour.

## Watch out
Any new row tint (highlight, selected, warning) has to be mirrored in the sticky cell's background in the same way; the row class and the cell class are separate strings.

In the code: frontend/src/components/transactions/TransactionRow.tsx `stickyCellBg` (beside `scheduledRowClass`); Folio override in frontend/src/app/ui-styles-register.css (`.ui-register-row > td.sticky`). PR #3149.
