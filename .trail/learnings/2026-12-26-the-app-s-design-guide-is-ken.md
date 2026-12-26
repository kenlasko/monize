---
title: "The app's design guide is built on the idea of a working ledger, and rules out fintech gloss, stat-card dashboards and marketing-site effects"
author: Ken
date: 2026-12-26
branch: docs/product-context
cost: { minutes: 11, tokens: 214079 }
id: l-dbf9cd6b
scope: repo
status: active
src: agent
touches:
  - PRODUCT.md
  - DESIGN.md
  - frontend/src/test/theme-contrast.test.ts
  - website/docs/images/transactions-page.light.png
  - docs/images/readme/dashboard.png
  - website/docs/images/ui-style-folio-register.png
  - website/docs/images/ui-style-pebble.png
  - website/docs/images/ui-style-money-register.png
  - docs/images/readme/mobile-transactions.png
---

## Decided
Ken (2026-12-26) chose "The Working Ledger" as the metaphor that guides design of the app: a tool kept open and written in every day, with rows, columns and aligned figures first.
Ken ruled out three looks for the app: consumer fintech gloss (few rows, oversized numbers, celebrations, mascots), a stat-card template where identical cards push the table aside, and marketing-site effects (gradient text, blurred orbs, hover-lift buttons, glow shadows).
The main colours have plain names: Accent Blue, Income Green, Expense Red, Caution Amber.

## Tried and ruled out
Ken picked from options and gave no reasons, so these notes describe the options, not Ken's reasoning.
"The Statement Desk" (calm, printed, for reading and reconciling; closest to Folio): offered, not chosen.
"The Instrument Panel" (many live readings at a glance; favours dashboard and reports over the register): offered, not chosen.
Colour names from the register (Ink Blue, Deposit Green) or evocative ones (Fountain Pen Blue): offered, not chosen. The plain names match the income and expense tokens and still make sense when a palette changes the hue.

## Watch out
"Windows nostalgia outside the MS Money style" was offered as a fourth look to rule out and Ken did not pick it. Do not write it up as a rejection.
The limit of one display-size figure per screen comes from the wording of the fintech-gloss option, not from existing code. Pebble's dashboard already shows a second one, the next bill due.
The guide lists colour pairs that miss WCAG 2.2 AA on the default palette, such as green and amber text on a light card. They are known gaps, not a pattern to copy. The contrast test covers only the chart colours and the primary button.
The guide covers the app, not the marketing site.

In the code: DESIGN.md, .impeccable/design.json (generated from it; restamp with `impeccable design-sidecar stamp` after reviewing it against an edited DESIGN.md), frontend/src/test/theme-contrast.test.ts.
