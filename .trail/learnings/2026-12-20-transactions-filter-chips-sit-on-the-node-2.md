---
title: "Transactions filter chips sit on the header row on desktop, with Show/Hide kept at the far right"
author: Node
date: 2026-12-20
branch: claude/issue-3170
cost: { minutes: 15, tokens: 45334 }
id: l-936b729f
scope: repo
status: active
replaces: l-ac79ddd4
src: agent
touches:
  - frontend/src/app/register-highlight-flash.guard.test.ts
---

## Decided
Issue #3170: from lg up the active-filter chips sit on the Filters header row beside the title and stay visible when the panel is expanded; below lg they keep their old place (own line under the header, collapsed only). Ken asked on the PR to keep Show/Hide on the right. The title and Show/Hide were one button, and chips (which hold remove buttons) cannot go inside a button, so with chips the title button's own Show/Hide label is lg:hidden and a second, mouse-only Show/Hide button (aria-hidden, tabIndex -1) sits after the chips. The title button keeps aria-expanded and stays the one toggle for keyboard and screen readers.

## Tried and ruled out
Moving Show/Hide next to the title (first version): the maintainer rejected it. Rendering the chips twice (a desktop copy and a mobile copy): jsdom ignores CSS, so every remove button would exist twice and the chip tests would break; it also doubles the accessibility tree.

## Watch out
On mobile the chips wrapper keeps -mx-4 for edge-to-edge scrolling; inside the flex-wrap header it only fills the width because it is basis-full plus grow. Other dropdowns in the panel also carry aria-expanded, so scope any "one toggle" assertion to the header row.

In the code: FilterPanelHeader `chips` slot (data-testid filter-panel-chips, order-last basis-full grow, lg:order-none lg:basis-0; `hidden lg:flex` when expanded) and the desktop copy (data-testid filter-panel-toggle-desktop). Only TransactionFilterPanel passes chips.
