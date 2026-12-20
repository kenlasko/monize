# UI styles: Standard, Folio, Pebble and Money as selectable looks over every colour theme

> Companion task list: [`ui-styles-tasks.md`](./ui-styles-tasks.md).

Status: **built; one ongoing task.** Phases 1 and 2 merged in PR #2303 (a55bf8505, 2026-11-21). Phase 3, the Money style (section 4.4), was added on `feat/ui-style-money`. What remains is UIS-10, moving the hand-rolled tables onto `TABLE_CLASS` (section 4.3), and open question 1. The source designs are the "Monize UI directions" canvas: its *Ledger* page became **Folio**, its *Contemporary* page became **Pebble**. The two styles were first built as `classic` and `modern` and renamed to `folio` and `pebble` on 2026-11-21 (the mockup file names keep the old word).

## 1. Goal

A reader picks a UI style (Standard, Folio, Pebble) in Settings > Preferences, independently of the colour theme and the light/dark mode. Any style can be paired with any palette: Folio on Nord, Pebble on Latte, and so on.

## 2. The rule that keeps this repeatable

**A palette decides colour, a style decides shape, and neither names the other's values.** `themes.css` redefines the gray/blue ramps; `ui-styles.css` redefines typefaces, radii, card treatment, table chrome and navigation, and every colour it uses is a ramp token. So a new palette works with every style on the day it lands, and a new style works with every palette.

A style reaches components in this order of preference (the header of `frontend/src/app/ui-styles.css` is the authority):

1. **Tailwind tokens**: `--radius-*`, `--font-sans`, `--font-mono`, `--shadow-card(-dark)`. One redefinition reaches every call site.
2. **`--ui-*` tokens** read by the shared primitives (`rounded-(--ui-radius-card)` on `CARD_CLASS`, `--ui-radius-control` on `Button`, `--ui-radius-field` on `inputBaseClasses`, `--ui-radius-dialog` on `Modal`, `--ui-radius-pill` on `Badge`, `--ui-card-border`). Standard values live in `globals.css` and equal what the primitives carried before, so Standard renders unchanged. These are ordinary utilities, so a call site's own `rounded-none` still wins through `cn()`.
3. **Marker classes** on primitives (`ui-card`, `ui-btn`, `ui-field`, `ui-table`, `ui-th`, `ui-dialog`, `ui-page-title`, `ui-nav`, `ui-nav-link`), styled in `@layer components` so page utilities keep winning.
4. **Unlayered rules**, only where a style must beat a primitive's own utility (body font set by next/font's class, the active nav link, header-cell case), always scoped to a marker class.

## 3. What phase 1 delivered

| Layer | Change |
|---|---|
| Database | `user_preferences.ui_style VARCHAR(20) NOT NULL DEFAULT 'standard'` |
| Backend | entity, DTO validation against the list, service patch, support-backup rule |
| Frontend plumbing | `lib/ui-styles.ts` (the list), `ThemeContext` `uiStyle` / `setUiStyle`, `data-ui-style` on `<html>`, the `monize-ui-style` cookie, the server-stamped attribute in `layout.tsx`, `PreferencesLoader` sync, `UiStyleSelector` in Preferences |
| Styling | `app/ui-styles.css`, `app/ui-style-fonts.ts` (Bodoni Moda, IBM Plex Sans/Mono, Bricolage Grotesque, Instrument Sans; self-hosted by next/font, `preload: false` so Standard downloads none of them), tokens and markers on the primitives above |

Folio: serif display headings, Plex body with tabular figures, 2-4px corners, flat hairline cards, registers ruled top and bottom in ink with an accent-tinted band on every other row, the active section underlined in the menu.

Pebble: grotesque display headings with tight tracking, 24px cards with no visible edge and a soft drop, pill buttons and badges, sentence-case table headers, the main menu as one segmented pill.

## 4. Phase 2: the mockup layouts

Decided with Ken on 2026-11-20: the styles must look like the mockups, not only re-type and re-round the Standard layout. Each style gets a **companion palette** (`ledger` for Folio, `studio` for Pebble) that the style picker offers to switch to; every other palette still works with either style. All four areas are in scope: app shell and dashboard, the transactions register, the entry forms, and phone layouts. Each screen is checked against its mockup with screenshots in every style before it is called done.

### 4.1 The variant pattern

A screen whose structure differs by style keeps ONE owner component that computes its data, and renders through `renderForStyle(useUiStyle(), VARIANTS, props)` (`frontend/src/hooks/useUiStyle.ts`):

- The data (fetches, store reads, derived figures, handlers) stays where it is today: in the owner, or in a `use<Thing>Model()` hook extracted from it when a variant needs the same values. **A variant renders; it never fetches or derives a figure.** A fix to the data then reaches every style at once, and a fourth style is markup only.
- The Standard markup moves, unchanged, into `<Thing>Standard`; `Folio<Thing>` and `Pebble<Thing>` sit beside it (`components/<feature>/variants/`). `VARIANTS` is a module constant; a style without its own variant falls back to Standard.
- Shared money typesetting is `MoneyFigure` (`components/ui/MoneyFigure.tsx`, `display` for a headline figure), styled per style in `ui-styles.css`. Colours in a variant are ramp utilities only (`bg-gray-900`, `text-blue-600`), so a variant still follows the palette.
- Prefer CSS (section 2) when the difference is a skin; a variant is for a different arrangement. Each variant gets a render test per style.

### 4.2 Areas and the mockups they follow

| Area | Folio mockup | Pebble mockup | Main components |
|---|---|---|---|
| Shell | header and nav of `Main.dc.html` / `Register.dc.html` | header of `ModernDashboard.dc.html` | `AppHeader`, `PageHeader`, `WidgetCard` |
| Dashboard | `Main.dc.html`: statement net worth, stepped history line, ruled sections for favourites and the next fourteen days | `ModernDashboard.dc.html`: inverted hero block, next-up accent card, white blocks | `DashboardHero`, `NetWorthHero`, `FavouriteAccounts`, `UpcomingBills`, `WidgetCard` |
| Register | `Register.dc.html`: Payment / Deposit columns, date group rows, green-bar bands, balance rule; `Mobile.dc.html` | `ModernTransactions.dc.html`: list with a selected-row inspector; `ModernMobile.dc.html` | `TransactionList`, `TransactionRow`, the account page |
| Entry | `EntrySlip.dc.html`: the transaction form as a ruled slip | `ModernQuickAdd.dc.html`: the existing quick add, restyled | `TransactionForm` dialog, `quick-add/*` |
| Vocabulary | `Vocabulary.dc.html`: figures, marks and meters | (the same pieces in Pebble dress) | `Badge`, status marks, progress meters |

The mockups live in the "Monize UI directions" canvas (`project/*.dc.html`).

### 4.3 Coverage still to widen

About 140 `<table>` elements do not use `TABLE_CLASS` / `TH_CLASS` and miss the Folio ruling; `SortableHeader` deliberately does not take `TH_CLASS`. Move them as their screens are touched.

## 4.4 Phase 3: the Money style

Discussion #2946 asked for a Microsoft Money look as an optional fourth style; the source design is the "Monize MS Money style" canvas. What it adds, and where:

- **Palette.** `moneyblue`, labelled **MS Money**, is Money's companion (`UI_STYLE_COMPANION_PALETTE`); the older parchment-and-green palette keeps its stored id `msmoney` but is labelled **Greenback**, since the stored id is in users' preferences and a rename would need a data migration.
- **Shell.** `HEADER_HISTORY_VARIANTS` (Back and Forward) and `HEADER_HOME_TAB_VARIANTS` (a Home tab) in `components/layout/variants/header-controls.tsx`; `SHELL_RAIL_VARIANTS` (Common tasks: the page's own new actions from `useMobileAddActionStore`, the command palette, Reconcile, Import; then Related reports, the built-in reports `lib/money-related-reports.ts` maps the page to, where Reports is one of the reader's pages; then Related settings, the Tools pages and Settings sections `lib/money-related-settings.ts` maps the page to, each where the reader can reach it; then the page's help) in `components/layout/variants/money-shell.tsx`, rendered by `SwipeShell` inside the page wrapper so a style switch never remounts the page. The Money register has Microsoft Money's fixed columns: `TransactionList` draws no Columns menu and no header "Hide column" in the Money register and applies no hidden set there (a phone and the FX columns draw the standard table, and keep both) (the menu being the only way back), leaving the reader's set for the other styles. The rail appears from `xl`; below it Money keeps every style's menus. `SHELL_STRIP_VARIANTS` draws a strip under the tabs on a Tools page only, listing the Tools menu as the reader can reach it. A strip of every section's pages was built first and narrowed to Tools at the maintainer's request (2026-12-20): the other sections' pages are reached by the rail's tasks and related settings.
- **Look.** `app/ui-styles-money.css` (Tahoma, header gradient, tabs, rail, panel title bars, bevelled buttons, settings section title bars) `app/ui-styles-money-reports.css` (the Reports home and a report's statement) and `app/ui-styles-money-tables.css` (gridded tables and register, sunken fields), ramp tokens only.
- **Register.** Money draws Microsoft Money's own register on desktop: `variants/MoneyRegisterHead.tsx` and `variants/MoneyRegisterRow.tsx`, columns Num, Date, Payee, C, Payment, Deposit, Balance, Actions. The density preference is its view (`variants/money-register.ts`: Normal is "All Details", Compact and Dense are "Top Line Only"), switched by `MoneyRegisterViewToggle` in the density button's place. All Details stacks the category and then the memo, tags and attachments under the payee inside the payee cell, so the columns never move. A register of more than one account leads with an Account column, structural like the standard register's (never hidden, absent on one account's page). The row's actions, category, tags, attachments and Payment/Deposit cells are the components the standard row uses (`RegisterRowActions`, `RegisterCategoryContent`, `RegisterTagChips`, `RegisterAttachmentBadges`, `RegisterSplitAmountCells`). On a phone Money keeps the standard register and its Normal / Compact / Dense button (the card at Normal, the tier table at Compact and Dense), because its seven columns cannot fit a phone; Money does not group by day (`registerGroupsByDate` is Folio's alone).
- **Reports.** `ReportsCatalogueMoney` lays the Reports home out as a panel per section, each report a link over its description, and `ReportStatementMoney` prints a report's statement as the design's Income and Spending sheet (indented lines, the total under a navy rule). Both switches are `EveryStyleVariants` (`hooks/useUiStyle.ts`): their `standard` entry draws nothing because the caller skips its own standard markup in every other style, so a style missing from them would draw a blank page, as Money's Reports page first did. On Reports the Common Tasks pane names the choices "New Standard Report" and "New Investment Report" (a `MobileAddChoice`'s `taskLabel`).
- **Not built:** the design's entry form docked under the register (Money keeps the transaction dialog), and account balances in the task pane (they would be a second derivation of `FavouriteAccounts`' figures).

## 5. Open questions

1. Should the boot splash and the PWA manifest follow the style? Today they follow only the palette, which is correct because they are colour.
