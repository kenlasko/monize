---
title: "Net worth backdrop on the Accounts page, and legible words over a backdrop in Pebble (issue 2629)"
author: Node
date: 2026-11-30
branch: claude/issue-2629
cost: { minutes: 27, tokens: 175619 }
touches:
  - docs/frontend/ui-conventions.md
  - website/docs/accounts.html
  - website/docs/accounts.md
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
  - frontend/src/app/accounts/page.tsx
  - frontend/src/app/ui-styles-kit.css
  - frontend/src/components/accounts/NetWorthBackdrop.test.tsx
  - frontend/src/components/accounts/NetWorthBackdrop.tsx
---

## Decided
- One drawing for every value backdrop: `ValueBackdrop` (components/ui) over `lib/value-backdrop-path.ts` (moved from components/investments). `PortfolioValueBackdrop` and `NetWorthBackdrop` only load a series and pass `values`.
- Net worth series: `netWorthApi.getMonthly` with no startDate (the 'all' preset), `fxComplete === false` drawn as a gap, as the dashboard hero does. Reloaded through a `backdropRefreshKey` the Accounts page bumps in `loadAccounts` (writes, undo, AI actions), not on the quiet visibility re-read.
- Pebble legibility: the block carries `ui-backdrop-host` (sets `--ui-backdrop-surface` to the block's own background: white, inverted to ink by day; gray-800 by night; gray-900 inside a `.ui-card` by night) and the words' wrapper `ui-backdrop-legible` (text-shadow halo of that surface). A translucent pill sits on a `bg-(--ui-backdrop-surface)` wrapper so the line never shows through it.
- The Pebble "Gain/Loss" caption is `sr-only` inside the pill, not deleted: the words are gone visually, a screen reader still hears what the pill is.

## Watch out
- To see whether the halo works, the demo data's line rarely crosses the words: rewrite the backdrop's path `d` in `page.evaluate` before the screenshot.
- Folio's Accounts statement grid centres its items; the net worth cell needs `self-stretch` plus `flex flex-col justify-center` so the backdrop fills the row while the figure stays centred.
