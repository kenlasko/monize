---
title: "UI style switch always opens on its companion palette (#2928)"
author: Node
date: 2026-12-08
branch: claude/issue-2928
cost: { minutes: 6, tokens: 37905 }
touches:
  - docs/frontend/theming.md
  - frontend/src/components/settings/UiStyleSelector.test.tsx
  - frontend/src/lib/ui-styles.test.ts
  - frontend/src/lib/ui-styles.ts
---

## Decided
`paletteAfterStyleChange` (frontend/src/lib/ui-styles.ts) returns the style's companion (standard→default, folio→ledger, pebble→studio) on every switch; only highcontrast/colorblind are kept.
## Tried and ruled out
Keeping the current palette when the style offers it: that was the bug (Default is in Pebble's list; Standard had no companion).
## Watch out
UiStyleSelector.test.tsx encoded the old behaviour in two cases. Frontend needs `npm ci` before vitest in a fresh worktree; tsc needs --max-old-space-size=4096.
