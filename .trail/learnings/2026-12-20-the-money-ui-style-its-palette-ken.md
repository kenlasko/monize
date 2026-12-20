---
title: "The Money UI style: its palette took the MS Money name, Windows buttons come from the palette's own greys, and the task pane costs the register width"
author: Ken
date: 2026-12-20
branch: feat/ui-style-money
cost: { minutes: 413, tokens: 3117858 }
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
- On a phone, the Money UI style draws the shared phone card at both of its views (Top Line Only and All Details), and hides its view toggle there. Microsoft Money's seven-column register cannot fit a phone.
- A UI style that paints register cells must leave a deep-linked row's flash visible. Folio's band predates that rule and still covers the flash; it is reported, not fixed.
- Ken (2026-12-20): on a phone the Money UI style shows the standard Normal / Compact / Dense options. The register there is the standard one: the card at Normal, the tier table at Compact and Dense. Microsoft Money's own register and its Top Line Only / All Details toggle are for wider screens only.
- This supersedes the earlier choice in this learning to draw the card at every density on a phone. That choice left a phone reader no density choice.
- The Money style's inline entry line (Transactions, Inline mode) is drawn as one full-width td whose child is a CSS grid of the register header cells' measured widths, not as table rows: the page loads TransactionForm with next/dynamic and its loading placeholder is a div, which cannot sit in a tbody.
- Each grid track is minmax(0, <width>px). A plain <width>px track let the fields' minimum sizes widen the table, which widened the header the widths are measured from, and the line chased it until Payment, Deposit and Balance scrolled out of the card.
- While a line is open the table gets ui-money-inline-open, and Num, Date and the amount columns take min-widths so a date and an amount show whole; the payee column gives up the room.
- Tours walk the standard form's anchors, and each anchor may be attached once (anchors.uniqueness.test.ts). So the Money docked form and inline line carry no data-tour-id anchors, and a running tour opens the standard form in the dialog in either Money mode.
The transaction form's "default account from the register filter" applies to a new entry only, never to a duplicate. A duplicate's row names its account, and for an incoming transfer that account is the OTHER side (the transfer's FROM account), so overwriting it with the filtered account made the duplicate a transfer from that account to itself, in every layout including the standard dialog. Found while fixing the Money inline line's duplicate direction (code review of the Money transaction entry, 2026-12-20).

## Tried and ruled out
- Account balances in the task pane: they would derive FavouriteAccounts' figures a second time.
- The design's entry form docked under the register: not built. Money keeps the transaction dialog.
Moving the register onto the shared RowActions component: it shows text labels at Normal and has no slot for the Copy dropdown, so the register keeps its own buttons but reuses ActionIcon and TONE_TEXT_CLASS from components/ui/row-actions, so a verb has the same icon and colour as in every other list.
- Giving Money's cells the standard register tiers. Num's tier is `low` (1536px of register), so Num would vanish on ordinary desktops with the Common Tasks pane open, not only on phones.
- The card at every density on a phone, with the Money toggle hidden: Ken wanted the standard choice back.

In the code:
- frontend/src/components/transactions/TransactionList.tsx: `moneyRegister = uiStyle === 'money' && !showFxColumns && !isMobile`.
- frontend/src/hooks/useRegisterPhoneCard.ts is back to the standard rule (`isMobile && density === 'normal' && !showFxColumns`).
- Copying the standard form's tour anchors onto the Money docked form: the uniqueness guard fails every duplicated anchor. Stage 2 shipped that way because only the focused guards were run, not test:changed.
Fixing only the Money inline line's idea of its home account (`transferHome` seeded from the duplicate): the line then read the direction right but the model had already replaced the FROM account with the filter's, so the saved transfer was still wrong.

## Watch out
- At 1600px with the demo data's Account and Tags columns, the register overflows in every style (Standard by 55px, Folio by 19px), and the sticky Actions column covers Deposit. Money overflows by 132px because the pane takes about 180px. Hidden columns stay reachable by scrolling and through the Columns menu.
- WidgetSegmentedControl had no style marker. It now carries `ui-widget-seg` / `ui-widget-seg-btn`, and the on state is read from `aria-pressed`.

In the code: frontend/src/app/ui-styles-money.css (button and toggle sections, --ui-money-btn-* tokens), frontend/src/components/layout/variants/money-shell.tsx, frontend/src/lib/money-sections.ts, frontend/src/lib/ui-styles.ts (UI_STYLE_PALETTES.money), docs/future-plans/ui-styles.md section 4.4, e2e/readme/03-desktop-features.spec.ts (the money capture).
Other lists that use RowActions still show text at Normal density; only the transaction register changed. The dense row used to draw a pencil character, a chart emoji and a cross for Edit/View/Delete; those are gone.

In the code: frontend/src/components/transactions/TransactionRow.tsx (REGISTER_ACTION_BUTTON, registerActionIconClass, CopyDropdown); the test "draws every row action as a named icon, with no words" in TransactionRow.test.tsx; website/docs/transactions.md Actions row, Deleting and Copying Transactions.
- `npm run test:changed` takes no arguments: passing `--fsModuleCachePath` makes it exit 1 without running anything. Run it bare, with `TZ=UTC`.
- The test:changed failures on this branch are not regressions:
  - `InvestmentTransactionForm.duplicate.test.tsx` ("lists the account's recent rows...") fails on a clean origin/main too: a mock is called 2 times where 1 is expected.
  - `TransactionForm.test.tsx` fails a different test on each full run, with ~1s timeouts under load; each passes alone.

In the code:
- frontend/src/hooks/useRegisterPhoneCard.ts: `isMobile && !showFxColumns && (density === 'normal' || uiStyle === 'money')`. The Transactions page resolves its sort through the same predicate.
- frontend/src/app/register-highlight-flash.guard.test.ts: BASELINE holds only ui-styles-register.css (Folio) and can only shrink.
- In transfer mode the model saves transferPayeeId/transferPayeeName, not the main payee: a layout that turns a line into a transfer must copy the payee across, or the saved legs read "Transfer to X".
- A layout that switches to a transfer from a picked category should clear that category, or the transfer keeps an optional category the line no longer shows.

In the code: frontend/src/components/transactions/variants/MoneyInlineEntryRow.tsx, variants/useHeadColumnWidths.ts, variants/inline-entry.ts (inlineEntryRefusal), app/ui-styles-money-entry.css, app/transactions/page.tsx (inlineMode, entryInDialog, whenEntryFormFree).
Tests that render the form with `defaultAccountId` and a `duplicateFrom` now keep the duplicate's account; a test expecting the filter to win on a duplicate is expecting the bug.

In the code: frontend/src/components/transactions/useTransactionFormModel.ts, the `defaultAccountId` effect now checks `!initSource` (was `!transaction`). Test: TransactionFormMoney.test.tsx "keeps a duplicated incoming transfer's direction".
