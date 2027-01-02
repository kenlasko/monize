# Frontend: UI conventions

The shared components and helpers that exist exactly once, and the rules for reusing them. Read this before writing a card, a dialog, a list, a picker, a switcher or any other control a user interacts with.

Paths beginning with `src/` or `scripts/`, and layer configuration filenames, are relative to `frontend/`; other source paths (including `test/...`) are relative to `frontend/src/`. Explicit repository prefixes are preserved. `frontend/CLAUDE.md` is the short index; this document is where the reasoning lives.

## Component Patterns

- All interactive components use `'use client'`. Server components are the default for pages/layouts.
- Use dynamic imports for heavy components: `dynamic(() => import('./Chart'), { ssr: false })`.
- `ProtectedRoute` (`components/auth/ProtectedRoute.tsx`) wraps authenticated pages.
- `PageLayout` (`components/layout/PageLayout.tsx`) supplies the background; each page supplies its `main` landmark and responsive content padding. The shared-expense review journey scopes its navigation to that landmark.
- **No `setState` in `useEffect`** — ESLint rule `react-hooks/set-state-in-effect` is enforced. To reset child state when a prop changes, use the "info from previous render" pattern (track the prop in `useState` and update during render).
- **A state updater only returns the next value.** Never call another setter inside `setX((x) => ...)`: Strict Mode runs an updater twice in development, so a relative change inside it applies twice. The date picker skipped a year between December and January this way (issue #3439). Work out both values in the handler and set them side by side; test with the component inside `<StrictMode>`, as `CalendarPopover.test.tsx` does.
- **Dialogs use `Modal`** (`components/ui/Modal.tsx`) — handles Escape, focus trap, body scroll lock, focus restore, and stacked-modal popstate. Opt into `pushHistory` so the browser back button also closes. `ConfirmDialog` forwards `pushHistory` for stacked confirm flows.
- **Leaving the page from inside a `pushHistory` modal** closes the modal first, then navigates through `afterModalHistoryPop` (`lib/after-modal-history-pop.ts`), never a bare link and never a fixed `setTimeout`. The closing modal pops its entry with an asynchronous `history.back()`, which undoes any push that lands before it; a guessed delay loses that race on a slow render, so the helper waits for the pop itself.
- **A `pushHistory` dialog gets a stable `onClose`** (`useCallback`, or `useFormModal`'s `close`). On Back the router re-renders the page between two listeners of the same `popstate`; an inline `onClose` re-registers the dialog's listener in that gap, and Back closes nothing. `SharedLinkedTransactions.test.tsx` has the regression case.

## Reusing existing UI patterns

Each of these exists once. Use it; do not hand-roll a second one. Every rule here was added after an agent wrote the generic version and a human had to point it out.

## A panel card is `Card` / `CARD_CLASS`, never an inline class trio

`components/ui/Card.tsx` is the one card surface -- background, radius, shadow, and the border that keeps a card legible on themes where the weakest shadow disappears. Use the `Card` component where a plain wrapper works (`padding="md"` matches the widget shell) and `CARD_CLASS` where the element already exists. The old inline `bg-white dark:bg-gray-800 rounded-lg shadow` trio survives in a recorded, shrink-only baseline in `ui-conventions.test.ts`; converting a file means deleting its baseline line. Everything stays on the gray ramp so the colour themes re-skin it -- never add a literal hex or an off-ramp hue to a card.

**Do not drop the border to make surfaces match.** Card-versus-page luminance is ~1.0 in `default` light, `midnight` and `highcontrast` (page and card both pure white there), so the border is the only thing that defines a card at all in those themes -- removing it makes panels disappear, and the change looks safe from every theme except the three it breaks.

## A category's colour and icon are inherited, and drawn by `CategoryGlyph`

Both are resolved server-side in one walk up the ancestry: read `category.effectiveIcon ?? category.icon`, never the raw column (null for most leaves). `components/categories/CategoryGlyph.tsx` draws the result: icon when there is one, colour dot otherwise, dimmed when inherited. Never interpolate `category.icon` into text -- it is a name like `shopping-cart`, so `{category.icon} {name}` renders the icon's *name*. A surface holding a *joined* category row (a transaction, a payee's default category) has no inherited value, so it reads `buildCategoryIconMap` / `buildCategoryColorMap` (`lib/categoryUtils.ts`) built from the full category list, as the register does.

## A brand favicon is `BrandLogo`, addressed by its entity's wrapper

`components/ui/BrandLogo.tsx` renders a cached favicon with the neutral badge fallback, and owns the one rule that matters: the bytes always come from our own backend, never a third party, so drawing a logo cannot leak which institutions or payees a user has. `InstitutionLogo` and `PayeeLogo` are thin wrappers naming the `/:id/logo` route, gated on `hasLogo` so icon-less rows issue no requests. A 404 lands on `onError` and shows the same badge. A third entity gets a wrapper, not a second component.

**A transparent logo that would vanish into the card gets a plain fill, decided from its pixels.** On load, `lib/logo-backing.ts` redraws the logo at 32px and reads only the round chip: an icon that is less than 15% see-through paints its own background and is left alone; otherwise the most populated colour bucket of its ink is compared with the default palette's light and dark cards, and below 2:1 contrast it gets `dark:bg-white` (dark ink, filled in dark mode only) or `bg-gray-800` (light ink, filled in light mode only), inset by a tenth of the size. The fill is CSS-variant driven, so a theme switch needs no re-read; every load re-reads the pixels (a refetched logo keeps its URL), and the last answer per URL is kept only so a remount paints its fill first time. A logo the canvas cannot read keeps no fill. The threshold is deliberately below the 3:1 non-text floor: a brand orange on white is legible, only a near-match is not.

**Hiding a logo responsively is spelled `max-sm:hidden`, never a bare `hidden`.** Tailwind emits `.hidden` *first* among the display utilities, so on the fallback badge -- whose own classes include `inline-flex` -- a caller's `hidden sm:inline-flex` never hides anything: the letter circles stayed visible on mobile while the favicons vanished. A `max-*` variant sorts after every base utility and wins below its breakpoint. The brand-logo guard in `ui-conventions.test.ts` fails on a bare `hidden` token in any logo call site's `className`.

## A status pill is `Badge`; table chrome is `Table.tsx`

`components/ui/Badge.tsx` is the small status pill (previously hand-rolled ~50 times). Pass `variant` and `size`; pass `as="button"` where the pill is also a control, rather than nesting a button in a span. It deliberately does not absorb pills whose colour *means* something -- `CategoryPill`, `AccountTypePill` and `SCHEDULED_KIND_CHIP_CLASSES` are each already one source of truth, exempted by name.

A warranty's status pill is `WarrantyStatusBadge` (`components/warranties/WarrantyStatusBadge.tsx`), fed by the server's `status` and `daysLeft`; no surface compares a warranty's expiry with today, or reads today itself, to decide a status (WTY-002, `components/warranties/warranty-status.guard.test.ts`).

`components/ui/Table.tsx` is constants (`TABLE_CLASS`, `TH_CLASS`, `TD_CLASS`) plus thin `Th`/`Td` cells, not a `<Table>` wrapper -- these tables are hand-laid with colspans and sticky cells. `SortableHeader` deliberately stays off `TH_CLASS` (about twenty-five report tables draw a lighter header, and folding it in would restyle every report). A header that stays put while its rows scroll carries `sticky top-0 z-10` and its background on each `Th`, never on the `<thead>`: Folio and Pebble make every `<thead>` transparent (`src/app/ui-styles-kit.css`), so the rows showed through the security lookup picker's header (issue #3206).

**A list's header cell is `Th` / `TH_CLASS`**, never a hand-copied `text-xs font-medium text-gray-500 uppercase tracking-wider` string or a local `HEADER_CLASS`. A sortable one is a `<th aria-sort>` in `TH_CLASS` holding a `<button>` with `SortIcon`: a `<th onClick>` is not reachable from the keyboard. `SortableHeader` reaches the same result the other way, a focusable `<th>` (`tabIndex={0}`, Enter and Space through `onKeyDown`) carrying `aria-sort`, and stays the report header. `SortableTh` (`components/ui/Table.tsx`) is that list cell, written once. Lists that still hand-copy the string are listed debt in `screens-and-dialogs.md`, not a pattern.

## The card shadow is `--shadow-card`; the bare `shadow` reads no token

Tailwind v4 trap: the bare `shadow` utility is a legacy alias with the stock value compiled in, so redefining `--shadow-sm` in `@theme` touches `shadow-sm` (worn by form fields) and leaves cards flat. `ui-conventions.test.ts` fails on a `--shadow-sm` redefinition. Card elevation goes through `--shadow-card`, worn by `CARD_CLASS`.

**In dark mode a card is lit from above, not haloed.** `CARD_CLASS` wears `dark:shadow-card-dark`: a 1px white top-edge highlight at 5% over a plain dark drop, so the card reads as raised on every palette. It replaced `dark:shadow-gray-700/50`, a light glow that ringed every panel. A floating surface over a card (a chart tooltip) takes `dark:shadow-popover-dark`, the same highlight over a deeper drop. `Card.test.tsx` pins the card's.

## A loading placeholder sweeps; a live indicator pulses

A placeholder wears `animate-pulse skeleton-shimmer` (`Skeleton` does already). The shimmer, defined in `src/app/globals.css`, is a `::after` highlight that travels across the element and replaces the pulse while it runs. Under reduced motion it is never drawn and the pulse remains, which is also why the pulse class stays: tests find a loading state by `.animate-pulse`. A pulse that signals something live (a status dot, a typing cursor, an indeterminate progress bar) stays bare and is listed with its reason in `src/test/skeleton-shimmer.guard.test.ts`, which fails on any other bare pulse.

## A menu eases in through `MENU_ENTER_CLASS`

A dropdown or popover panel arrives through `MENU_ENTER_CLASS` (`components/ui/menu-motion.ts`): it fades in and grows from 95% over 150ms through the `starting:` (`@starting-style`) variant, the same mechanism as `Modal`'s panel, so it needs no open or closing state. Pair it with `MENU_ORIGIN_LEFT` or `MENU_ORIGIN_RIGHT` for the edge it hangs from, or it grows out of its own centre. A panel a guided tour measures on open (the notification list) keeps no entrance, so the spotlight never measures a half-scaled panel.

**The app header is glass where the browser can blur.** Behind `supports-[backdrop-filter]:` it is the card colour at 70-75% over `backdrop-blur-md`, edged by a hairline rather than a shadow; without backdrop filters it stays solid. Its inline transform already makes it the containing block for its fixed children, so the blur moves no panel. An ambient glow from the accent ramp (`--ambient-glow`, `.page-ambient-glow` in `globals.css`) sits in the `PageLayout` background, because that wrapper is opaque and would cover one on `body`, and has faded out 9rem down so it stops with the page header; a route's `loading.tsx` wrapper carries the same class; `midnight` and `highcontrast` set it to transparent.

**A pressed `Button` sinks by 2%** (`not-disabled:active:scale-[0.98]`, still under reduced motion). `not-disabled` rather than `enabled`, so a `ButtonLink` presses too.

## An input's padding needs the important modifier

The form-element rules in `src/app/globals.css` are unlayered, so they outrank every Tailwind utility. An icon inside a text or search input clears it with `pl-10!`, not `pl-10`: the plain class is on the element and has no effect.

A `Select` sized down for a toolbar needs it on its padding and text size too (`py-0! pl-2! pr-7! text-sm!`): with plain classes a fixed-height list keeps the 16px text and the 40px arrow padding, which clips its value (`PreviewZoomToolbar`, `BudgetWizardBuckets`).

## A focus ring is `focus-visible:`, and a hover animates

`focus:ring-*` paints on a mouse click as well as a Tab; use `focus-visible:` on anything clickable. Text inputs are the one exception (`inputBaseClasses` and the element selectors in `globals.css`). Row hover comes from `HOVER_ROW_ON_CARD` / `HOVER_ROW_ON_PAGE` in `Card.tsx` (a text button in the bar above a table from `HOVER_TOOLBAR_BUTTON`, through `LIST_TOOLBAR_BUTTON_CLASS` on `ListTopToolbar.tsx`), not a hand-picked grey, and includes the transition (a hover that snaps reads as a redraw). Pair any new transition with `motion-reduce:transition-none`. Both rules carry shrink-only baselines in `ui-conventions.test.ts`.

## A dialog is titled through `Modal`, never by a hand-rolled heading

`Modal` takes `title` (and optional `description`, drawn as an `InfoTooltip` beside the title, `footer`, `padding`), draws the standard heading and wires `aria-labelledby` -- before it, none of the 74 hand-rolled headings reached the dialog, so every dialog announced itself as an unnamed region. `padding` defaults to `none` and leaves children unwrapped, because several call sites make the panel their own scroll or flex parent. A genuinely bespoke header (ConfirmDialog's icon) stays on the baseline deliberately.

What the header looks like is `screens-and-dialogs.md`: the reference is the New Transaction dialog (large bold title, no X, no full-width divider), and `Modal`'s `title` heading is drawn that way. There is no X, so a titled dialog draws its own Cancel or Close in every state. A confirmation (`ConfirmDialog`, `UnsavedChangesDialog`) is the one exempt kind -- icon, smaller title, the question as a paragraph -- and its buttons are still `Button` variants (`screens-and-dialogs.md`, "A confirmation is its own kind of dialog").

## An empty list renders `EmptyState`

`components/ui/EmptyState.tsx` (glyph, title, optional description and action). `ui-conventions.test.ts` bans the `text-center py-12` container fingerprint outside the component, with no grandfathered baseline.

## An auth screen renders inside `AuthShell`

`components/auth/AuthShell.tsx` is the single shell for login, register, forgot/reset/change-password, verify-email, confirm-email-change and setup-2fa: transparent brand mark, title/subtitle, notices slot, shared `Card` around the body (`plain` for a bare status line). Language picker and version line are opt-in props. Use `/icons/monize-logo-transparent.svg` everywhere in the UI -- the boxed `monize-logo.svg` bakes in a white background and renders as a white square in dark mode. Guarded in `ui-conventions.test.ts`.

The shell splits the screen from `lg` up with `AuthBrandPanel`: a gradient from the accent ramp, one feature's line and its picture. A cookie, not localStorage (whose pre-login footprint is pinned), remembers the last slide so each visit steps to the next. The pictures in `public/brand/` come from the documentation screenshots through `frontend/scripts/build-brand-screenshots.mjs`; rerun it after retaking a screen a slide shows. A new slide needs its strings in every locale and both pictures, which `AuthBrandPanel.test.tsx` checks on disk.

## Navigation links and their icons live in `lib/nav-links.ts`

The header's link arrays and the per-route Heroicon map are declared side by side so `nav-links.test.ts` can hold "every nav route has an icon". The mobile drawer and header dropdowns render `NAV_ICONS[href]`; the desktop top-bar pills stay text-only on purpose (six leading icons overflow 1280-1440px laptops). A new route means one entry in the array and one in the map, in the same file.

**Below `xl` the navigation is `MobileTabBar`.** Up to three tabs read through `useMobileTabs` (the `mobileTabs` view default), the add button, and More, which is never a choice because it is the way to everything else. A tab's id is its link's `labelKey`, and `view-defaults.test.ts` holds the list equal to the links. The bar is fixed outside `AppHeader`, whose transform would capture it; a page that sets its own height subtracts `--tab-bar-space`, which is non-zero only while the bar is drawn. The pinned header pads itself for the status bar of an installed app, so anything stuck below it adds `env(safe-area-inset-top)` to its `top`. The header stays pinned at those widths so `useCollapsingHeaderTitle` can hand it the page title (`PageHeader`) or the dashboard's headline figure (`HeroHeadline`).

## Account-type colour and icon come from `lib/account-type-meta.tsx`

`ACCOUNT_TYPE_META` maps each account type to its pill classes and Heroicon; render `AccountTypePill` / `AccountTypeIcon` rather than re-deriving either. `ui-conventions.test.ts` fails on a second type-to-pill-class mapping. An account with no institution shows its type icon in the brand-badge slot (`InstitutionLogo`'s `fallbackIcon`), not a generic glyph.

## Which account types have a detail page is `lib/account-detail-views.ts`

`ACCOUNT_DETAIL_VIEWS` maps an account type to the view `/accounts/<id>` renders for it, and everything else about "does this account have a Details page" derives from that one registry: `resolveAccountDetailView` (the route), `hasAccountDetailView` (the row action, the tour requirement), `DETAIL_ACCOUNT_TYPES` (the key set). Three surfaces ask the question, so three copies of the list is how they come to disagree -- the account row and the route registry already held one each. `loan-rate-changes.contract.test.ts` checks the `loan` arm against `RATE_CHANGE_ACCOUNT_TYPES` and against the branch the account page actually fetches rate history in.

## A tour step pinned to a dynamic route is reachable only by the user

`routeMatch: '/accounts/'` names an id the tour never knew, so the engine cannot navigate there: pushing the step's `route` can never satisfy the prefix, and the step sits in its `navigating` phase behind an overlay that renders nothing -- the tour disappearing mid-run. `isStepReachable` (`lib/tours/navigation.ts`) is the one test, and both doors use it: Back walks past such a step once the user has left that route, and `TourHost` skips it rather than hanging when the user arrives any other way (they skipped the step that asks them to open the page). The step's own `route` satisfying the prefix is the ordinary case and stays navigable ('/reports?category=insights' for '/reports').

Back from inside an open form never leaves the page. The step that opened the form is not replayable while the form is on screen, so Back used to walk past it onto a step on another route and push that route with a `pushHistory` modal still mounted; the modal's unmount calls `history.back()`, undoing the push, and the engine waits for a route it never reaches. `backTargetIndex` therefore stops at the first step on another route while the current step is a `skipOnBack` step whose anchor is mounted, and offers no Back when nothing on the page comes before it (`navigation.test.ts`, "from inside an open form").

`requires` takes one requirement or a list that must all be met; read it through `stepRequirements` / `stepRequirementsMet` (`frontend/src/lib/tours/step-requirements.ts`), never `step.requires` directly. A step gated by `requires` is the omit effect's to remove: the engine neither navigates to it nor skips it as unreachable while its requirement is unmet or still resolving, or the two race and a deliberate omission is reported as a degraded tour.

## A step inside a dropdown asks the engine to hold it open

A menu or panel in the header closes on a click outside itself, and the tour card is outside it -- so a `click` advance on the trigger opens the dropdown and the reader's very next press closes it under the step describing its contents. The step declares the intent instead (`openToolsMenu` for the header's Tools menu, `openNotificationBell` for the notification panel, `openActionHistory` for the Action History panel) and the component ORs that flag over its own state, so the flag also wins over the click-outside close. Two consequences: the step pointing at the closed trigger must NOT carry the flag (the open panel covers the button it names), and every step anchored inside the panel must, or the panel vanishes mid-tour. `NotificationBell.test.tsx` and `ActionHistoryPanel.test.tsx` hold all three cases -- opens without a click, survives a click on `document.body`, closes again once the tour steps past.

## A coach mark parks in the corner the step is not about

An `unobtrusive` anchorless step parks its card in the bottom-**right** corner, which is exactly where every list puts its row actions (`RowActions` is `justify-end`, in a sticky-right cell). A step that asks the user to click one therefore had its own card intercepting that click -- CI caught the account-detail step's card over the **Details** button at a 720px-tall viewport, and the shipped 1.13 foreign-currency tour had the same collision. Such a step sets `placement: 'left'` (the only meaning `placement` has for a corner-parked card). The card is also draggable, but a tour whose first move is "get my card out of the way" is not one to ship: park it clear. `tours.spec.ts` clicks the real row action, so the collision fails the E2E rather than the user.

## The tour card is marked in the accent, never in the panel surface

The tour card (`components/tours/TourTooltip.tsx`) once wore the same white or `gray-800` surface, grey border and radius as every panel, separated only by a drop shadow that barely registers on a dark page; on an undimmed step it sat on cards identical to it and readers lost it. It is now told apart by things no panel has: a `blue-600` header band carrying the step counter and a progress bar, a `blue-600` border with a halo matching the spotlight ring, and, while the card sits where its placement put it, a pointer on the edge facing the anchor (`computeArrowPosition` in `lib/tours/positioning.ts`, which draws none when clamping pushed the card over its anchor or the card is dragged). Each step it rises into place and pulses its halo once (`animate-tour-arrive`, `animate-tour-pulse` in `globals.css`), skipped under reduced motion. The phone sheet keeps the band, a 2px accent edge and the motion, but no pointer. The accent is `blue-600` in both modes, not the button's dark `blue-500`, because the band's white text is small and white on `blue-500` is under 4:1 in seven palettes. Keep the card's colours on the blue/gray ramp so palettes re-colour it; a new marker goes in the band, not on the surface.

## A register's category chip is `CategoryPill`

`components/transactions/CategoryPill.tsx` owns the colour-mix pill and the category's optional icon (via `getIconComponent`, as tag chips do). Categories carry `icon` end-to-end -- `CategoryForm` collects it through the shared `IconPicker` (whose `onClear`/`clearLabel` props make "no icon" a real state) -- so a surface showing a category name with its colour shows its icon too, and an unset icon renders nothing, never a default glyph.

## A dashboard widget header carries its icon from `widget-meta.tsx`

`WIDGET_ICONS` gives every registered widget a distinct Heroicon (`widget-meta.test.tsx` enforces coverage), rendered as the tinted `WidgetIconPuck`. `WIDGET_DOMAINS` files each widget under accounts, investments, bills or insights, and the puck takes that domain's colour from a chart token (`--chart-primary`, `--chart-5`, `--chart-3`, `--chart-7`) so every palette re-tints it; `widgetTintClass` gives the Add widget dialog's rows and edit mode's placeholder tiles the same colour (`WidgetTint` in `components/dashboard/widget-glyphs.tsx`). The categorical slots, not `--chart-warning`: a bill is not a warning. Widgets on `WidgetCard` get it from their `widgetId`; a widget drawing its own header uses `WidgetHeading`.

A widget's title is a link to the fuller view of the same figures, named as a route: `titleHref` on `WidgetCard`, `href` on `WidgetHeading`. Both render it through `WidgetTitle`, the one place that decides what a title looks like and how it behaves; a widget with no fuller view passes neither and gets a plain heading.

A switcher in that header is `components/dashboard/WidgetSegmentedControl.tsx`, which wears the widget header's own chrome rather than the toolbar pill in `components/ui/segmented-control.ts` -- the two never appear together. An option may carry an `icon` instead of a word, which is what lets a widget keep two switches on the header's one line beside the heading (the Upcoming Bills widget's scope and List/Calendar view); the label then survives as the segment's accessible name and its tooltip, so the control is still named for a screen reader and for anyone who hovers it. A row holding two of them does not wrap: a switch that drops to its own line is the layout the icons were chosen to avoid. The row itself does take the header's own line on a phone (`w-full sm:w-auto`, the toolbar convention above) and holds its two ends apart there (`justify-between sm:justify-start`), so the scope pair stays against the card's left edge and the icon switch sits against its right rather than trailing the words. Not `sm:ml-auto` on the trailing switch: these two groups are one row, not a toolbar's leading and trailing groups, and the scope pair must stay left whichever line the row lands on.

## The dashboard hero is not a widget, and holds the page header

`DashboardHero` sits above the widget grid and spans it, so it is not in `dashboardWidgets`. Its settings are `DashboardHeroConfig`, stored under `dashboardWidgetConfig['dashboard-hero']`, read through `resolveDashboardHeroConfig` (which keeps only the values the hero offers, so a stale key or a value no longer offered falls back to the default) and edited in `DashboardHeroSettingsModal`, opened from edit mode's Hero Settings; no chart in it carries a window control. Keeping it out of the list is what keeps it on by default for a reader who customized the grid before it existed: an id missing from a stored `dashboardWidgets` list reads as "hidden". Switched off, it fetches nothing.

It shows one of two sets, drawn from the same parts (`hero-parts.tsx`: the layout, the loading state, the area chart with the forecast chart's dismissable high/low bubbles, the figure pill), and neither works out a figure of its own:

- **`NetWorthHero`** reads the monthly net worth series (`dashboard-hero-figures.ts`: the newest month is the current one, a change against a subtotal month is unknown), and its invested figure is the securities without their cash, in the accounts net worth counts only (`netWorthHoldingsFigure`, never `totalHoldingsValue`).
- **`PortfolioHero`** reads the Investments page's figures for the chosen accounts: the value, holdings, cash and the simple return are the portfolio valuation's, and TWR, MWR and CAGR are the portfolio summary's, since inception; the pill is the period result's `valueChange` over the chosen window (`PORTFOLIO_CHART_RANGES`), the whole scope's change with deposits in it, so it is captioned as a change and never as a return; the chart is the securities alone, through `loadPortfolioValueSeries` (`components/investments/portfolio-value-series.ts`), which `InvestmentValueChart` shares its daily-range list and completeness rule with. The caption names the accounts with `buildAccountFilterLabel`, as the page's Portfolio Summary header does.
- **`PortfolioValueBackdrop`** (`components/investments/PortfolioValueBackdrop.tsx`) is the faint value history behind the Investments page's Total Portfolio Value in Folio and Pebble: the `all` series through `usePortfolioHistorySeries` (over the same `loadPortfolioValueSeries`), valued in a single foreign account's currency, keyed on the selection so a change of accounts never shows the previous shape, and reloaded on the page's `writeRefreshKey`. It reaches the card as the `valueBackdrop` slot, which only the Folio and Pebble `PortfolioHeadline` variants mount, so Standard never makes the request; it is `aria-hidden` and carries no figure, because the value chart below is where values are read.
- **`PortfolioHistoryChart`** (`components/investments/PortfolioHistoryChart.tsx`) is the readable form of that history on the investment account's detail page: the hero's own `HeroAreaChart` across the whole Total Portfolio Value block with the figures laid over it (they let the pointer through to the chart, all but their own buttons), over the same `usePortfolioHistorySeries`, in the account's currency, reloaded after a write or a price refresh. It reaches the card as the `valueChart` slot, which only the Pebble `PortfolioHeadline` mounts, so the other styles never make the request. A screen passes `valueBackdrop` or `valueChart`, never both.
- **`NetWorthBackdrop`** (`components/accounts/NetWorthBackdrop.tsx`) is the same drawing behind the Accounts page's Net Worth: the whole `netWorthApi.getMonthly` series, a month with `fxComplete === false` a gap, asked again on the page's reload after a write. It reaches the summary as the `netWorthBackdrop` slot, which only the Folio and Pebble `AccountsSummary` variants mount. Both backdrops draw through one `ValueBackdrop` (`components/ui/ValueBackdrop.tsx`, path in `lib/value-backdrop-path.ts`); a third one uses it, never a copy of its SVG. In Pebble the block carries `ui-backdrop-host` and its words `ui-backdrop-legible` (`ui-styles-kit.css`), a halo of the block's surface, and a translucent pill over the line sits on `bg-(--ui-backdrop-surface)`, so the line never cuts through a word.

Both sets are typeset by the active UI style from one prepared view (`NetWorthHeroViewProps`, `PortfolioHeroViewProps`), so the portfolio takes the same headline size, typeface and figure layout as net worth in Folio and Pebble; the shared pieces are in `components/dashboard/variants/hero-statement-parts.tsx`.

**The eye hides every amount in the hero, and only there.** `useHeroMaskStore().hidden` is one flag for both sets. The headline masks itself (`HeroHeadline`, the collapsed app header included); every other amount or return is wrapped in `HeroFigure`, the Pebble next-up amount turns into a button that shows them all (it is drawn when no headline, and so no eye, is), the change pills drop their colour and arrow with their figure, and a chart in the hero takes away whatever reads a value (bubbles, tooltip, the summary in its accessible name) and keeps its line. `HeroAreaChart` takes `hideAmounts` as a prop because the investment account page draws it too, where there is no eye. `hero-hidden-amounts.test.tsx` renders both sets in every style and fails on any digit left. The widgets keep showing theirs, which the settings text and the guide say.

**Auto stops for the reader.** `useHeroCycle` skips a change while the pointer is over the hero (every frame spreads `holdProps` on its root) or the keyboard focus is in a set or on the dots (`focusProps`, `:focus-visible` only, so neither the Customize gear in the greeting nor a clicked button holds it), and a pick on the dots ends the alternating until the dashboard is opened again or Hero Settings changes the choice. A change under the focus made the set inert and dropped the focus to the page.

Neither set waits for its slowest request. The hero is drawn once its headline figures are known, and a figure that costs more -- `NetWorthHero`'s invested figure, `PortfolioHero`'s chart, change and since-inception return -- keeps a placeholder in its own place (`HeroFigureSkeleton`, `HeroChartSkeleton`). Holding the whole hero for "invested" made it arrive seconds after the widgets. The dashboard reads `getPortfolioValuation`, and only a TWR, MWR or CAGR chosen in the hero's settings asks for the summary.

The page header -- the greeting for the part of the day (`greetingPeriod`, `lib/greeting.ts`, in the timezone preference), today's date, and the Customize gear beside the title -- is the page's in every case. It is passed to the hero as `header` and drawn at the top of its figures column so the chart rises beside it; whenever the hero shows nothing of its own (off, no data, a failed load) it renders the header alone, and a delegate, who is shown no net worth, gets the header without the hero.

## A dashboard widget card stretches to its row, and never sets `h-full`

The dashboard is a twelve-column grid of auto-sized rows (`components/dashboard/DashboardGrid.tsx`), and `align-items: stretch` is what already makes the cards in a row the same height. `h-full` on top of that asks for a percentage of a track the card is itself supposed to size. Chromium and Gecko break the cycle by measuring the card's content first, so the row grows to fit; WebKit -- which is every browser on an iPad, Firefox included -- does not, and sizes the row without the card's own content in it, leaving the card at the height its neighbour set. With one widget per row there is no neighbour and the two agree, which is why the defect showed only on a landscape tablet: the Expense by Category card kept its neighbour's height while its opened Other list spilled out of the box, under the row below it.

So nothing about a card's height is the card's. Each widget sits in a `DashboardGridItem`, which carries the floor: a `lg:min-h-` from the layout's height preset (`HEIGHT_CLASSES` in `components/dashboard/dashboard-layout.ts`, the widget's `defaultHeight` unless the reader chose another), never a height. The item is itself a one-cell grid with every child placed in that cell, so the card fills the item by the same stretch, with no percentage in between. A floor a widget needs below `lg`, where the item has none, goes on its content area (the Trivia card's body), not its card. `ui-conventions.test.ts` holds both ends: it fails `h-full` on a line or `<Card>` tag in `components/dashboard/` that names the card surface or a min-height, a card's own `lg:min-h-`, and any height, max-height or `h-full` on the item; an `h-full` *inside* a widget is not a grid item and is not the subject.

The inner content area stays `flex-1 min-h-0`: it is what lets a chart fill the card and an inner list scroll. It is also what lets content leave the card when the card's height is wrong, so a card that must grow with its content -- a disclosure, an expanding list -- depends on the row growing, and the row grows only while nothing pins the card's height.

## The dashboard is arranged in edit mode

The Customize gear puts the dashboard into edit mode; there is no layout dialog. `hooks/useDashboardLayoutDraft.ts` holds the draft (`layoutReducer` from `components/dashboard/dashboard-layout.ts`) and owns the only layout write in the app: Done sends one `userSettingsApi.updatePreferences({ dashboardWidgets, dashboardWidgetConfig })` built by `serializeDashboardLayout`, which sends only the slices whose sizes changed, built over the settings map read from `usePreferencesStore.getState()` at that moment. The server merges `dashboardWidgetConfig` by key (a slice sent replaces that slice, `null` removes it, one not sent is kept), so every writer of the map sends only the slices it owns: Done its resized ones and a removed copy's `null`, `useWidgetConfig` its widget's, the hero dialog the hero's. A widget marked `repeatable` may be on the dashboard more than once; each copy is keyed by its instance key (the bare id, then `<id>--<n>`), and a repeatable widget reads and writes its settings under the `widgetId` the registry's `render` hands it, never its own `WIDGET_ID` constant (`widget-registry.test.tsx` checks every one is handed it); `docs/specs/dashboard-edit-mode.md` section 9. Cancel, Escape and Back store nothing; entering pushes a history entry, as `Modal`'s `pushHistory` does, so Back on a phone leaves edit mode rather than the page, and a changed draft asks through `UnsavedChangesDialog` first. A second call site that writes `dashboardWidgets` is a defect. Below `lg` the hero stacks above `DashboardEditBar` and in Pebble fills a phone's screen, so the bar scrolls itself under the header as it mounts; it does this itself because the page loads it on demand, after the gear's click has returned.

The hero is not in the layout, so it keeps its own dialog, `DashboardHeroSettingsModal`, which sends `dashboardWidgetConfig` alone, holding only the hero's slice. While editing, each `DashboardGridItem` takes `WidgetEditOverlay` as a second child of its one cell and makes the card inert, and a widget with nothing to show is drawn as `WidgetPlaceholder` so it can still be moved or removed. `DashboardEditBar`, the overlay, the placeholder, `AddWidgetDialog` and the hero dialog are `next/dynamic` imports in the Dashboard page behind `editing`, which is why `DashboardGrid` takes them as an `editing` prop instead of importing them: the dashboard's first load does not carry edit mode. A delegate gets neither the gear nor any of it.

## A month of scheduled occurrences is drawn once

`lib/scheduled-calendar.ts` decides what falls on which day (`occurrencesInWindow` applies each override, so a moved occurrence appears on the day it was moved to and not the day it was generated for; the scan reaches a month past the grid so an occurrence moved *into* view is still found), and `components/bills/ScheduledCalendarGrid.tsx` draws it. The Bills & Deposits page and the Upcoming Bills widget both read them, differing only in `maxChipsPerDay` and the cell height. Chip colour is `SCHEDULED_KIND_CHIP_CLASSES[occurrenceKind(...)]` -- classified from the occurrence, never from the schedule's stored sign.

The grid prints names on dates and no amount per occurrence, which is why `scheduled-calendar.ts` is on the client-expansion exemption list in `scheduled-effective-amount.guard.test.ts`. Anything that wants a per-occurrence *amount* asks the server (`GET /scheduled-transactions/occurrences`) instead.

## A month grid is `MonthGrid`, and its days are strings

`components/ui/MonthGrid.tsx` is the month layout: whole weeks, `common.weekdaysMin` rotated to the reader's `weekStartsOn`, `role="grid"` with one roving tab stop, arrow keys, Home and End for the week's ends (with a modifier, the grid's), `aria-current="date"` on the day the *server* calls today, and `aria-selected` on the open day. Its `ref` is a `MonthGridHandle`, whose `focusDay` is how a host puts focus back on the cell a closing day panel came from -- dropping focus on the document instead makes a keyboard reader start the month again. It takes a `renderDay` and knows nothing about what goes in a cell -- no money, no filter, no endpoint -- which is what lets the Transactions and Investments calendars share one grid without sharing a contract.

`lib/calendar-month.ts` decides which days a month's grid holds (`monthGridDays`), rotates the labels (`rotateWeekdayLabels`), steps the month (`shiftMonth`) and the day (`shiftDate`), counts a run inclusively (`calendarDaysBetween`, negative when the range runs backwards, so a caller cannot read one as a single day) and classifies a day against a `today` it is *given* (`classifyCalendarDay`, which has no default: actual-versus-projected is the server's day, not the browser's). Every function takes and returns `YYYY-MM-DD` or `YYYY-MM` and does integer arithmetic on the parts. Nothing builds a `Date`: a `Date` from a calendar date is an instant in the browser's zone, so `new Date('2026-03-01')` is the last day of February west of UTC and the grid loses or repeats a day at the boundary. `lib/calendar-month.guard.test.ts` scans both modules for the call rather than leaving the rule in prose, because CI runs in UTC and the frontend suite pins no timezone -- restoring the mistake breaks nothing a behaviour test can see.

A key pressed on a control inside a cell belongs to that control. A keydown is dispatched at the focused element, so the grid handles one only when its target is the cell itself: claiming it would not merely add the day's action to the chip's, it would replace it, because the `preventDefault` that claims the key also cancels the default that activates a button or follows a link. The click handler has always deferred to inner controls; both halves of that rule are tested.

A weekday header is keyed by its **column**, never by its label. Portuguese abbreviates quarta and quinta alike (`qu`) and segunda and sexta alike (`se`), so a key taken from the label collides with its own sibling and moving the week start reconciles seven headers into nine, in the wrong order.

The grid is whole weeks covering the month, so it is 35 or 42 days -- and 28 for a non-leap February whose 1st falls on the week start, where four whole weeks already cover it.

The month heading in `CalendarToolbar` is a button, not a caption: it opens `components/calendar/CalendarMonthPicker.tsx`, which offers a focused text field first and a year stepper with twelve month buttons under it. Twelve buttons reach next spring in one click and March 1998 in eighty, so typing is what makes a distant month reachable; `lib/month-input.ts` reads what a person would actually type (`2026-03`, `03/1998`, `199803`, `Mar 1998`, `March`, `3`, `1998`) against the reader's OWN `common.monthsShort` labels, with the month on screen supplying whatever a partial entry leaves out -- never the clock, for the reason nothing else in the calendar reads it. It refuses rather than guesses: an unreadable entry and a prefix two months answer to are both reported at the field, because a guess moves the calendar somewhere nobody asked for. The heading stays the grid's `aria-labelledby` target, so the button lives inside the `<h2>` rather than replacing it.

Below `sm` a cell is the day number, a dot row coloured like the chips (`h-2.5`, wrapping onto as many rows as the day needs, `CALENDAR_DAY_DOT_LIMIT` of them -- one more than `CALENDAR_DAY_CHIP_LIMIT`, since a dot wraps where a chip is a line of a cell whose height is fixed) and a count, because a phone cell has no room for a label and a row of dots cannot say how many; below `lg` the day panel is a `Modal` over the month rather than a card beside it, since there is no column to put it in. The dots are decoration and are `aria-hidden`; **the count is not**, because the chip list beside it is `display: none` at that width, so hiding the count too leaves a screen reader a month of bare dates. The digit stays hidden beside an `sr-only` `day.itemCount`, so it is read once as a count of something rather than as a stray number. Both are decided by `useIsBelowDesktop` / `useIsMobile` (`hooks/useIsMobile.ts`, one `useMediaQuery` under both), never by a second `matchMedia` call. A phone cell's money figure is `formatCurrencyTight` and a wider one's is `formatCurrency` (`CalendarDayCell`'s `useDayFigureMoney`, read by the Balances and the Values layer alike): a fifty-pixel column has no room for `$13,344.33`, and the two renderings are different TEXT rather than one figure styled two ways, so drawing both and hiding one by breakpoint would read the day's balance to a screen reader twice. A note is the one thing a cell does NOT draw for itself at any width: it is a band across the days it covers (`CalendarNoteSpans` through `MonthGrid`'s `renderWeekSpans`), which on a phone is the only room its text has to be read in, and the cell carries an `sr-only` copy because that layer is `aria-hidden`.

Two hand-rolled grids remain, `components/bills/ScheduledCalendarGrid.tsx` (the Bills & Deposits calendar and the Upcoming Bills widget) and `components/reports/UpcomingBillsReport.tsx` (the report's own calendar view); both migrate onto `MonthGrid` in their own PR, and until then they are the shrink-only baseline of the "a month grid is MonthGrid" block in `frontend/src/test/ui-conventions.test.ts`, which fails an unprefixed `grid-cols-7` anywhere else. Two files lay out seven columns that are not a month and are recorded beside the baseline as decisions rather than debt: `components/ui/CalendarPopover.tsx` picks one day rather than displaying a month of content, and `components/reports/WeekendVsWeekdayReport.tsx` draws one tile per weekday under its chart. A third month grid is a test failure, not just a review failure.

What a calendar may do with what it draws is `frontend/src/components/calendar/calendar.guard.test.ts`: no fold or accumulation in a view and no money-named one in the hooks behind it (a day total has no currency and no way to withhold itself), no recurrence expanded in the browser, no `text-red-`/`bg-<hue>-100` literal where `gainLossColor`, `balanceColor`, `ACCOUNT_TYPE_META[...].pillClass` and `SCHEDULED_KIND_CHIP_CLASSES[...]` already answer, no `Date` built and no clock read, and every `pricesComplete` / `fxComplete` read as `=== false` rather than for truthiness, since a flag an older backend never sent is no information rather than a claim of incompleteness. A line carrying `role="alert"` may wear the app's error red -- an escape a figure cannot take, because a figure announced as an error is a different defect.

## A screen's Table / Calendar choice is `viewModeStore`, not a URL parameter

`store/viewModeStore.ts` holds `{ view, layers }` per surface (`transactions`, `investments`, `bills`; Bills & Deposits calls its table "the list" and offers no layer switch) under one localStorage key, the density store's pattern, and `components/ui/ViewModeToggle.tsx` is the segmented control that moves it. It wears `InvestmentViewToggle`'s chrome deliberately, because the two sit side by side in the Investments toolbar, and both take it from `components/ui/segmented-control.ts` (`SEGMENTED_GROUP_CLASS`, `segmentClass`) rather than each spelling the classes out -- which is how the two last drifted apart by a `motion-reduce:transition-none`. A guard in `frontend/src/test/ui-conventions.test.ts` holds the chrome in one place. Which view a screen is on is a fact about the screen, so a laptop and a desktop signed into the same account need not agree; it is not a `user_preferences` column and not a URL parameter, which would impose the sender's reading habit on whoever opens a shared link. `useViewMode(surface)` binds the actions to one surface so a caller cannot write to the other, and `LayerOf<S>` narrows `toggleLayer` and `isLayerOn` to that surface's own layers, so asking the investments calendar for a `balances` layer is a type error rather than a toggle that silently does nothing. At least one layer is always on: a calendar with every layer off is a month of empty boxes, which reads as a page that failed rather than as a choice.

The switch is drawn as two icons, not two words, and the words survive as each button's `aria-label` and `title`. It sits in one corner of the screen in both views: the right-hand end of `CalendarToolbar`'s row, grouped with the legend behind one `sm:ml-auto` (two `ml-auto` siblings would SPLIT the free space between them rather than both moving right), and in table mode `ListTopToolbar`'s `infoAfter`, immediately right of the "Showing 1-25 of 90" line, so what the reader is looking at and the control that changes its shape read as one statement while the right-hand end stays with the controls that act on the list as drawn (export, density) and, after them, the pager. A bar drawn without paging props -- the empty register -- has no count line, so there the switch stays last of the buttons; a list drawn whole (Bills & Deposits) passes its own count line as `summary`, which takes the pager's place on the left with the switch beside it. Neither component renders it; each takes it as a `viewToggle` node, because which surface it switches is the page's business. On the Investments page `InvestmentTransactionList` keeps `viewToggle` for the brokerage/cash switch beside its heading and takes the Table/Calendar one as `viewModeToggle`, which only reaches the strip when that list owns its paging.

## The device can override a stored preference, and the predicate is never the viewport

Two settings mean "unless this device knows better". `DateInput` is a text box on
desktop *regardless of the format preference*, because the pointer decides the
mode (touch keeps the native picker). `mapsUrl` (`lib/contact-links.ts`) ignores
the stored `defaultMapProvider` on iOS and Android, because a device with its own
map app should open it -- the preference describes what a desktop browser does.

Both checks live in the one function that produces the result, never at a call
site: a second caller that skipped it would be a rule nobody enforces. And both
ask about the *platform* (`detectMapPlatform`, `pointer: coarse`), never
`useIsMobile` -- that is a 639px viewport query, so a narrow desktop window would
flip the behaviour mid-session.

## A gate belongs to the thing it admits, not to the thing that produced it

The scan control checked the picked photo against `MAX_ATTACHMENT_BYTES` before
opening the scanner, copied from the plain upload where it is right -- there the
file *is* the attachment. Here it is the scanner's INPUT: what gets attached is
a JPEG capped at `OUTPUT_MAX_EDGE`, so the check refused exactly the captures
the feature exists for (a 12MP phone photo is routinely over 10 MB and scans to
well under it), and it made the dialog's own "the original is too large to keep"
path unreachable outside its unit test -- two suites asserting opposite
behaviours, both green. Before copying an admission check, ask which artefact
the limit describes.

The other half of that fix is the same rule pointing the other way: once such a
photo can reach the dialog, "Keep original only" would upload a file the server
answers **413** to, so it is disabled there. A control offering an action the
server will refuse is worse than an absent one.

## An attachment is opened in `AttachmentPreviewDialog`, never downloaded from a row

Clicking an attachment previews it; Download is a footer action of the preview.
A warranty's documents are `AttachmentsSection` with a warranty parent (`{ warrantyId }`, wrapped by `WarrantyDocumentsSection`), never a second uploader; a new warranty's are its staged mode with `stagedFor="warranty"`, which `WarrantyForm` uploads once the warranty exists.
When a staged uploader sits beside an existing shared-document list, its
`pendingHint` describes the upload step even with no pending files; an empty
selection does not mean the group has no saved attachments. The shared-expense
file journey checks that distinction after saving and reloading a document.
The rules the viewer holds, each with a test:

- **Bytes come through `attachmentsApi.fetchBytes`**, never a bare `<img src>`
  or `fetch`: the axios client's 401-refresh interceptor is the only thing that
  can renew an expired token, and an `<img>` whose request 401s simply fails to
  load. The row's thumbnail still uses `attachmentDownloadUrl` directly, and
  that is why the preview's request is answered from the HTTP cache it primed.
  `useAttachmentBytes` keys the payload to its source, so switching Enhanced to
  Original and back cannot paint the slower answer over the newer one, and a
  failed read is `error`, never an empty result.
- **One failure is told apart from the rest: a storage backend this deployment
  cannot reach.** The server answers a 503 naming it
  (`AttachmentStorageRegistry.require`, for a row whose bytes a provider switch
  has not relocated yet), `isStoreUnreachable` recognises it and the viewer says
  the file is intact and cannot be served from here. The generic message ends
  "you can still download the file", which for this state is false: the download
  is the same request. `attachments.preview.storeUnavailable` is that message.
- **pdf.js is reached from one module behind a dynamic import.**
  `lib/attachment-preview/pdf-engine.ts` is the only file naming `pdfjs-dist`
  or `/vendor/pdfjs/`, and `PdfPages` is the only place it is `import()`ed, so
  no page pays for a PDF renderer until somebody previews a PDF (the module
  also touches `DOMMatrix` at load, which a server render must never reach).
  `lib/attachment-preview/attachment-preview.guard.test.ts` scans for both.
- **The worker is vendored and version-pinned.** pdf.js constructs its own
  Web Worker from `GlobalWorkerOptions.workerSrc`; the script must match the
  bundled API exactly, so `frontend/scripts/copy-vendor.mjs` copies it out of the
  installed package on `predev`/`prebuild`/`pretest` (beside the OpenCV build,
  same script) and the engine appends `?v=<pdfjs.version>` so a stale copy in
  the HTTP cache cannot answer for a newer API. `public/sw.js` deliberately
  does not cache `.mjs`.
- **What pdf.js loads at run time is vendored beside the worker, and a missing
  file is a blank page, not an error.** The decoders for scanned pages (CCITT
  fax, JBIG2, JPEG 2000) are WebAssembly files under `wasmUrl`, and the
  character maps for Chinese, Japanese and Korean fonts that are not embedded
  are under `cMapUrl`. When either cannot be loaded pdf.js logs a warning and
  resolves the render, so a 28-page scan showed 28 blank pages (issue #3466).
  `openPdf` passes both directories and
  `lib/attachment-preview/pdf-vendor-assets.test.ts` runs the copy script and
  checks every decoder the installed worker names is there, which is what an
  upgrade of `pdfjs-dist` has to keep true. `e2e/tests/attachments.spec.ts`
  previews a fax-coded scan and reads the canvas pixels, because a blank page
  has a size and shows no alert.
- **A PDF page is drawn when the reader can see it.** A canvas costs its
  pixels whether or not anyone is looking, and at the dialog's width a full
  page clamps to `MAX_PAGE_PIXELS`, which is 16 MB: drawing all of a 20-page
  statement up front asks for hundreds of megabytes and loses the tab on a
  phone. `PdfPages` observes each page and releases the backing store of one
  scrolled away, keeping the box it measured so nothing jumps. What bounds the
  cost is what is on screen, never the length of the document.
- **What the reader chose belongs to the attachment, not to the prop object.**
  The dialog keys its Enhanced/Original and zoom state on the subject
  being previewed (`previewSourceKey`), because a caller that composes `target`
  in its JSX rebuilds it on every one of its own renders -- and keyed on
  identity that threw the reader back to the enhanced image mid-read, and
  re-fetched it. The saved list also holds the whole target in state, as the
  staged list already did. Which controls the toolbar offers likewise comes
  from the metadata, not from the bytes in flight, or they appear late and
  shift the picture underneath.
- **Every zoom applies to an image and a PDF alike, and means the same thing for
  both.** `PreviewZoom` (`lib/attachment-preview/zoom.ts`) is Fit to screen, Fit
  width or a multiple of the actual size; `usePreviewZoom` holds the gestures,
  `PreviewZoomToolbar` draws the controls, and `PdfPages` and `PreviewImage`
  size what they show. For a PDF each is a scale (`PdfPageScale` in
  `page-scale.ts`), never a layout. Fit to screen puts the whole page inside the
  body: no wider than the body and no taller than its content box less the
  page-count line. Fit width counts the width alone, which is what makes a long
  till receipt readable, and has its own label because under "Fit to screen" it
  drew a desktop page taller than the screen. 100% is the printed size
  (`PDF_CSS_UNITS`, 96/72 CSS px per point) or the image's own pixels. The step
  buttons and the wheel start from the scale on screen, which the viewer reports
  (`onScaleChange`) for the page being read, since what a fit comes to is known
  only there.
- **A zoom keeps the reader's place.** `scroll-anchor.ts` notes the point under
  the pointer (Ctrl or Cmd and the wheel) or the top of the view (a button)
  before the boxes change size, and scrolls it back after. The wheel alone still
  scrolls. The keys are plain `+`, `-` and `0` in the focused viewer, never Ctrl
  and `+`, which is the browser's own page zoom.
- **An enlarged page is redrawn, inside a fixed pixel budget.** A page at 400%,
  or a tall receipt at Fit width, asks for far more than one canvas should hold.
  `usePdfPageRenderer` keeps the whole page in a canvas of at most
  `MAX_PAGE_PIXELS`, and when that is softer than the screen draws the visible
  part again on a second canvas over it (`MAX_REGION_PIXELS`), following the
  scroll. Pages are drawn off screen and copied over when finished, so a page
  never goes blank while its zoom changes: the old pixels stretch until the new
  ones land. A run of changes draws once, at the size it ends on, and a
  superseded render is cancelled. A drawn page is keyed on the device pixel ratio
  as well as its scale (`useDevicePixelRatio`), so the browser's own zoom and a
  move to a denser screen redraw it too.
- **The panel is as tall as the viewport allows** (`Modal`'s
  `fixedHeight="viewport"`, the viewport less the backdrop inset), not the
  56rem ceiling a form dialog's `fixedHeight` keeps: a page to read is what a
  tall monitor's height is for.
- **A phone gets the whole viewport through `Modal`'s `fullScreenOnPhone`**,
  spelled with `max-sm:` variants so the base classes every other dialog
  relies on are untouched. The layout is a CSS question, so it is not
  `useIsMobile` (see the next section). A scan pair's Enhanced / Original
  switch is the same two-button pattern `DocumentScanDialog` draws, and the
  original's Download carries no filename because the list does not know it --
  the server names it through Content-Disposition.

## A platform capability is not decided by the window's width -- `isTouchDevice`

`useIsMobile` is a 639px media query; `isTouchDevice` (`lib/touch-device.ts`) is
`(pointer: coarse)`, and they answer different questions. The viewport hook is
right for choosing a *layout* (the register's card rows show the same figures
either way) and wrong for anything that changes what a control can do:
`capture="environment"` on the scan input replaces the OS file picker with the
camera on a browser that honours it, so keyed off the width it took "choose an
existing photo" away from anyone with a narrow desktop window and handed it back
when they widened it. The media query lives in that one helper -- `DateInput`
held the only other copy -- and `ui-conventions.test.ts` fails a `capture` in a
file that imports `useIsMobile`, and a second hand-rolled `pointer: coarse`.

## A drag that moves an element ends on `touchcancel` too

A touch gesture that writes an inline `transform` (`useSwipeNavigation`,
`useSwipeToPaginate`) listens for `touchcancel` as well as `touchend`, and
slides back to rest on either a cancel or a second finger. Android's edge Back
gesture, the notification shade and an incoming call take the touch away
mid-drag with no `touchend`; before issue #2273 that left the page sitting about
a quarter of the way across the screen, and because `SwipeShell`'s content
element outlives the route, the offset rode along onto every page the Back
gesture reached until a reload. For the same reason a route change that no
swipe animated in clears the element's inline styles, and an effect cleanup
that drops the listeners mid-drag clears them too. The cases are in
`useSwipeNavigation.test.ts` and `useSwipeToPaginate.test.ts` under the
interrupted-gesture tests.

## Contextual help is `InfoTooltip`, and a touch reader can open it

If a figure or a setting carries an explanation on a desktop, the same explanation opens on a phone. `InfoTooltip` (`components/ui/InfoTooltip.tsx`) is the one help popover: a mouse hovers it, a keyboard focuses it, and a click, a tap or Enter pins it open until the reader presses outside it, taps it again, moves focus to another control, or presses Escape. It takes one `text`, which is the popover body and the trigger's `aria-label` at once, so desktop, phone and screen reader read one translated string and there is no second copy to drift.

Help that holds controls is not a tooltip. The transaction search's syntax help (`components/transactions/SearchSyntaxHelp.tsx`) lists examples a reader can choose to fill the search box, so it is a click-opened `role="dialog"` through a portal, placed with `InfoTooltip`'s own `placePopover` and re-measured on scroll and resize; opening moves focus to its first example, because Tab from the trigger never reaches a panel portalled to the end of the document; an outside press closes it through `useClickOutside`; it claims Escape only while open, and takes a `popoverRef` so a parent with its own outside-press handler (the header search) can count a press inside the portal as inside.

The trigger used to be `hidden md:inline-flex`, because its popover opened only on `:hover`, and so every metric explanation on the investments screens (TWR, MWR, CAGR, simple return, investment result, net flows, cost basis, incomplete valuation) was missing on a phone. What the fix rests on:

- **Never hide the trigger at a breakpoint.** Its hit area is extended with a `before:` inset so a finger finds the 16px icon.
- **Hover belongs to a mouse.** A phone emulates `mouseenter` on a tap, and a hover state that opened then would be toggled shut by the tap's own click; the handlers read `pointerType`. For the same reason the inline popover shows on `group-focus-visible`, never `group-focus` (Android focuses a tapped button).
- **A tap opens the portal.** A tap-opened popover goes through the fixed, viewport-clamped portal whatever the call site chose: the inline `absolute w-64` box is placed for a desktop column and runs off a phone's edge. `placePopover` (tested pure) clamps both axes and flips to the side that fits, and the popover re-measures on scroll and resize rather than closing, the rule for a portalled menu above.
- **A pinned popover takes its own tap.** It drops `pointer-events-none` so a tap on it closes it instead of landing on the row beneath, and the trigger stops `click`, `mousedown`, `touchstart` and `contextmenu`, the events `useLongPress` listens to, so a tap on the icon neither opens its row nor arms the long press.

A mark already on screen that needs saying what it is (a dot on a Pebble day chip) is `InfoTooltip`'s `trigger`, not a second popover: the same hover, focus and tap, through `usePortal` where the mark sits in a scrolling strip.

Help that is a short list, one item per line, is still one `text`: the lines joined with `\n` and `multiline` set, which keeps the breaks (`whitespace-pre-line`) without a second, structured body that could drift from the label. The register's split pill at Compact and Dense density (`TransactionRow`) is the worked example: a heading with the line count, then each split line from the catalog's `splitTooltipLine` / `splitTooltipLineMemo`.

A tooltip whose text needs a figure the page does not hold asks for it in `onOpen`, which runs on hover, keyboard focus and a tap, keeps the answer with the key it was asked for, and says while it is loading or after it failed rather than showing a stored stand-in. The Bills list's Split badge (`ScheduledSplitTooltip`) is the worked example: the lines of the next occurrence from `nextOccurrenceSplit` (`frontend/src/lib/scheduled-split-lines.ts`), and a loan bill's principal and interest from the loan projection, fetched on the first opening.

`ui-conventions.test.ts` fails a `role="tooltip"` outside `InfoTooltip` (two hover-only exceptions, listed with their reasons); `InfoTooltip.touch.test.tsx` holds the tap, the outside press, the keyboard path and the one-text rule.

### A tooltip, an empty screen or an inline mention that can say more

A tooltip that can point somewhere deeper takes `learnMore`, a `DocsLink` key: `<InfoTooltip text={...} learnMore="currencyHomeRate" />` ends the popover with a "Learn more" link that opens the help panel at that target and closes the popover. The link is never a child of the trigger `<button>` -- an `<a>` nested in a `<button>` is invalid content, so the popover is a sibling of the trigger under a shared wrapper (`group/tip` for CSS hover and `group-focus-within/tip`, not `group-focus-visible/tip`, since focus can land on either sibling) and a short delayed-close (mouse only) keeps the portal variant open long enough for the pointer to cross the gap to the link. An empty first-run screen takes `EmptyState`'s `help`, the same key, rendered as a quiet "How this works" link under the description; `action` renders too when both are given. Anywhere else that needs an inline "Learn more" -- an error banner, a wizard step, a setting's description -- renders `HelpLink` (`components/help/HelpLink.tsx`) directly: an `<a>` to the same page on monize.net that a plain click intercepts to open the panel, the same interception `PageHeader`'s icon uses. Copy for "Learn more" and "How this works" lives once, in the `help` i18n namespace.

`ui-conventions.test.ts`'s "a documentation URL is built in one place" scan fails a `docsUrl(...)` call or a `DOCS_BASE_URL` read outside `HelpLink`, `PageHeader`, `HelpSection` and `HelpMarkdown` (the guide's own Markdown renderer, a different job from inviting a click to open it).

## Help for a screen is `PageHeader` `help`, and it opens the help panel

A screen's `?` icon is `<PageHeader help="budgets" />`: a key of `DOCS_LINKS` (`lib/docs-links.ts`), never a URL, and the retired `helpUrl` prop does not exist. The icon stays a link to the same page on monize.net, so a middle or modified click and "copy link" reach the website; a plain click calls `onHelpLinkClick(event, key)` (`lib/help-open.ts`), which decides synchronously from `helpStore.guideAvailable` (filled by `useHelpPrefetch`, which a `PageHeader` with `help` runs on mount): known-bundled opens `HelpPanel` at `helpTarget(key)`, anything else leaves the anchor to open the website natively. Never await before opening a window, because an `await` ends the click's user activation and a popup blocker then swallows it; the panel owns its own loading and error states. The panel is mounted once in `SwipeShell` through `HelpPanelLoader`, a dynamic import, so the panel and its Markdown renderer load only when help is opened; state is `store/helpStore.ts` (open, target, history, pin, expanded; nothing persisted). Every move to a different page or section pushes a history entry, a table-of-contents click included, so Back returns to the section the reader came from; an earlier rule that replaced the entry for a same-page move left Back and Forward disabled through a whole visit, which read as dead buttons.

The panel docks at the right edge, which the assistant and the filter panel (`FilterPanel`) use too: opening one closes the others (`AiChatBubble` watches the help store and its launcher closes help and the filters), and on `xl` the shell makes room beside a docked panel. The docked panel's width is the reader's: a `role="separator"` handle on its left edge (`HelpResizeHandle`: pointer events with capture, Left/Right arrows, Home/End, a visible focus ring, `aria-valuetext` and `aria-controls`) between 320 px and the smallest of 960 px, 70% of the window and, on `xl` where the page is pushed aside, the window minus 640 px so the page keeps room for its own `xl:` layouts. The width is kept in this browser by `store/helpWidthStore.ts` (key `monize-help-width`, listed in `persisted-storage.guard.test.ts`; a pixel count, no personal data, and importing it writes nothing because the shell that imports it also renders the sign-in screens), and it is written when a drag ends or a key steps it, never on each pointer move: a drag writes only the root's `--help-panel-width` once a frame, and the panel (`width: var(...)`), the shell's literal `xl:pr-(--help-panel-width)` and the assistant launcher's `right: calc(var(--help-panel-width, 420px) + 16px)` all read that variable, so no component re-renders and nothing is stored until release (a dynamic width cannot be a Tailwind class, and a class is never glued to a `${}`). `useHelpPanelWidth()` (`components/help/`), called only by the panel, which exists only while help is open, clamps the stored value again on every read and never writes it back, so a shrunken window never stores a smaller choice. Where the browser draws overlay scrollbars (`scrollbarsOverlay()`, asked each time the panel mounts because the system can switch), the panel's scroller stops 16 px short of the window edge so its scrollbar is not under the page's, which floats at that same edge; classic scrollbars take layout width and the panel already ends where the page's begins.

## A new `PageHeader` needs a `help` key, or a recorded reason why not

`src/app/page-help.guard.test.ts` scans every source file -- not only `src/app/**/page.tsx`, since a screen sometimes renders `PageHeader` from a shared component one hop away (`RuleEditorScreen`, shared by `rules/new` and `rules/[id]`) rather than in the page file itself -- for a `<PageHeader` call missing `help`. A screen the guide does not cover yet is a documentation gap, named in `EXEMPTIONS` with its reason and tracked under Follow-ups in `docs/specs/in-app-help.md`, never silently widened; the list is shrink-only (`AGENTS.md`). `PageHeaderSkeleton`, drawn by a route's `loading.tsx`, is a different component and out of scope.

## A global keyboard shortcut checks `isEditableTarget` before a plain character fires

`Ctrl/Cmd+K` opens the command palette (`components/command-palette/CommandPaletteShortcut.tsx`) and a bare `?` opens help search (`components/help/HelpSearchShortcut.tsx`), each one `keydown` listener mounted once in `SwipeShell`, beside `HelpPanelLoader` and `AiChatBubble`: `Ctrl/Cmd+K` fires from anywhere, including a field, because no input binds that combination; `?` fires only when `isEditableTarget(event.target)` (`lib/helpers/is-editable-target.ts`) is false, so a payee named with a question mark still gets one. Any later global single-character shortcut goes through the same helper rather than a local `tagName` check -- it already covers `contenteditable`, which a hand-rolled check tends to miss. Over another dialog `Ctrl/Cmd+K` opens help search rather than the palette: every palette result navigates, and a `pushHistory` Modal's unmount pops its history entry, undoing that navigation. `HelpSearchShortcut` is the one place that owns the `?` listener; it loads `HelpSearchDialog` as a dynamic import, like the panel, so neither ships with a page that never opens search. `useHelpSearchStore` (`store/helpSearchStore.ts`) holds only whether the dialog is open -- separate from `helpStore`, the panel's own state -- so the panel's own **Search** button and (later) the header Help menu can open the same dialog by calling `openSearch()` rather than threading a prop through either.

The command palette (`components/command-palette/CommandPalette.tsx`, results from `useCommandItems`) is one box over accounts, payees, categories, bills, securities, reports, pages, transactions, the guide and actions. A source is read only when its route is reachable for the session (`useVisibleNavLinks`, the same answer the header gives a delegate), and a refused or failed source leaves its group empty without taking the others with it. Accounts through pages filter client-side on every keystroke; transactions and the guide debounce to the server. The active row is held by id, so a late server answer cannot move it. The palette's "New transaction" reaches the Transactions page through `commandPaletteStore.newTransactionRequest`, a one-shot request rather than a URL, so it works on a mounted page and does not reopen the form from history.

With an empty query the dialog shows the current screen's table of contents under "Help for this screen"; typing debounces (150 ms) into `GET /help/search`, boosted toward `helpStore.contextPage` -- the slug `PageHeader` registers in an effect while its `help` prop is set, cleared on unmount only if nothing newer has replaced it. A response is kept with the query that produced it (`docs/frontend/api-and-cache.md`'s rule), so a slow answer for an abandoned query never draws under a newer one, and a failed request is a distinct error state, never "no results". Arrow keys and Enter drive a `role="listbox"` the same way `RuleExpressionSuggestions` does; Enter (or a click) calls `helpStore.openAt(...)` and closes the search dialog, handing off to the panel rather than duplicating its rendering.

## A tour and the guide point at each other through `lib/help-tours.ts`

`TourDefinition.docs?: DocsLink` names the guide page a tour walks through. `TourHost` offers "Read the full guide" alongside Done on the tour's last step only (`TourTooltip`'s `onReadGuide`), opening the help panel at `helpTarget(tour.docs)` and finishing the tour. The reverse direction is `lib/help-tours.ts`'s `HELP_TOURS` (`Partial<Record<DocsLink, string>>`, a guide destination to a tour id) and its derived `tourIdForHelpPage(slug)`: `HelpPanel` looks up the page on screen, and when it maps to a tour -- gated through `useTourRequirements` / `isTourOfferable`, the same check `TourOfferList` uses, so a tour this user cannot complete is never offered here either -- shows a "Show me" row that closes the panel and starts it. `help-tours.test.ts` fails when a mapped tour id is not in `ALL_TOURS`, or a `docs` key is not in `DOCS_LINKS`.

A step can also carry `links` (`TourStepLink` in `lib/tours/types.ts`): a `guide` link opens the help panel at a `DOCS_LINKS` key, a `tour` link starts another tour. Labels are `tours.<i18nPrefix>.steps.<stepId>.links.<id>`, rendered by `TourTooltip` under the body. Following one ends the running tour directly (`completed` from the last step, `dismissed` otherwise, never through `finish`, whose skipped-steps card would cover the destination). A `tour` link whose target has `requiresData` must sit on a step (or tour) carrying the same gate, so a link never offers what `isTourOfferable` would hide; `registry.test.ts` holds it, the label keys and the targets.

## A guide link in rendered Markdown opens the panel through `isGuideUrl`

`ReleaseNotesMarkdown` and `AssistantMarkdown` override their link renderer with `onGuideLinkClick(event, href)` (`lib/help-open.ts`): `isGuideUrl(href)` (`lib/docs-links.ts`) recognises a link into `https://www.monize.net/docs/...` -- the shape `docsUrl(...)` already produces, or one the assistant composed in the same shape -- by parsing it against the guide's base URL and resolving its path and hash to a `HelpTarget`, never by a prefix check that a lookalike host (`www.monize.net.evil.com`) would pass. A plain click on a recognised link opens the help panel there, the same gating as `onHelpLinkClick`'s (bundled guide known, unmodified click); anything else -- a different site, a lookalike host, an unrecognised path -- is left to the anchor. Both renderers call `useHelpPrefetch()` on mount so the bundled-guide check has already resolved by the time a reader clicks.

## The panel footer names the bundled guide's version

`HelpPanel`'s footer reads "Guide for Monize {version}" from the manifest (`useHelpManifest()`, `GET /help`, dedupe-cached like every other help read) plus a constant pointer to monize.net -- the website can describe newer features than this instance's bundled guide, and the footer says so rather than letting a stale guide read as current.

## The header's `?` menu and the mobile drawer share one entry list

`useHelpMenuEntries()` (`hooks/useHelpMenuEntries.ts`) builds the Help menu's entries once -- "Help for this page" (hidden when `helpStore.contextPage` is `null`), Search help, Keyboard shortcuts, Take the tour, What's new, and the GitHub Report an issue / Discussions links `HelpSection` already has -- so `HelpMenu` (the header's `?`, the existing dropdown pattern, `HOVER_ROW_ON_CARD` / `HOVER_TOOLBAR_BUTTON` for its hover) and `MobileNavDrawer`'s own Help section render the same list rather than two that can drift apart. "Take the tour" resolves the current page's mapped tour (`lib/help-tours.ts`, gated through `isTourOfferable` the same way the panel's "Show me" is) or falls back to the evergreen `INTRO_TOUR`. The menu is `hidden sm:block`: a phone reaches the same entries through the drawer instead of a dropdown it has no room for. `KeyboardShortcutsDialog` (opened only from here, so it has no shortcut of its own, unlike `HelpSearchShortcut`'s dialog) lists the shortcuts that work from anywhere -- search, undo/redo (`useUndoRedo`), Escape.

## A random id is `newClientId()`, never `Math.random()` or a bare `crypto.randomUUID()`

Every client-side use so far has been an id -- a list key, a removal handle, a temporary split row, the operation id a write carries -- and those want uniqueness. `newClientId()` (`lib/client-id.ts`) returns `crypto.randomUUID()` where the browser offers it and builds the same version 4 UUID from `crypto.getRandomValues` where it does not: `randomUUID` exists only in a secure context, and Monize is routinely served over plain HTTP on a LAN address, where a bare call throws (the split editor's "Add Split" did nothing there, issue #2077). `Math.random()` is not a security primitive, and Bearer flags it as CWE-330; `SplitEditor` carried that as a dated exception rather than a fix until issue #1323. `ui-conventions.test.ts` fails on `Math.random` in any production source and on a `randomUUID(` call outside `lib/client-id.ts` and `proxy.ts` (the server, where it always exists).

## The demo login is `lib/demo-credentials.ts`, and it matches the server's

The login page pre-fills `DEMO_USER_EMAIL` / `DEMO_USER_PASSWORD` from that module; the seed that creates the account reads its own copy in `backend/src/database/demo-credentials.ts`, and `demo-credentials.contract.test.ts` fails when the two drift or a second spelling appears under `src/`. Public by design, so not a secret -- but a form that pre-fills a password the seed no longer sets is a demo nobody can enter.

## A link from a report to Transactions is `buildTransactionsHref`

`buildTransactionsHref` (`frontend/src/lib/transactions-href.ts`) writes the parameters `useTransactionFilters` reads (`categoryId` including the `SPECIAL_CATEGORY_FILTER_IDS` pseudo-ids, `categoryType`, `accountIds`, `startDate`, `endDate`, and a report's own scope such as `sankeyFlow`) through `URLSearchParams`. The Cash Flow Sankey uses it; the other reports still build their own URLs and migrate onto it in a separate cleanup (follow-up M1 in `docs/specs/sankey-cash-flow.md` section 14).

## A clickable table row -- `useLongPress({ onClick })`

`useLongPress` takes `onClick` alongside `onLongPress`: a plain click runs the row's primary action, a 750ms press (or right-click) opens the mobile action sheet, and a click following a long-press is suppressed. Spread `getRowHandlers(item)` on the `<tr>` and add `cursor-pointer` (accounts, payees, tags, categories, securities lists all do). Do not put the click on a button around the name instead -- the rest of the row becomes dead area. Controls *inside* the row (a favourite star, `RowActions`) must `stopPropagation`.

## A detail page returns to its list above the title, and switches with the caret beside it

Every detail page carries the same two controls: a chevron and "Back to <List>" on the line *above* the title, and `EntitySwitcher`'s caret immediately after the title. The way back is not an action on the thing being viewed, so it does not belong among the buttons on the right. For reports the pair is `BackToReportsLink` and `ReportDetailHeader` (`components/reports/`), and a settings sub-page uses `BackToSettingsLink` (`components/settings/`); `useReportSwitcher` builds the route itself so no call site spells it out, and returns the caret's props so the app header's collapsed title carries the same menu. The payee, category, security and currency detail headers do the same through `usePayeeSwitcher`, `useCategorySwitcher`, `useSecuritySwitcher` and `useCurrencySwitcher`: the collapsed header reads "<List> - <name>" with that caret. The tax tool pages (Payroll Deductions, Tax forms & lines, Retirement Accounts) pass `useTaxToolSwitcher` (`components/taxes/TaxToolSwitcher.tsx`), built from `TAX_TOOLS` (`components/taxes/tax-tools.ts`, which the Taxes page's cards read too), to `PageHeader` as `titleAdornment` and `collapsedSwitcher`; it lists the tool on screen, highlighted, as the report switcher does, and their collapsed header shows the tool's name alone rather than "<List> - <name>". **An entity switcher offers only active entities** (an inactive payee, security or currency is one the user has put away), whatever list the page loaded; the switcher tests hold it. `ui-conventions.test.ts` scans for a hand-rolled back-chevron-to-`/reports`.

**A picker row carries the entity's mark.** An `EntitySwitcherItem` and a `Combobox` option take an `icon`, drawn before the name and hidden from assistive technology: an account is `AccountPickerIcon` (its institution's logo from `useInstitutionLogos`, else its type icon), a payee is `payeeOptionIcon` / `withPayeeIcons`, a category is `categoryPickerIcon` / `withCategoryIcons` (a `CategoryPickerIcon` square, or no `icon` at all for a category with no icon or colour, so its row has no blank slot). An account switcher passes `tall`, which lets the menu take the viewport's room instead of stopping at `MENU_MAX_HEIGHT`, so a desktop reader sees every account without scrolling. A `Combobox` shows the picked option's icon inside the field while the field still shows that option's label.

**An account dropdown is `AccountSelect`** (`components/accounts/shared/AccountSelect.tsx`), never a `Select` or raw `<select>` over accounts: a native option cannot draw the institution logo. It takes `Select`'s props over options from `buildAccountDropdownOptions` or `accountSelectOption` (which carry `accountType` and `institutionId`), and draws each row's mark, and the picked one's in the closed field. Underneath is `IconSelect` (`components/ui/IconSelect.tsx`), a `combobox` button named by the label with a portalled `listbox` (a filter box past eight rows, the favourites rule from `SEPARATOR_VALUE`, Escape that does not reach a surrounding `Modal`). The form value stays in a hidden native `<select>`: `register()` attaches to it and a pick fires a real `change` event, so react-hook-form and `onChange={(e) => ...e.target.value}` callers are unchanged -- but a register-only field also passes `value` (the watched one), because the visible field cannot observe a `reset()` or `setValue()` on the hidden select. The rules editor uses `IconSelect` directly over options that already carry an `icon`. Unit tests read and change the hidden select through `src/test/icon-select.ts` (`getSelectByLabel`, `nativeSelectOf`, `selectOptionLabels`); E2E specs pick through `e2e/helpers/select.ts` (`chooseIconSelectOption`), since `selectOption` cannot reach it. The import wizard's category pickers are `IconSelect`s over `withCategoryIcons` options. `ui-conventions.test.ts` fails on a `Select` or `<select>` built from account, payee or category options, on a `register()`-wired `IconSelect` / `AccountSelect` without `value`, and on one with no `label`, `aria-label` or `id` (a `combobox` button takes no name from its text). Blur is reported to the caller whenever focus leaves both the field and its list, so react-hook-form marks the field touched as it does a native select. The separator value is `SEPARATOR_VALUE` in `lib/account-utils.ts`.

**A choice of several accounts is `ReportAccountMultiSelect`** (`components/reports/ReportAccountMultiSelect.tsx`), never a `MultiSelect` over accounts: it carries the saved account filters and, behind the word "Filter", the institution, type, tax and status criteria. It takes one `pick`, from the hook that keeps the choice: `usePersistedAccountFilter` for a report, `useWidgetAccountPick` for a dashboard widget, `useKeptAccountPick` for another choice kept in the person's settings (the dashboard hero), `useAccountPick` for a place with its own state, `useFixedAccountPick` for one that stores a plain list of ids (a rule, a Monte Carlo scenario, a saved report). The host asks for `pick.ids` and nothing else.

- **An `AccountChoice` is the ticked accounts or a rule** (`lib/account-choice.ts`). With `facets` or a `filterId` it means every account that matches, one opened later included; its `accountIds` are then the last matches, used until the accounts have loaded.
- **An empty list means every account, so a rule that matches none asks for `NO_ACCOUNT_ID`.** Never pass a rule's matches on without `resolveAccountIds`: a filter that finds nothing would show everything.
- **A place that follows a saved filter keeps its own copy.** The filter's current content wins; the copy stands once the filter is deleted, so the place goes on covering the accounts it covered when it was last opened. The copy is written back when it falls behind (`useKeptAccountPick`), and never by somebody acting for another person, whose accounts are others. A rule kept in the browser carries its `ownerId`: for the next person signing in there it is no selection.
- **A place follows the saved filter that was pressed or just saved, never one its ticks happen to match.** A match may be one of several, or name accounts this place does not offer. So a name on a trigger is always a reference that is kept (`followedFilter`), and what was unticked and ticked again goes back to it (`saysTheSame`). A plain-list place keeps no reference: it names the filter last pressed, or the only one that ticks the same accounts (`savedFilterTicking`).
- **Replacing a list filter keeps the accounts it names that this place does not offer** (`replacementFor`): the reader neither saw them nor took them out.
- **A report with nothing to show keeps its toolbar while an account filter is on.** The filter that left nothing has to be there to take off.
- **The account switcher on Transactions carries the picker's saved filters and criteria** (`useAccountSwitcherPanel`, `EntitySwitcher`'s `panel`), in the account panel, its folded bar and the phone header alike. A row still switches in one click and has no tick box: the panel is there for one account, so a second tick would take the menu away under the reader. Criteria shorten the list, and "Show these N accounts" puts them on the page. A switcher that goes to another page (account detail) has no use for them.
- **`mode` says which half of an investment pair the place reads**: `transactions` the cash ledger, `portfolio` the holdings, `ledgers` each half for itself (rules and custom reports, which name accounts one by one). A filter saved from a pair names both halves, one saved from `ledgers` only the halves ticked.
- **A rule is worked out over the accounts the place offers.** Most reports and widgets offer open accounts only, so a filter leaves a closed account out there.
- **Unticking the last match never becomes every account.** The picker shows nothing ticked, says that the last choice stays, and tells the host nothing until an account is ticked (`override` in `AccountPickerList`). An empty list is every account only where the reader pressed Clear or Select All, or unticked the last of a list with no filter on.
- **Select All names no accounts, so it is All Accounts.** The list leaves out accounts that All Accounts counts (closed ones, investment accounts on some reports), so ticking each one gave a smaller figure. A search or a filter still ticks what it lists, and so does a place where no choice is only some of the accounts: such a place passes `partialDefault` (the cash flow forecast), or takes it from `useDefaultScopeShown` (the Sankey).
- **A search in the picker covers every account**, with those the criteria leave out under "Not in this filter" (`MultiSelectList`'s `searchOptions`).
- **A plain-list place ticks what matches now and says so.** It cannot hold a rule, so its picker never promises that a new account will join.
- **The saved account filters are one list for the whole app** (surface `accounts`, `store/accountFiltersStore.ts`), read when a picker opens or a place follows one, and never for somebody acting for another person. The filter panels of Transactions and Bills & Deposits offer and save the same ones (`PanelAccountFilters`). Give that section every account the reader has, closed ones included, never only those the page has rows for: a saved filter put on, named or replaced over a part of them loses the rest. Bills & Deposits asks for them with the `schedules` mode, because a scheduled investment is on the brokerage half of a pair and a bill on the cash half.

**A multi-select's button says its name and its choice.** `MultiSelect`'s `ariaLabel` replaces the button's text for a screen reader, so the control announces both, "Filter by account: Credit Card", through `multiSelect.nameWithValue`. A test finds the button by `/^Filter by account:/`; the popup keeps the bare name.

**A dialog that a menu or a picker opens is `ConfirmDialog` with `overMenu`.** It is drawn above the menu, and a press or an Escape in it does not reach the menu, which would otherwise close and take the question with it.

**A picker shows a currency code only for another currency.** An account or security option reads "Chequing" for a CAD reader and "US Savings (USD)" beside it: `labelWithForeignCurrency` (`lib/default-currency.ts`) brackets the code only when it is not the reader's `preferredCurrency`. Account pickers reach it through `useAccountOptionLabel`, which `buildAccountDropdownOptions` requires as its label function; a picker that keeps the stored name, or labels a security, uses `useForeignCurrencyLabel` (`hooks/useMainAccountName.ts`). A code on every row said nothing and buried the one account in another currency. `ui-conventions.test.ts` fails on a label that brackets `currencyCode` after a `name` or `symbol` unconditionally.

**Two switchers on one line means at least one says its name.** `EntitySwitcher` takes `triggerText` (the GEM report's scenario picker reads "Scenario ⌄"); the bare caret stays the default when it is the only one.

**A detail page's actions sit on the title row, not in a row above the body.** `AccountDetailShell` takes `headerActions` for type-specific actions beside the standard set; a signal they need to send the body travels down as a prop (`refreshKey`) rather than keeping the button in the body. A `size="sm"` button in a report toolbar takes `size="md"` in that header.

A switcher list too long to scan takes `group` on its items (`useReportSwitcher` groups in `REPORT_CATEGORIES` order); sections follow the order their first item appears in, so ordering happens in the caller. An item with no `group` renders ungrouped, so a menu whose sections would be a lone heading over everything is better emitted with none at all -- and whether that heading has anything under it is decided by the items the switcher will actually OFFER, since it drops the entity already on screen (the Transactions account widget sections only when a starred account other than the current one exists).

**Which accounts a picker offers, and in what order, is `orderAccountsForPicker`** (`lib/account-utils.ts`): the starred accounts by `favouriteSortOrder` -- the order the user dragged them into -- then everything else by name. It hands back the two halves rather than one list, because each caller needs the boundary as well as the order (`buildAccountDropdownOptions` rules a separator across it; the two account switchers put a section heading above each side), and a flat list would have each of them re-deriving where favourites stop.

Two details it decides so no caller has to. **The favourites are alphabetical within the arrangement**, because `favourite_sort_order` defaults to 0 -- a user who has starred three accounts and never dragged them has three ties, and a stable sort leaves those in whatever order the API answered in, so the same accounts read differently on two screens. And **the name it sorts on is the one the picker DISPLAYS**, which is why `orderForPicker` takes a reader rather than only accepting `Account`: the detail page's switcher shows a linked brokerage/cash pair under one stripped `displayName`, and ordering that list on the stored name reads as unsorted. A pair's star is the *primary's*, because that is the row the accounts list draws and stars. The cash half's own star is left over from the day the pair was created, and nothing takes it off. So a list that leaves the brokerage half out calls `withPairStars` on the whole list first, as `buildAccountDropdownOptions` and `registerAccounts` (`lib/account-scope.ts`) do, and the dashboard's card reads `favouriteAccountsOf`. Reading the half's own star left a starred investment account out of the favourites on Transactions and in every account dropdown, and kept a dashboard card whose star had been taken off.

Five surfaces order account favourites, and they all go through this: both switchers, `buildAccountDropdownOptions`, the Transactions filter's account list and the favourites row above it (`FavouriteAccountsRow`; both sit on the same page as one of the switchers, so a second arrangement there is visible drift) and the CSV transfer-rule picker, which held a hand-copied version of the whole rule. The dashboard's `FavouriteAccounts` deliberately does not -- it is the drag-to-arrange surface itself, and its order is the thing being edited.

## A category picker lists every category in tree order as "Parent: Child"

However a surface selects a category, the option list is one shape: built from `buildCategoryTree` (each parent followed by its children), a child labelled `Parent: Child`, a top-level category by its bare name, and **every row selectable, parents included**. `CategorySwitcher` carries the regression tests.

**A picker the user types into creates through `createCategoryFromInput` (`lib/category-create.ts`), never inline.** It owns title casing and the `Parent: Child` shorthand (create or reuse the parent, then the child), and returns every row it created so the caller can append all of them. The guard in `src/test/ui-conventions.test.ts` fails on a second `categoriesApi.create` call site outside the helper and the Categories page's own full create form.

Whether a picker *offers* to create is a property of the surface, not the field: a form that can create passes the creator to **every** category picker it renders, split lines included (`SplitEditor`'s lines silently discarded unmatched text while the Category field offered "+ Create" -- issue #1187). An asynchronous create addresses the row it came from **by id** (rows can move while the request is in flight), and the new category's `categoryType` comes from what the creator returned.

**A filter list's group boundary is a flag on the option, never a divider the caller draws.** `MultiSelectOption.separatorAfter` rules the row *below* the boundary, so a `MultiSelect` marked this way cannot leave a stray line behind when a search stops rendering the rows on one side of it. `buildCategoryFilterOptions` sets it on the last of `SPECIAL_CATEGORY_FILTER_IDS`, which is what separates the four filters for what a record *is* (no category, a transfer, a whole type) from the categories underneath; every panel built from that list gets the same boundary. The rule is dropped while a search is flattening the hierarchy, and when the marked option is the last row left.

**A picker that applies tags to a transaction takes its options from `useTagPickerOptions`** (`frontend/src/hooks/useTagPickerOptions.ts`, over `buildTagOptions` in `frontend/src/lib/tag-options.ts`), fed by `GET /tags/usage`: the `RECENT_TAG_COUNT` tags used most recently (latest non-void transaction dated on or before today, then number of uses, then name) lead the list above a `separatorAfter` rule, and every other tag follows A-Z. Nothing is hidden, so a finished project's tag ("Holiday 2008") still turns up when searched for; it just stops sitting at the top (discussion #708). A transfer counts once, not once per leg, and an acting delegate's order comes only from their READ-granted accounts. The transaction form, its split lines (the form hands `SplitEditor` its `tagUsage`, so the editor does not fetch again), the scheduled-transaction form and bulk update use it; filters, reports, the Tags page and the security form stay A-Z. Usage is fetched on its own effect, never inside a form's `Promise.all`, so it cannot hold up the other dropdowns; it is not cached (it follows transaction writes, and `tags:` is classified as reference data); and a failed lookup is logged and leaves the picker A-Z rather than failing the form.

**The transaction form offers a user's `key:value` tags one field per key** (issue #3300): `buildTagEntryFields` (`frontend/src/lib/tag-options.ts`) splits the tags into `keyFields` and the remaining `tagOptions`, and `frontend/src/components/transactions/TransactionTagFields.tsx` draws them in the standard form, the MS Money form and its inline line. Every tag is in exactly one field, and a field's change keeps the ids the other fields hold, so an edit cannot drop a tag. A key earns a field only when `GET /tags/usage` lists one of its tags, so a securities key (`country:`) adds none, and a user without `key:value` tags, or a failed usage lookup, gets the single Tags field. Until usage answers, Tags is disabled for a user who has such tags (`tagFieldsPending`), so an open list never loses rows; two tags sharing a value (`Project:Japan`, `Project: Japan`) keep their whole names. Split lines, the scheduled-transaction form and bulk update keep one picker.

## An account balance is coloured by its sign -- `balanceColor`, never by account type

`balanceColor` (`lib/format.ts`) is the one rule: negative is red, everything else neutral. Do not add `|| isLiability` (or any `accountType` test) -- a credit card at a credit balance is not in the red, and the sign already carries the meaning. `gainLossColor` is the sibling for a *change* in value (green when up), not for a balance.

**A colour that means something comes from one place.** An amount is coloured by `balanceColor` or `gainLossColor`, which use green and red; never emerald, rose or another hue for the same meaning. A status pill is `Badge`. A warning is amber, not yellow.

## A header panel is `fixed` inside a transformed ancestor -- give it a height, never a bottom anchor

The sliding `AppHeader` always carries a `transform` (`useHideOnScroll`), which makes the header -- not the viewport -- the containing block for every `position: fixed` descendant. A panel mounted in the header (the notifications dropdown, `ActionHistoryPanel`) that anchors with `bottom-0`/`inset-0` is therefore capped at the header's own ~56px box: the full-screen notifications panel only *looked* full while rows overflowed it, and collapsed when empty. Size such a panel with an explicit height (`h-dvh` for the mobile full-screen treatment) and edge offsets that grow past the containing block; `NotificationList.test.tsx` pins the class shape.

## A menu anchored to a caret is portalled and clamped, never an `absolute` box

`EntitySwitcher` renders its menu through `createPortal` at a fixed position measured from the caret and clamped to the viewport (`placeMenu`, tested pure), the way `MultiSelect`, `CalendarPopover` and the portal `InfoTooltip` place theirs. The `absolute left-0 w-72` box it replaced was fine beside a page title at the left edge and wrong the first time the caret sat anywhere else: in the Transactions page's Account Info widget it followed a long account name off the right of a phone, and on a desktop the widget column is `overflow-hidden` and translated -- which clips an absolute child *and* makes the column the containing block of a fixed one (the header rule above, again). A popover that can be opened from inside a card, a column or a table cell goes through a portal with a viewport clamp, and on scroll and resize it **re-measures the anchor, never closes**: opening is itself a scroll and a resize (focusing the filter scrolls its container into view; a phone's keyboard shrinks the viewport), so the first cut, which closed on both as `MultiSelect` then did, flashed open and shut. Focus the filter with `preventScroll`, not `autoFocus`, and only for a mouse: on a touch device focus raises the keyboard over the list the reader opened the menu to see, so the filter waits to be tapped -- decided by `isTouchDevice`, never the viewport, per the rule above. `EntitySwitcher.test.tsx` holds the clamp, the portal, the flip, the menu surviving its own opening, and the keyboard staying down.

## A list with a text field follows its anchor and stays above the keyboard

`Combobox` and `MultiSelect` place their portalled list with `placeVisibleList`
and re-measure it with `followVisibleViewport`
(`components/ui/visible-list-placement.ts`), never with `window.innerHeight` and
a `resize` listener of their own. A phone's keyboard covers the page without
changing `innerHeight`; only `visualViewport` reports the part still visible.

A scroll or a resize moves the list and never closes it. Focusing a field is
what raises the keyboard, and iOS scrolls the page to do it, so a list that
closed on scroll closed as it opened. `MultiSelect` leaves its search box
unfocused on a touch device (`isTouchDevice`), so the keyboard comes up only when
the reader taps the box. A `Combobox` is portalled unless a call site passes
`usePortal={false}`: an `absolute` list cannot be placed clear of the keyboard.

`components/ui/visible-list-placement.test.ts`, `Combobox.test.tsx` and
`MultiSelect.test.tsx` cover the keyboard (`mockVisualViewport`, `test/visual-viewport.ts`),
the scroll, the resize and the pick that follows.

## A control is not offered when nothing can answer it -- and which question to ask depends on the control

Two hooks, because two different prerequisites. A control whose one possible outcome is "configure something first" is worse than an absent one: it costs a click to learn nothing.

- **A payee contact lookup asks `hooks/useContactLookupAvailable.ts`.** Google Places can answer that lookup as well as an AI provider, so the question is "can a lookup run", never "is there a model". Gated on the AI hook instead, the button disappears for a user who configured Places and no AI -- exactly the configuration the feature exists for. The surfaces are the payee form's and detail card's lookup buttons, the transaction page's quick-create confirmation, and the automatic-lookup toggle in Settings. The guard in `src/test/ui-conventions.test.ts` fails any file that reaches a lookup API and imports `useAiConfigured`.

  **A control the user is looking AT is disabled, not hidden.** The buttons on the payee form and detail card are withheld when nothing can answer, because their surface says nothing about why. The automatic-lookup toggle sits directly under the two source rows that cause the state, so switching the last source off makes it read off and disabled (with copy naming the repair) rather than vanish -- a control that disappears under the change you just made reads as a bug. It shows off without WRITING false: switching a source back on restores the setting the user chose.

  **The hook is read once on mount, so the one surface that changes the answer re-reads it.** `refresh()` exists for `PayeeLookupSection` alone: it writes the switches that decide `available`, and `payeeLookupApi.updateSettings` dropping the cache does nothing for a hook already holding its value. It is awaited inside the save, while the card is still in its saving state, so the toggle never renders live against a source that was just switched off. Re-deriving availability from the settings row on the client instead is the thing not to do -- the server's answer already folds in the spent cap and a key it cannot decrypt.
- **The assistant asks `hooks/useAiConfigured.ts`**, because a chat genuinely needs a model: the floating bubble and its own settings toggle.

**A preference outlives the provider that justified it.** `aiBubbleEnabled` stays true after the last provider is deleted, so the floating chat bubble gates on the provider as well as on the opt-in; without that it sits on every page and opens a chat that can only fail. Any future preference guarding provider-backed work inherits the same pair.

The hook answers `configured: false` until the status settles **and** for a status read that failed -- deliberately, because "we could not ask" is not "there is a provider", and it is also what keeps a control from flashing in and vanishing. Read the cached `aiApi.getStatus` through the hook rather than fetching status again: one request serves every mounted surface, and a provider added or removed in Settings drops that cache.

## A report toolbar wraps, and nothing in it sizes itself past the screen

A report's controls sit in one card above the figures, and on a phone that card
is about 311px wide (`px-4` on the page, `p-4` on the card, at 375px). Three
mistakes put a control off the right of it, and all three were reported by a
human reading the app on a phone rather than by a test:

- **A row that does not wrap.** `flex gap-2 items-center` holding a picker, a
  view switch and an export has no way to fold, so the last control leaves the
  card. Every toolbar row is `flex-wrap`, and a group that deserves its own line
  on a phone takes `w-full sm:w-auto` rather than relying on the wrap landing
  where you hoped.
- **`ml-auto` on a wrapped row.** Pushing the trailing group right is correct on
  one line and ragged on three: the group lands alone against the right edge
  under two left-aligned rows. Write it `sm:ml-auto`.
- **An intrinsic width no ancestor can shrink.** A flex item cannot go below its
  content's min-content width, so anything inside a control that refuses to wrap
  sets a floor for the whole toolbar. `MultiSelect`'s `sizeToLongestOption`
  sizer is the case: invisible `whitespace-nowrap` copies of the longest option
  labels give the trigger its width, and an uncapped copy made the *minimum*
  width of the Security Performance picker the longest security name -- wider
  than the screen. Each copy is capped with `max-w-[calc(100vw-12rem)]`, a
  definite length (a percentage would resolve against the width being computed
  and clamp nothing), and 12rem clears the widest page and card padding in the
  app. Below the cap the control is still as wide as its longest option; above
  it the trigger shrinks and the selected label truncates.

**A report setting held in component state is `useReportState`, not
`useState`.** A drill-down into Transactions offers a "Back to report" button
(`BackToReportButton`, issue #3061) only when the report navigated with
`useReportRouter`, whose `push` of a filtered `/transactions` URL marks the
drill-down and snapshots every mounted `useReportState` value; a report that
drills in with a bare `useRouter` gets no button. The mount the button or the
browser's Back causes reads each value back once (`store/reportReturnStore.ts`).
A `useState` setting comes back at its default.
The key is unique within the page (a component drawn more than once adds its
own id); a setting already in localStorage needs no second copy. Never read
`window.location` during a render to tell which report is mounting: mid
navigation it still holds the page being left.

**A report's toolbar is `ReportToolbar`, one order on every report** (issue
#3098, `components/reports/ReportToolbar.tsx`). The first row holds the scope
picker (`account`: the account picker, or where a report has none the one
picker choosing what it is about -- a budget, a loan, a security) at the left,
the date selector (`dateRange`: a `DateRangeSelector`, a month stepper, a year
or as-of field) immediately right of it, then the chart / table switch (`view`,
also calendar / list) and `ReportToolbarActions` (`actions`) at the right. Every
other control -- a grouping, a "By group" switch, a series or metric switch, a
toggle, a link -- is a child, and takes a second row of its own at the left;
with no date selector there is no second row and the children follow the scope
picker. A slot the report does not have is left out, never drawn empty. On a
phone the trailing group moves below the second row (`order-last`), so refresh
and export stay the last line of the card. `align="baseline"` keeps a custom
range's fields from moving the row (Portfolio Value); `align="end"` lines up
labelled fields. `ui-conventions.test.ts` fails a report rendering
`ReportToolbarActions` outside it; its short exception list names the layouts
that are not report toolbars.

**The refresh and export buttons are `ReportToolbarActions`, never laid out by
the report.** Pass it as the `actions` of `ReportToolbar` and give it
the handlers; it is a full-width row below every selector on a phone (two
equal halves when the report also refreshes prices) and the toolbar's trailing
group from `sm` up. Every report wrote that layout for itself once, and a dozen
wrote it wrong. `ui-conventions.test.ts` fails a report that renders
`ExportDropdown` or `RefreshPricesButton` itself -- exporting a single format
is not a reason to hand-roll a button, because the row takes CSV alone too.

What the shared row encodes, for the two places that still compose by hand:

- **The export's box is not always its button.** `ExportDropdown` draws three
  shapes from the handlers it is given: a dropdown for CSV and PDF together,
  and a single button for either alone (a custom investment report's rows
  export CSV and nothing else; its type refuses both handlers missing). The
  dropdown wraps its button in a `relative inline-block` box, the single-button
  forms are the box. So sizing the export for a phone (`w-full sm:w-auto`)
  means sizing the wrapper through `containerClassName` and the button through
  `className`; where the shape depends on state (a table view that gains a CSV
  export), pass both. A grid cell stretches that wrapper where a flex row would
  not, which is why the actions row is a grid. `whitespace-nowrap` on the
  button keeps the label on one line.
- **A button beside a field is the height of the field.** A `py-1.5` button
  against a `py-2` picker reads as a mistake. Put the row in `items-stretch`
  (or give the export's box `self-stretch`) and pass `h-full`; where the field
  carries a label above it, reserve the label's own space over the button with
  `LabelSpacer` (`components/ui/LabelSpacer.tsx`) so what stretches is exactly
  the input's height, and hide that spacer below `sm`, where the button has no
  field beside it. Never match the padding by hand -- the figure drifts the
  next time either control's type scale changes. A `DateRangeSelector` in such
  a row takes `fillRowHeight`, which makes its presets flex items of the row so
  they stretch with everything else (the Cash Flow Sankey toolbar).

**A report's date range is `useReportPeriod` handing `periodNav` to
`DateRangeSelector`**, never `useDateRange`: a report's presets are calendar
periods the chevrons step back and forward, captioned between them, and the
rolling windows `useDateRange` resolves belong to the dashboard widgets
(`docs/specs/report-period-navigation.md`). The preset lists are the
`REPORT_RANGES_*` constants in `lib/report-period.ts`. A report whose period
reaches a portfolio figure asks for it through `useReportPeriodPortfolioWindow`.
`components/reports/report-period.guard.test.ts` fails a report on the rolling
hook or a selector without a stepper.

`ChartLegend` is the same trade-off answered per caller: it is one column on a
phone by default, and `phoneColumns={2}` halves the scroll for a legend of short
names (the spending-by-category legend). A name that has to truncate at half
width loses its end silently, so check the longest one before asking for two.

## A control alone on a phone line fills it

On a phone a list page's toolbar wraps: the search takes the first line and
each filter after it lands on a line of its own. A control that keeps its
desktop width there leaves most of its line empty and reads as left-aligned
debris, so **whatever ends up alone on a line below `sm` is `w-full sm:w-auto`**:
the search input, a `Select`, a filter's segmented control (Payees, Categories,
Securities, Currencies, Warranties, Insights) and a disclosure button standing
alone under a list (Payroll Deductions' "Show year-to-date" and "Show previous
periods").

- **A segmented control in a list toolbar is `SEGMENTED_TOOLBAR_GROUP_CLASS`
  with `toolbarSegmentClass`** (`components/ui/segmented-control.ts`), not
  `w-full` appended to `SEGMENTED_GROUP_CLASS` at the call site. The pill alone
  stretching leaves its segments bunched at the left of a wide grey bar; the
  segments `grow` to share the line and stop growing from `sm` up, where the
  pill is its own width again. The pill is a flex item of the toolbar's
  `flex-wrap` row, which is what lets `w-full` take the line.
- **Not a control that shares its line.** The plain `SEGMENTED_GROUP_CLASS`
  stays for a switch beside other controls on one row (the Investments toolbar's
  view switches, a report's view toggle, a dialog's mode switch): stretching it
  there pushes its neighbour onto a new line.

## A `<details>` disclosure is controlled, because jsdom half-implements it

`<details>`/`<summary>` is the disclosure this codebase uses (`PushDiagnostics`, and the foldable Browser push block beside it): native keyboard operation, and the expanded state announced without an `aria-expanded` of our own. But React does not manage `open` the way it manages an input's `value` -- it writes the attribute and stops -- so a component that renders anything off "is this open" must hold that in state, pass `open={state}`, and move it itself. **`onToggle` cannot be the only mover**: jsdom flips `open` on a summary click and fires no `toggle` event at all, so the behaviour is untestable through it and a browser that misses the event leaves the summary describing the wrong state. Handle the summary's `onClick`, `preventDefault()` to cancel the element's own activation behaviour, and toggle state there (Enter and Space on a focused summary dispatch a click, so the keyboard comes with it); keep `onToggle` wired for the toggles no click produces, such as Chrome expanding a `<details>` to reveal a find-in-page match.

**What a collapsed summary stands in for is not the same text the open block shows.** It replaces the block, so it answers the question the block would have -- Browser push collapses to how many devices can be *delivered to*, retired rows named separately rather than summed in, and "Device list unavailable" where the read failed, never the `0` an empty `devices` array would give (the failed-lookup rule, one more time). And a block whose whole content is one sentence explaining why a feature is unavailable does not get a disclosure: hiding the reason behind a click is worse than not folding.

**Which Settings sections are folded is remembered by one store, `settingsSectionStore`** (`monize-settings-sections`), read through `useSettingsSectionCollapsed(section)`. Browser-local for the reason row density is: whether a panel is worth its height is a fact about the screen in front of the reader, not about the account. The store is the density store's lesson applied before it can be relearned -- a second foldable section adds a member to `SettingsSectionId` and a default to `SETTINGS_SECTION_DEFAULT_COLLAPSED` (a `Record` over the union, so the compiler asks for that default), never a second store and never a second line in `persisted-storage.guard.test.ts`. Every default is `false` and that is the rule, not today's coincidence: a section that folds itself before the reader asked has to be found before it can be read. A stored value that is not a boolean, and a key naming a section that no longer exists, both fall back to the default rather than hiding a panel behind a corrupted entry.

**A persisted fold outlives a test, so a suite that drives one resets the store.** `setup.ts` clears `localStorage` between tests and cannot reach a store that has already read it, so the first test to collapse a section leaves it collapsed for the rest of the file -- reset it in `beforeEach`, where nothing is mounted and the write needs no `act()`. And assert the fold on `details.open`, not on the content having gone: jsdom applies no user-agent stylesheet, so the children stay in the document whatever `open` says, and "the button is not there" would pass in a browser and fail here for a reason that is nothing to do with the component.

## A settings screen has one save contract, and it is save-on-change

`PreferencesSection` had two: language, theme and colour theme persisted the
moment they changed (each selector owns its own write, because each has work to
do beyond it), and the other thirteen controls waited for a "Save Preferences"
button -- with nothing on screen saying which a given control followed, so a
change made and navigated away from was silently lost. Every field now writes as
it changes, through `useSavedPreference` (`hooks/useSavedPreference.ts`) and the
one `commitPreference` the section owns: optimistic local state, the PATCH, and
on failure a revert to the value THAT change replaced plus an error toast --
the same shape the notification toggles already used.

Three properties the hook carries, each with a test:

- **The patch is the one field that changed**, never a resend of everything the
  screen holds. The bulk payload had the opposite failure mode: a field left out
  of it was reset the next time anything else was saved.
- **A control re-emitting the value it already holds writes nothing.** A request
  per non-edit is a toast per non-edit.
- **The revert closes over the value of its own change**, so two changes in
  flight cannot restore each other's.

Do not reintroduce a Save button beside auto-saving controls. Where a field
genuinely needs one -- a multi-part form that is invalid mid-edit -- the whole
screen takes that contract, not one control on it.

## A password field declares what may be autofilled into it

Every `<Input type="password">` carries an `autoComplete`: `current-password` when it really is this account's password, `new-password` when one is being set here, `off` when it is not a credential of this site at all. Omitting it is not neutral -- a password manager fills a bare box with the saved credential, and the form submits it as typed: the AI provider's API key field silently replaced the stored key ("Saved" on screen, provider dead, row shows `****` either way), and the backup export password is the same shape and worse. `ui-conventions.test.ts` fails on a password input with no `autoComplete`, and on a value outside those three.

## A view that graduates to its own page -- delete the modal, do not flag it

Remove the modal mode instead of keeping it behind a prop: an `onClose?` nobody passes and an `embedded` flag whose only caller always sets it leave every `!embedded` branch compiling, tested and unreachable, still fetching data they no longer show. Delete the props, those branches, the orphaned catalog strings in every locale, and whatever in a shared component only that modal used.

## Copy -- `--` is comment style, never UI text

The repo writes `--` in code comments, and the habit leaks into catalog strings, where it renders literally. In copy use an em dash, or recast the sentence. `messages.punctuation.test.ts` fails the build on a new one (shrink-only baseline for existing). The same applies to anything else that is punctuation rather than words: compose it in the catalog, not in JSX -- `"{units} ({share})"` is one string a translator can reorder; `{value}{' ('}{share}{')'}` is three fragments they cannot reach.

## A transfer's direction comes from the row's own amount -- `transferDirection`

Money leaving an account went **to** the counterpart; money arriving came **from** it. The two legs of one transfer are labelled differently and both are right, and a split line pointing at another account is asked with *its* own amount, not the parent's. `transferDirection` (`lib/transfer-label.ts`) is the only place that decision is made; `transferCsvLabel` is the export's rendering, and the register renders the same decision as its arrow chip. A `ui-conventions.test.ts` guard fails on a new `? 'to' : 'from'` outside the helper.

Coerce before comparing: `'-67.9900' < 0` is false, and a decimal string is what the API sends.

## A transaction's payee display is `usePayeeDisplay`, never a bare `payeeName` read

A transfer created with a blank payee is PERSISTED blank (issue #1214); migration 161 blanked the legacy-stamped rows. The label is resolved at render time: `usePayeeDisplay()` (`hooks/usePayeeDisplay.ts`) returns the stored payee when there is one, otherwise for a transfer leg the localized `common.transferPayee` string built from `linkedTransaction.account.name` -- the counterpart's CURRENT name, so renames and language switches reach every historical row. A surface reading `tx.payeeName || tx.payee?.name` directly shows those transfers as unnamed. English CSV exports use `transferPayeeCsvLabel` (`lib/transfer-label.ts`), byte-identical twin of the backend's `transferPayeeLabel`.

## A description is plain text that RENDERS as a link -- `LinkifiedText`

A transaction's description is where a ticket, receipt or order page ends up, so
the address in it is clickable. What makes that safe is that nothing about the
storage changed: the field is still plain text, `@SanitizeHtml()` still strips
`<` and `>` on write, and `dangerouslySetInnerHTML` still appears **nowhere** in
this tree. `linkifySegments` (`lib/linkify.ts`) splits the stored string into
prose and addresses, and `LinkifiedText` (`components/ui/LinkifiedText.tsx`)
draws the anchors -- around text it hands back verbatim. An `href` is only ever
built through `toSafeExternalUrl`, and only from an explicit `http`/`https`
scheme -- a bare `www.example.com` stays text, because a guessed host is a link
to somewhere the writer did not name.

**A label has to be honest to a reader, not only to `===`.** Three properties
carry that, and each is a test rather than prose: the segments concatenate back
to the input exactly; the label and the `href` are one string, because
`NoteLink` takes no children and so has no second value to disagree; and that
string contains no character that changes how it renders. The third is the one
that was missing. `https://evil.test/<U+202E>moc.knab//:sptth` READS as
`https://evil.test/https://bank.com` and navigates to `evil.test` -- label and
`href` equal as strings, different on screen -- and `@SanitizeHtml()` strips
none of it, since its job is `<` and `>`. So an address ENDS at the first bidi
control, zero-width or C0/C1 character (`INVISIBLE_CHARS` in `lib/linkify.ts`;
none is legitimate in an RFC 3986 address, and the remainder stays in the prose
where it can mislead nobody about where a click goes), and the anchor carries
`dir="ltr"` with `unicode-bidi: isolate` so an override elsewhere in the note --
or an RTL locale around it -- cannot reorder the label either. A homograph host
(Cyrillic `a` in `bank.com`) is deliberately NOT claimed: that is the browser's
punycode job, and asserting it here would be a worse promise than the one this
replaced.

This matters more than it looks: a description is visible to joint owners and
delegates, so the field is a cross-tenant surface. Storing markup there and
rendering it would be stored XSS with an audience.

**An anchor in the register is a control inside a clickable row**, so it stops
the event the way the favourite star and `RowActions` do -- `click`, `mousedown`,
`touchstart` and `contextmenu`, or a tap opens the ticket page *and* the edit
modal behind it. Stopping no more than that keeps the rest of the cell opening
the transaction, which is the dead-area mistake the row-click rule warns about.

**A note being EDITED gets the same affordance a different way.** A `<textarea>`
renders no elements, so the address in a draft cannot be anchored in place --
before this, reaching a link meant saving, finding the row in the register and
clicking it there. `NoteLinks` (same file) lists the addresses beneath the field
instead, live as the text is typed, and renders nothing when there are none.
It shares `LinkifiedText`'s single `NoteLink` anchor, so `target`, `rel` and the
event-stopping cannot drift between reading a note and writing one; the guard
fails a second `<a>` in that file. Its label is the address for the same reason
as everywhere else -- there is no `children` to pass.

**Which surfaces linkify is a decision recorded in both directions.**
`src/test/linkified-description.guard.test.ts` names the four that draw links in
place (the register row and the three report tables) and every other place a
`.description` or `.memo` reaches the screen as text, each with the reason it
stays inert -- a different entity's field, a row not saved yet, or text inside a
`<button>`. It does the same for the note editors: the two that make up the
New/Edit Transaction modal offer `NoteLinks` (both, because the modal swaps the
plain description for `SplitTransactionFields` in split mode, and covering one
leaves the link unreachable for half the transactions a user creates), and the
other six say why they do not. The two lists must between them account for every
form the length guard names, so a new note field cannot ship with no way to
reach the address in it.

## An email's HTML is drawn in `EmailHtmlFrame`, never injected

The receipts dialog shows the mail's own HTML (`bodyHtml`, detail only) in
`EmailHtmlFrame` (`components/email-receipts/EmailHtmlFrame.tsx`), chosen with
the Text view by `EmailBodyView`. The frame is an `<iframe sandbox="">` (no
scripts, no same-origin, no forms, no popups) whose `srcDoc` starts with a CSP
meta (`default-src 'none'`, inline styles and `data:` images only, so remote images, fonts and
frames are not loaded) and `<base target="_blank">`; the dialog says "Remote
images are not loaded." `dangerouslySetInnerHTML` stays out of this tree. A
stored `body_text` that is really HTML is drawn the same way (`looksLikeHtml`). The dialog's third view, "Lines" (`EmailLinesView`), shows the numbered lines a parser matches against, per source, as plain text: the server derives them from the HTML (`lines` on the detail), and the page never parses the HTML itself.

**The one exception is the profile editor's preview, `EmailPreviewFrame`.** It shows the same HTML with what each pattern reads marked in it (`ParserLivePreview`), and its frame is `sandbox="allow-same-origin"` and nothing more, so the editor can scroll the frame to the focused field's mark and swap the focus rules without reloading the email. With no `allow-scripts` the email cannot use the shared origin; the same CSP meta still refuses every remote load. The marks are drawn by `markEmailHtml` (`lib/email-html-marks.ts`), which parses the HTML with `DOMParser` (an inert document), finds each parser line in its folded text, wraps what a mark covers in `<mark data-mz-*>` elements and serializes the document for `srcDoc`; it never writes markup into this page. It also drops every `<template>` of the email first (its contents are out of reach of a query, and the frame's parser turns a `shadowrootmode` template into a live shadow root), then every `<meta http-equiv>`, every `target` on its links, areas and forms, and its own `<base>`: in a same-origin frame a `refresh`, or a click on a `target="_self"` link, to one of the app's own addresses would load it with the reader's cookies, which the opaque-origin frame never sends. Without a target, the frame's `<base target="_blank">` applies and the sandbox opens no popup. An SVG or MathML link ignores that base and opens in its own frame, and a `<set>` or `<animate>` can write an address back without any script, so no non-HTML `<a>` is left (its contents stay, unwrapped), animations aimed at an `href` are removed, and every non-HTML element loses its `href` and `xlink:href`. HTML does not survive parse and serialize unchanged (markup one parse sees as text can be an element in the next), so the cleaning repeats on its own serialization until a re-parse finds nothing to remove, the marked result is re-parsed and checked once more, and an email that does not hold still is shown as its lines in plain text. `EmailHtmlFrame.test.tsx` holds that `EmailHtmlFrame` keeps `sandbox=""`, that `EmailPreviewFrame` is the only other frame and carries exactly `allow-same-origin`, and that no file of the tree or the marker grants `allow-scripts`, forms, popups or navigation. Adding a token to either frame is a new security decision, not a fix.

## Nothing interactive goes inside a `<button>` or an `<a>`

The parser closes the outer element at the inner tag, so the click target ends where the nested control begins and the server's HTML stops matching React's -- a hydration mismatch. Fix it at the call site by making the two **siblings**: a wrapper carrying the border and hover, with the navigation button and the nested control side by side. Do not demote the inner control to a focusable `<span>` -- its implicit role is generic, screen readers drop its `aria-label`, and the result is a tab stop announcing nothing. `ui-conventions.test.ts` scans for this; changing a shared component's trigger element is a change to every call site, and the guard tells you which.

A link that looks like a button -- a back or cancel link -- is a `Link` styled with `buttonClassName(...)` (`components/ui/Button.tsx`), never `<Link><Button>`.

## An icon is a heroicon from the outline set

Icons come from `@heroicons/react/24/outline`. The `24/solid` set is only for a filled state, such as the favourite star in `SecurityDetailHeader.tsx`. Never an inline `<svg>` that copies a heroicon path.

Size: `h-4 w-4` in a button or a row (`h-3.5 w-3.5` in a dense row, as `RowActions` does), `h-5 w-5` in a header. The icon sits to the left of its text, and the gap is the container's (`inline-flex items-center gap-1`), not `mr-*` on the icon.

## Figures are tabular app-wide

`body { font-variant-numeric: tabular-nums }` in `app/globals.css` already makes every digit fixed-width, so do not add `tabular-nums` to a cell. Amount, rate and quantity columns are `text-right`. The class survives on existing elements, and two tests pin it (`ColumnChooserMenu.test.tsx` on the hidden-column count, `TransactionsCalendarView.test.tsx` on a calendar chip's amount); a change that removes a redundant class updates the assertion that pins it rather than leaving a test that checks for a no-op.

## `title` is not an information channel

A `title` attribute shows only on a mouse hover, so a phone, a keyboard and most screen readers never get it. An icon-only button has an `aria-label`. Information a user needs (a full amount, what a rate means, a warning) is visible or in an `InfoTooltip`. The one use left for `title` is repeating text the screen already shows in full elsewhere or has cut short (below).

**A truncated name carries its full text.** Put `title` with the full name on the element that is cut, and on a phone wrap (`break-words`) or clamp (`line-clamp-2`) rather than cutting to one line with `truncate`, as `SecurityList.tsx` does.

## A date a person reads goes through `useDateFormat()`

Format a date with `useDateFormat()` (`useChartDateFormat` on a chart axis) and a relative time ("3 hours ago") with `useRelativeTime()`. Never `toLocaleDateString`, `toLocaleString`, `Intl.DateTimeFormat` or a date-fns `format` with a fixed English pattern: each ignores the user's date format preference (`forms-and-formatting.md`).

## Bank Sync provider default

The Bank Sync settings page defaults to SimpleFIN when at least one active connection has an account linked to an open Monize account and every such connection uses SimpleFIN. Pending, expired, revoked, failed, unlinked and closed-account-only connections do not decide the default. Automatic sync selects the cadence and is not an enablement test. Empty, loading and failed reads retain Enable Banking; a manual provider selection wins over subsequent reads for the current visit. Regression coverage is in `frontend/src/app/settings/bank-sync/page.test.tsx`.

## Shared-expense forms and stacked dialogs

`components/shared-expenses/useSharedEntryPreview.ts` requests a server preview
after a typing pause. Save reads only the response whose group, entry and draft
key match the current inputs; preview failures retain the same key and expose
retry. Keep the accepted fingerprint on a failed save so a lost response can be
retried with the original command. The entry-editor tests exercise both response
orders and the save retry. The split editor offers remainder helpers only for
a positive remainder and keeps extras behind an explicit disclosure.

The entry, split and private-booking forms use `Modal` with `fixedHeight` and
`fullScreenOnPhone` so the title and footer stay visible while their body scrolls.
The browser journeys assert that the title and acceptance action remain in the
viewport after scrolling to the proposal on desktop and a 360px phone.

A repeated money field uses a `useId()` identity, not its translated label:
`components/shared-expenses/SharedPrimitives.tsx` supplies one to `CurrencyInput`.
Several payments can have the same caption while their labels still target their
own fields. `components/shared-expenses/SharedBooking.test.tsx` exercises the
separate payment parts.

`Modal` owns its history entry through effect replay. Its unmount cleanup waits
for a microtask and checks the mounted lifetime token before calling
`history.back()`, so React Strict Mode does not consume the page behind a new
modal. Nested review leaves the parent modal open until the review finishes.
`components/ui/Modal.test.tsx` covers the replay; the shared-expense Playwright
journeys cover cancelling a document-created entry and retrying staged uploads.

Shared entry attachments stay in the expense form through `useSharedEntrySave`.
Save closes after the entry and selected uploads succeed. A partial failure keeps
the saved entry and failed file operation IDs, so Retry does not write a second
expense. `components/shared-expenses/useSharedEntrySave.test.tsx` covers lost
responses and partial uploads.
The group-only delivery offers no personal booking controls; compatibility reads
and unlink remain in `SharedPrivateFinances`.

A picker over a link candidate endpoint is `SharedLinkTransactionDialog`: the
server filters, orders and pages, and the dialog never does any of it again, or a
page would come back short while a later one holds matches. It shows the dates the
server answered with, names them when nothing matches and offers a wider period,
and walks pages by the offsets the server returned. A failed read is an error with
a retry. `components/shared-expenses/SharedLinkTransactionDialog.test.tsx` holds
each of these.

A transaction created from a shared entry is the ordinary `TransactionForm` with a
`draft` from `sharedEntryDraft` (`lib/shared-entry-transaction.ts`). The draft's
amount is the reader's own signed amount as the server answered it, never the
entry's total, and its `sharedEntryId` makes the server link the two in the same
save. Leaving the entry's dialog for the register goes through
`afterModalHistoryPop`, or the closing dialog's history entry undoes it.

Shared overview and entry rows use `SharedGroupTable` and `SharedEntryTable`,
with `Th`/`Td`, `CellLabel` with `CAPTION_CLASS`, CSS-wrapped phone rows and
`useLongPress` plus `activateOnKey` and `INTERACTIVE_ROW_FOCUS_CLASS` from
`components/ui/interactive-row.ts`. `FilterPanelHeader` is the Accounts list's; filter state and
request keys stay in each page. `components/shared-expenses/SharedTables.test.tsx` holds stale-row refusal
and collapsed-filter state. Money uses the square `CurrencyPickerButton` beside
`CurrencyInput` through `SharedMoneyInput`; dependent portions have a bound currency.
