---
title: "The Money UI style: its palette took the MS Money name, Windows buttons come from the palette's own greys, and the task pane costs the register width"
author: Ken
date: 2026-12-20
branch: feat/ui-style-money
cost: { minutes: 78, tokens: 827826 }
id: l-837de454
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/money-sections.ts
  - frontend/src/components/layout/variants/money-shell.tsx
  - frontend/src/app/ui-styles-money.css
  - frontend/src/app/ui-styles-money-tables.css
  - frontend/src/components/layout/variants/money-shell.test.tsx
  - frontend/src/lib/ui-styles.ts
  - docs/future-plans/ui-styles.md
  - e2e/readme/03-desktop-features.spec.ts
  - frontend/src/components/layout/AppHeader.tsx
  - frontend/src/components/layout/SwipeShell.tsx
---

## Decided
- Money is the optional fourth UI style asked for in discussion #2946 (Standard, Folio and Pebble unchanged). Its companion palette is `moneyblue`, labelled "MS Money". Ken asked for that label, so the older parchment-and-green palette was relabelled "Greenback". Its stored id stays `msmoney` because users' preferences hold it, and renaming the id would need a data migration.
- Buttons are classic Windows controls: square, a two-pixel bevel, sunk into a dark frame while pressed, a dark frame round the default (primary) button, a dotted focus box, embossed disabled text, no hover change. Ghost buttons act as toolbar buttons (flat, raised on hover). Toggle groups sink the pressed button and give it the dithered face. The grey face is the palette's own grey ramp with most of its chroma removed through relative oklch colour (inside an @supports block), so the bevel still follows High contrast's ramp, and the style sheet holds no hex.
- The register uses Folio's Payment and Deposit split (`registerSplitsAmount`) but keeps the Date column and never groups by day (`registerGroupsByDate` is Folio's alone).
- The section strip and the Common tasks pane render in SwipeShell, outside AppHeader, inside the page wrapper, from xl only. A style switch therefore never remounts the page.
Ken (2026-12-19), while looking at the register overflowing at 1600px: the transaction register's Actions column shows icons only at Normal, Compact and Dense. Edit is a pencil, View (investment-linked) an eye, Confirm amount a check-circle, Copy two pages (opens the Duplicate / Schedule / Split menu when more than one applies), Delete a bin. Each button carries its name as aria-label and a title tooltip, so screen readers, unit tests (getByRole name) and E2E specs find "Edit", "Copy", "Delete", "View" and "Confirm amount" as before.

Why: the sticky Actions column with words was 163-186px, the widest column on the row; when the register overflows, the sticky column covers the right-aligned digits of Amount/Deposit. Icons cut it to roughly 100px (estimated, not measured).

## Tried and ruled out
- Account balances in the task pane: they would derive FavouriteAccounts' figures a second time.
- The design's entry form docked under the register: not built. Money keeps the transaction dialog.
Moving the register onto the shared RowActions component: it shows text labels at Normal and has no slot for the Copy dropdown, so the register keeps its own buttons but reuses ActionIcon and TONE_TEXT_CLASS from components/ui/row-actions, so a verb has the same icon and colour as in every other list.

## Watch out
- At 1600px with the demo data's Account and Tags columns, the register overflows in every style (Standard by 55px, Folio by 19px), and the sticky Actions column covers Deposit. Money overflows by 132px because the pane takes about 180px. Hidden columns stay reachable by scrolling and through the Columns menu.
- WidgetSegmentedControl had no style marker. It now carries `ui-widget-seg` / `ui-widget-seg-btn`, and the on state is read from `aria-pressed`.

In the code: frontend/src/app/ui-styles-money.css (button and toggle sections, --ui-money-btn-* tokens), frontend/src/components/layout/variants/money-shell.tsx, frontend/src/lib/money-sections.ts, frontend/src/lib/ui-styles.ts (UI_STYLE_PALETTES.money), docs/future-plans/ui-styles.md section 4.4, e2e/readme/03-desktop-features.spec.ts (the money capture).
Other lists that use RowActions still show text at Normal density; only the transaction register changed. The dense row used to draw a pencil character, a chart emoji and a cross for Edit/View/Delete; those are gone.

In the code: frontend/src/components/transactions/TransactionRow.tsx (REGISTER_ACTION_BUTTON, registerActionIconClass, CopyDropdown); the test "draws every row action as a named icon, with no words" in TransactionRow.test.tsx; website/docs/transactions.md Actions row, Deleting and Copying Transactions.
