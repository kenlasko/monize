---
title: "Income, warning and error text is darkened once for light mode, not class by class"
author: Ken
date: 2026-12-26
branch: fix/status-text-contrast
cost: { minutes: 8, tokens: 221089 }
id: l-ffb1d1ce
scope: repo
status: active
src: agent
touches:
  - ".impeccable/design.json"
  - DESIGN.md
  - frontend/src/app/globals.css
  - frontend/src/test/theme-contrast.test.ts
  - frontend/CLAUDE.md
  - docs/frontend/theming.md
---

## Decided
Status text (green, amber, yellow, orange, emerald, red) is darkened in light mode by one set of theme values that only text reads. White paper takes one step down the stock ramp, every tinted palette takes two; red already passes on white, so it moves only on the tinted palettes. No component changed and no new colour was added.
In the code: `--text-color-<hue>-600/700` in `frontend/src/app/globals.css`, set under `html:not(.dark)` and `html[data-theme]:not(.dark)`. Tailwind v4 reads `--text-color-*` before `--color-*` for text utilities only. `frontend/src/test/theme-contrast.test.ts` holds 4.5:1 on every palette's card and page.

## Tried and ruled out
- Replacing the 600 classes with 700 across the components: 700 still fails on most tinted palettes (3.74:1 for green on Burgundy's page), and hundreds of class strings, some asserted by tests, would change for nothing.
- Redefining the 600 colour itself: it would also darken solid buttons, bars, borders and icon tiles.
- Custom colours tuned to land just above 4.5:1: the stock steps already pass, and a tuned pair would need redoing at every Tailwind upgrade.

## Watch out
- Text on a surface that is dark in light mode gets worse from this. Pebble's ink block puts the stock steps back; a new dark block has to do the same.
- The rule must stay off dark mode, because some status text has no dark class of its own.
- Text at the 500 steps, white labels on solid green and amber buttons, and the chart income and warning colours still miss their targets.
