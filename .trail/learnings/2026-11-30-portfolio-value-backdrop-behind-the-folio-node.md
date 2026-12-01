---
title: Portfolio value backdrop behind the Folio/Pebble Total Portfolio Value (issue 2626)
author: Node
date: 2026-11-30
branch: claude/issue-2626
cost: { minutes: 26, tokens: 204421 }
touches:
  - docs/frontend/ui-conventions.md
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
  - frontend/src/app/investments/page.tsx
  - frontend/src/components/investments/PortfolioSummaryCard.test.tsx
  - frontend/src/components/investments/PortfolioSummaryCard.tsx
  - frontend/src/components/investments/PortfolioValueBackdrop.test.tsx
  - frontend/src/components/investments/PortfolioValueBackdrop.tsx
  - frontend/src/components/investments/portfolio-backdrop-path.test.ts
---

## Decided
- The backdrop is `PortfolioValueBackdrop` (components/investments), passed by the Investments page into `PortfolioSummaryCard` as the `valueBackdrop` slot and mounted only by the Folio and Pebble `PortfolioHeadline` variants, so Standard never sends the request. The account detail view gets none (issue scoped it to the Investments page).
- Data: the 'all' range through `loadPortfolioValueSeries` (securities alone, month-end samples, closing today), the same series the value chart draws for All, so it follows INV-PORTRESULT-002 even though the figure over it includes cash. `loadPortfolioValueSeries` gained an optional `displayCurrency` for a single foreign account.
- Drawn as a plain SVG (viewBox 100x100, preserveAspectRatio="none", vector-effect non-scaling-stroke) from the pure `backdropSegments`, not recharts: no ResizeObserver, null points split the path into runs, and it is testable without mocking recharts. Colour is `chartColors.primary` via `ChartAreaGradient`.
- Keyed with useReportData `requestKey` (selection, no refresh key): a new selection draws nothing until its own series lands; a `writeRefreshKey` bump keeps the old shape until the new one arrives.

## Tried and ruled out
- `npx prettier --write` on frontend files: the frontend has no prettier config and lint-staged runs only eslint there, so prettier rewrote quotes across the file.

## Watch out
- Screenshots on the worker in a non-standard style: set `uiStyle` (and `colorTheme` studio/ledger, `showWhatsNew: false`) through PATCH /users/preferences after login; localStorage `monize-ui-style` alone is overwritten by the account preference, and the What's New dialog covers the page. The e2e Playwright image is now v1.65.1 (scripts/e2e-playwright.sh pins it).
- The headline content sits in a `relative` wrapper over an `absolute inset-0` backdrop; without it the absolutely positioned SVG paints over the static text.
