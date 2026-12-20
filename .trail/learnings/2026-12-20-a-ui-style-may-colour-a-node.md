---
title: A UI style may colour a row but not its cells where the row can flash for a deep link
author: Node
date: 2026-12-20
branch: claude/issue-3169
cost: { minutes: 3, tokens: 99800 }
id: l-6d738400
scope: repo
status: active
src: agent
touches:
  - docs/frontend/theming.md
  - frontend/src/app/highlight-flash-cells.guard.test.ts
  - frontend/src/app/ui-styles-register.css
  - frontend/src/hooks/useHighlightTarget.ts
---

## Decided
The deep-link flash animates the row's own background. An animation beats a normal unlayered style rule on the row itself, so a row colour is harmless, but an opaque background on the row's cells paints over the flash. Folio's alternate register bands set the band on every `> td` and hid the flash on every other row (#3169). The band's cell rule now leaves out a flashing row with `:not(.animate-highlight-flash)`.

## Tried and ruled out
Making the cells `background-color: inherit`: in dark mode the flash colour is translucent (amber at 30%), so the row and every cell would each paint it and the flash would come out twice as dark.

## Watch out
The issue talked about a "new check" with Folio as its one known exception, but no such check was on main when this was fixed. The guard added here is `frontend/src/app/highlight-flash-cells.guard.test.ts`.

In the code: frontend/src/app/ui-styles-register.css (band rule), frontend/src/hooks/useHighlightTarget.ts (HIGHLIGHT_FLASH, HIGHLIGHT_FLASH_CELL).
