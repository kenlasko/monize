# Frontend: screens and dialogs

How a list page, a register, a detail page, a report, a settings screen and a dialog are put together, so a new feature looks like the screens users already know. Read this before adding a page, a dialog or a toolbar. `ui-conventions.md` says which component to use for a single control; this document says how the controls are arranged and how they are worded.

Paths beginning with `src/` or `scripts/`, and layer configuration filenames, are relative to `frontend/`; other source paths (including `test/...`) are relative to `frontend/src/`. Explicit repository prefixes are preserved.

## Copy the established screen, never the most recent one

The reference screens are the ones users spend their time on: **Transactions, Investments, Securities, Currencies, Accounts** and the New/Edit Transaction dialog. Before building a screen, open the reference screen of the same kind and put the two side by side.

Do not take the pattern from the most recently merged feature. A recent screen is not yet reviewed against the rest of the app, and an agent that searches recent commits for "how this repo does it" spreads its drift to the next feature. This rule came from PR #1890: the shared-expenses screens copied the `Modal` header and the AI-review/email-receipt layouts, which had themselves drifted from the reference screens. If a recent screen and a reference screen disagree, the reference screen wins, and the recent screen is a defect to report.

**Where a reference screen and a rule in this document disagree, the rule wins.** Each such gap was decided one by one (issue #1914) and is listed under [Known debt](#known-debt) at the end. Do not copy a listed gap into a new screen, and do not cite the reference screen to justify it; fix it when you are already in that file, or leave it to its tracking issue.

Rules that describe the majority of today's code bind new and changed code. Where the minority has not been converted yet, that is debt too, not a second accepted pattern.

## A public page has no app frame

A page reachable without a session is listed once, in `PUBLIC_PATHS` (`frontend/src/lib/public-paths.ts`), and draws its own screen with `AuthShell`; `SwipeShell` reads that list, so a public page never gets the header, tab bar or assistant. Do not give `SwipeShell` a list of its own: the frame's widgets ask for the signed-in user's data, the 401 fails its refresh and sends the visitor to `/login`, and a hand-kept copy that missed `/emergency-access/claim` left no emergency contact able to claim access. Its only additions are the signed-in steps of the sign-in flow (`/setup-2fa`, `/change-password`); `SwipeShell.test.tsx` checks every public path.

## A dialog looks like New Transaction

| Do | Do not |
|---|---|
| Large bold title (`text-2xl font-bold`) at the top of the content padding | A small title in a header strip |
| Close with Cancel / Close in the button row, Escape and backdrop | An X button in the corner as well as Cancel |
| Spacing between header, body and buttons | A full-width line under the header or above the buttons |
| A divider, when one is needed (under form tabs), inside the content padding | A divider that runs edge to edge of the panel |
| Explanation in an `InfoTooltip` beside the label or title | A paragraph under the title or above the buttons that every user must read again on each open |
| One primary button: the action that saves or confirms | A second primary button (a link to another page styled as primary) |

**The title goes through `Modal`'s `title` prop**, which wires `aria-labelledby`, so the dialog has an accessible name. `Modal` draws that title as the New Transaction heading above: no `border-b` strip, no close button beside it, and no `border-t` strip around `footer`. Its `description` is an `InfoTooltip` beside the title, never a paragraph under it. With `padding="none"` the heading sits inside the padding the caller gives the panel through `className`; with `padding="md"` or `fixedHeight`, `Modal` pads it. A padded `footer` has space below it only, the body's own padding supplying the space above; where the body instead runs to the footer with its own background (the attachment preview pane), pass `footerTopPadding` so the buttons are centred in the bar. Because there is no X, every titled dialog draws its own Cancel or Close in every state, a loading or error state included. A dialog that draws its own `h2` instead of passing `title` has no name and is a defect, whatever it looks like.

**Layout of a form dialog** (the New Transaction dialog in `app/transactions/page.tsx` and `TransactionForm.tsx`):

- **Panel.** `Modal` keeps `padding="none"`; the panel's `p-6` comes through `className`. The title is `mb-4` above the form, and the form body is `space-y-4`. A form dialog has one size wherever it opens: a host of `TransactionForm` spreads `transactionModalProps` (`components/transactions/transaction-modal.ts`), of `InvestmentTransactionForm` `investmentTransactionModalProps(needsConversion)` (`components/investments/investment-transaction-modal.ts`, fed by the form's `onConversionStateChange`), and of `SecurityForm` `securityFormModalProps` (`components/securities/security-form-modal.ts`), and passes no `maxWidth` or `className` of its own (`components/form-modal-size.guard.test.ts`). A form drawn in the page instead of a dialog is a reviewed exception, one host at a time, in the guard's `DOCKED_HOSTS`, and that page still opens the same form in a dialog of the shared size wherever it does not dock: the Transactions page is the one host, for the MS Money style's docked transaction form and its inline entry line in the register, one `<TransactionForm>` element drawn in all three places (`docs/specs/money-transaction-entry.md`). It also opens at its full height: a host that loads `TransactionForm` with `next/dynamic` passes `loading: TransactionFormPlaceholder` (`components/transactions/TransactionFormPlaceholder.tsx`, the form's rows as skeletons), never a bare `{ ssr: false }` that draws the dialog as a title bar until the chunk arrives (`components/transactions/transaction-form-placeholder.guard.test.ts`). Quick Add's dialog owns its `Modal`, so its host passes `loading: QuickAddDialogPlaceholder` (`components/transactions/quick-add/QuickAddDialogPlaceholder.tsx`, the same `Modal` over the empty dialog's rows), held by the same guard. A picker holds its height while it has nothing to show: `IconSelect` draws a non-breaking space in place of a missing label.
- **A short dialog that opens with its text field focused** passes `anchorTopOnPhone`, so on a phone it sits at the top of the screen, clear of the on-screen keyboard, and stays centred from `sm` up. Quick Add and its placeholder both pass it, or the dialog would jump when its chunk arrives.
- **Fields.** One column on a phone, two or three from `md:` (`grid grid-cols-1 md:grid-cols-2 gap-4`). The panel grows with its content up to the viewport less the backdrop's inset (`max-h-[calc(100dvh-2rem)]`, set by `Modal`; never a smaller `vh` fraction) and only then scrolls as a whole; no inner scroll box.
- **Unused sections on a phone.** `TransactionFormSections` (`components/transactions/TransactionFormSections.tsx`) draws the transaction form's Tags, Status, Attachments, Warranties and Shared Expense. Below `sm` the sections not in use sit under a **More** line, closed until it is tapped (issue #3271): on a new entry Status, Attachments and Warranties, on a saved row whichever hold nothing, where a count the row does not carry is unknown and keeps its section in view (Reconcile's rows carry none), and a file saved to the open row calls the host's `onDeliveriesChanged`, so the count is right the next time it opens. Which ones is settled when the form opens, so a section never moves while it is being filled in, and a running tour starts them open because its steps point at them. A folded section is hidden, never unmounted, and all of them are keyed children of one array: turning a phone sideways crosses the breakpoint, and a remount there would drop an open document scan. A new section of the form is added there and to `unusedSections`.
- **Button row.** `FormActions`: right-aligned, `pt-4` above it, not sticky. Cancel (`outline`, disabled while submitting) first, the primary last. A secondary save mode uses `SplitSubmitButton`, as New Transaction does, with the plain create first and "... & New" second; do not add a separate button or flow for it. A row with a secondary action (Quick Add's Full Form) passes `fillOnPhone`, so on a phone Cancel and the secondary share a line and the submit, with its option menu, spans the one below.
- **Open and close.** A form dialog uses `useFormModal` (`pushHistory` + `onBeforeClose`) and renders `UnsavedChangesDialog` beside the `Modal`; the form takes `onDirtyChange` and `submitRef`.
- **A warning before a save** is `ConfirmDialog variant="warning"`, as `TransactionForm.tsx` does before saving a change to a reconciled transaction.
- **A destructive action inside a form section** ("Cancel split") is red text in that section's header row, never a danger or primary button.
- **A toggle pair is the segmented control.** `variant="primary"` is never the selected state of two buttons that switch between options.

### A confirmation is its own kind of dialog

`ConfirmDialog` and `UnsavedChangesDialog` are the one exemption from the table above. A confirmation keeps its coloured icon, a smaller title and one paragraph that asks the question: the paragraph is the question, not help text, so "no paragraph under the title" does not apply. Everything else does:

- **Title**: a Title Case phrase naming the action ("Delete Transaction") or, where the user is choosing between actions, the situation ("Unsaved Changes"). Not a question. The question goes in the body ("Delete this transaction? This cannot be undone.").
- **Buttons**: `<Button variant="outline">` for Cancel, then `<Button variant="danger">` for a destructive confirm or `variant="primary"` otherwise. Never a raw `<button>` with hand-written colour classes.
- **Every delete or remove asks first with `ConfirmDialog`**, never `window.confirm`. An irreversible account-level action (delete the account, restore a backup, disable two-factor sign-in) uses the inline typed or password confirm of `DangerZoneSection.tsx` instead.

## Field labels

- **Title Case nouns**, as in the rest of the app: "Account Name", "Funds From (optional)", "Price per Share".
  - Articles, conjunctions and prepositions of **three letters or fewer** stay lower case: "a", "an", "the", "and", "or", "of", "per", "by", "to", "in", "on", "for". A preposition of four letters or more is capitalised: "From", "With", "Into", "Over".
  - A word that belongs to the verb (a phrasal particle) is capitalised whatever its length: "Group By", "Sort By", "Set Up".
  - The first and last word are always capitalised ("Share a Private Document", not "Share A Private Document").
- **A label names the field; it is not a question.** "Description", not "What was it for?".
- **No trailing colon.** "Amount", not "Amount:".
- **Optional fields** end with "(optional)". **Required fields have no marker**: neither "*" nor "(required)".
- **The amount's currency is shown once**, by the `CurrencyInput` symbol; do not repeat it as "({currency})" in the label.
- **A field whose meaning is not obvious gets an `InfoTooltip`.** Test it with a real case: "I am on holiday in Germany. Do I pick PLN or EUR?" If the label alone does not answer that, rename the field ("Settlement Currency") or add the tooltip.

Today about a third of the app's field labels are sentence case, in whole feature areas rather than scattered. They are debt to be converted area by area (see [Known debt](#known-debt)); a new or edited label is Title Case even when its neighbours are not yet.

## Wording

- **Button text is Title Case**, by the same rule as field labels: "Add Shares", "New Transaction", "New Rule", "Try Again".
- **Save**: a plain save button reads "Save" for a new record and "Save Changes" for an edit. Not "Update", not "Save changes". A form whose primary is a `SplitSubmitButton` names the action and the record instead, as New Transaction does: "Create Transaction", then "Create Transaction & New", and "Update Transaction" on an edit.
- **Retry** is "Try Again", never "Retry".
- **A placeholder example** is "e.g. 12.50", not "e.g., 12.50".
- **An ellipsis is three full stops** ("..."), as the app writes it: "Search by symbol or name...". Not the single character.
- **A failure message** starts "Failed to ..." and has no closing period: "Failed to load currencies".
- **`--` is never UI text** (`ui-conventions.md`, "Copy").

## Money entry

The currency of an amount is chosen with `CurrencyPickerButton` beside the amount field, as in New Transaction. Do not add a separate Currency select next to the amount. The amount field shows the currency symbol from `CurrencyInput` (`zł 400.00`); do not show the ISO code as a prefix.

## A list page looks like Currencies and Securities

The page is `<main className="px-(--page-gutter) pt-6 pb-8">` at full width (a settings page adds `max-w-4xl mx-auto`). `--page-gutter` (`globals.css`: 4px on a phone, 6px from `sm`, 12px from `lg`) is the one left and right margin of every page, the app header and the pinned bar; never write a literal `px-*` there, and a row that bleeds to the screen edge cancels it with `-mx-(--page-gutter)` (`src/test/page-gutter.guard.test.ts`). Top to bottom:

1. **`PageHeader`**: title, help icon (every list page passes `help`, a `DOCS_LINKS` key), one-line subtitle. The actions on the right: secondary actions (Refresh, Refresh Rates) as bordered buttons, then the one primary "New ..." button last. On Accounts, Transactions, Bills, Investments, Reports and Budgets that button is `PageHeader`'s `primaryAction`, which is not drawn below `xl`: the mobile tab bar's **+** runs the same handler there, registered with `useMobileAddAction(label, run, { tourAnchor })` (or `useMobileAddChoices` when the header button is a menu, so the **+** asks which kind, as Investments and Reports do). The `tourAnchor` is the header button's own, so a tour step pointing at "New ..." lands on the **+** on a phone; `findTourAnchor` prefers whichever copy is drawn. On Transactions the **+** opens Quick Add or New Transaction by `mobileAddOpens` and carries the anchor of the header button it stands in for (`quickAddButton` or `transactionsNewButton`); while a tour runs it opens New Transaction, unless the tour sets `plusOpensQuickAdd`, as the Quick Add tour does.
2. **Summary row**: `SummaryCard`s with an icon each (`SummaryIcons`), laid out by `SummaryCardGrid` / `summaryGridClass`, the grid the detail pages use, so the gap is the same everywhere. Do not use a free-form card with a `<dl>` inside, and do not write a grid gap of your own. Where a phone needs the space for the list (Accounts), the row folds behind `CollapsibleSummary`, its state remembered in this browser with `useLocalStorage`.
3. **Toolbar row**: the search field first, then the filter segments (the one deliberate exception is the Accounts list, which the maintainer asked to order status, then account type, then search; issue #2253), wrapping on a phone (`flex flex-wrap`, `w-full sm:w-auto`, `sm:ml-auto`; see `ui-conventions.md`). A `flex-col sm:flex-row` row without `flex-wrap` does not wrap between the two.
4. **The list**, in `${CARD_CLASS} overflow-hidden`. While it loads, `<LoadingSpinner text>` renders inside that card; an empty list renders `EmptyState` from inside the list component, not from the page.
5. **Below the list**: `ListBottomPager` with its `totalLabel` ("9 currencies"), which also carries `Pagination` when the list pages. Not a free-standing centred "N items" line.

### The table

- **A table, not cards** (`CurrencyList`, `SecurityList` are the models for everything except their header cells). Cards in a grid are for a dashboard, not for a list of records the user scans, sorts and compares.
- **Header cells are `Th` / `TH_CLASS`** (`components/ui/Table.tsx`), never a hand-copied class string or a local `HEADER_CLASS`.
- **A sortable header** carries `aria-sort` and is reached and activated from the keyboard. In a list it is a `<th aria-sort>` in `TH_CLASS` holding a `<button>` with `SortIcon`. Report tables keep `SortableHeader`, which makes the `<th>` itself focusable (`tabIndex={0}`, Enter and Space through `onKeyDown`) and stays off `TH_CLASS` (`ui-conventions.md`, "table chrome"). A `<th onClick>` with neither is not reachable from the keyboard.
- **Sort is remembered**: `useLocalStorage('monize-<list>-sort-field')` and `'monize-<list>-sort-dir'`. A sort, filter or search change resets to page 1. A status filter starts at `'active'`.
- **A clickable row** goes through `useLongPress({ onClick })`; **row actions** are `RowActions`, at the right.
- **Number, rate, amount, quantity and action columns are right-aligned** (`text-right`).
- **Density**: `useDensityPreference(view)`, with `DensityToggleBar` above a table (`CurrencyList`) or `DensityToggle` in `ListTopToolbar` for a register.
- **Phone layout**: `wrapped = isMobile && density === 'normal'` renders one card cell per row under a slim sort header (Currency, Security, Account, Payee, Institution and Warranty lists); a register uses `useRegisterPhoneCard`.
- **A column chooser** (`useHiddenColumns` + `ColumnChooserMenu`) belongs to a register only (Transactions, Investment Transactions, grouped holdings). A list of records does not gain one.

### Behaviour

- **Reload after undo/redo and AI actions**: `useOnUndoRedo(load)` and `useOnAiAction(load)`. A reload after a write keeps the list on screen and swaps the new answer in ("latest load started wins"); only a page with nothing to draw shows the spinner.
- **A return keeps the reader's place**: `useRetainScrollPosition(ready)` on each main page, `ready` once the list (not its spinner) is drawn, and the page's last successful answer drawn at once from `page-snapshot.ts` while the mount load refreshes it (`api-and-cache.md`, "A return draws the page's last answer").
- **Create and edit a record** with `useFormModal` + `Modal` + `UnsavedChangesDialog` (see the dialog rules above). A deep link to one row uses `useHighlightParam`.
- **A back or cancel link** is a `Link` styled with `buttonClassName(...)`, never `<Link><Button>` (`ui-conventions.md`, "Nothing interactive goes inside a `<button>` or an `<a>`").

### Search

- **No label above the search field.** The placeholder says what is searched: "Search by symbol or name...", "Search by code or name...".
- **The list filters while the user types.** Do not add a "Search" button. A search that needs a server round trip is debounced, not submitted. Where the box also offers filters, the search waits a moment longer while the reader may be picking one (`onHold`, `FILTER_CHOICE_MS`); it never waits for a press.
- Search syntax help, when there is any, is the `SearchSyntaxHelp` pattern beside the field (Transactions).

### Filters

- **A filter of one list is the segmented control** (`SEGMENTED_TOOLBAR_GROUP_CLASS` + `toolbarSegmentClass` in a list toolbar), next to the search, **with counts**: "All (9)", "Active (3)", "Inactive (6)".
- **A control alone on its line on a phone fills the line.** The search, a filter's segmented control, a `Select` and a disclosure button below a list all take `w-full sm:w-auto`; see `ui-conventions.md`, "A control alone on a phone line fills it".
- **Filters are always visible.** Do not fold People / From date / To date behind a `<details>` "Filter by ..." disclosure. A filter the user cannot see is a filter the user forgets is applied. The exceptions are the filter side panel (below), whose chips stay on screen while it is closed, and the Accounts list's panel (`AccountFilterPanel`), which folds on a phone only (`useIsMobile`), on the same terms: `FilterPanelHeader` counts the filters and offers Clear, and while folded each active filter stays on screen as a removable `Badge` chip. Wider than a phone it has no fold, and a fold remembered on a phone-sized window does not apply.

### Refresh and export

- **Refresh** is a bordered button with an icon in the `PageHeader` actions, as on Investments. When the data has an age, the button shows it ("Refresh (3 hours ago)"). It is never loose text at the end of a row, and never in the toolbar row.
- **Export is optional on a list.** Where a list has one, it is a text button passed through `ListTopToolbar`'s `actions` (Transactions), which styles it with `LIST_TOOLBAR_BUTTON_CLASS`; in a report it is `ReportToolbarActions`. `ListTopToolbar` has no export control of its own. Export is never a text button in the filter row.

## A register is a list page with more filters

Transactions and Investments are registers: long, dated lists of entries with many filter fields. They follow the list page above, with these differences:

- **The summary row may be a chart** instead of `SummaryCard`s (Transactions).
- **Many filters go in the side panel**, not above the list (accounts, categories, payees, dates, amounts). See "The filter side panel" below. A filter that fits in a segmented control stays visible.
- **The search field** still follows the search rules: no label, first in its row.
- **One primary "New" button**, the one in `PageHeader` (`NewTransactionButton`). No second blue "New" button in the list or below it.
- **Density and columns** live in `ListTopToolbar` (`DensityToggle`, `ColumnChooserMenu`).

### The filter side panel

A surface with more filters than fit in one row uses the kit in `components/filters/`. `components/scheduled-transactions/BillsFilterControls.tsx` is the one to copy for a surface that keeps its filters as one value; Transactions keeps them in its link (`components/transactions/filters/TransactionFilterControls.tsx`).

- **`FilterBar`** is the one row the page keeps: the search, the Filters button with its count, a `FilterChip` for each applied filter, Clear all and Undo. It takes `results`, how many rows match in words, and announces a change with its result in one `role="status"`. Scrolled out of view, it leaves `PinnedFiltersButton` in the header that stays (`FloatingPageBar`, or `AppHeader` below `xl`); a page with a pinned bar of its own puts that button in it. It sits above everything the filters change, charts included. A filter added to a surface costs the page nothing until it is used.
- **One filter is one chip and one `FilterSection`**, under the same label, both described by one `AppliedFilter`. The chip's text opens its section alone and brings the keyboard to it, and its title spells out what "+3" is short for (`full`, from `useFilterText().named`); its x removes that filter and keeps the rest. A filter that arrives by link and has no section is still a chip, with `editable: false`: a filter the reader cannot see is one they forget is applied.
- **`FilterPanel`** is mounted by the page while `useFilterPanelStore` is open, and closes when the page unmounts. From `lg` it is a region beside the page and not a dialog: nothing is dimmed, focus is not trapped, and each choice applies at once. `SwipeShell` makes room for it (`lg:pr-94`, the panel's own `w-94`). Narrower than `lg` the page has no room to give, so it is a modal sheet from the bottom (`useIsBelowDesktop`) with a button naming how many rows match. Docked, it says how many match under its title; the sheet's button also takes the reader to the rows (`FILTER_RESULTS` on the list's card), which a chart can stand above. A section stays open until it is pressed again: folding the others moved the row just pressed from under the pointer. The sheet is the only thing that scrolls while it is open: the page is held, a list inside a section has a height of its own only from `lg`, and an open section's row stays at the top so a long list can be folded. It hangs below `AppHeader` and stands on the tab bar, and toasts (`AppToaster`) keep clear of it. It shares the right edge with the help panel and the assistant, so opening one closes the others.
- **What sits beside a docked panel measures the page, not the window**: a container query (`@min-[...]`), as the register's columns, the Transactions summary band and the Investments page's cards do. A `lg:` layout believes it has the panel's 376px.
- **`FilterSearch`** offers the filters that match what is being typed. The caller supplies the suggestions (`matchFilterSuggestions` in `filter-suggestions.ts` picks from them); the first option is always the text search, so typing without choosing does what it did before. A typed filter is the one the panel would set: a typed category ticks the ones under it as pressing it in the panel does (`buildDescendantIdSet`), and an account rule (`accountRuleSuggestions`) takes the ticked accounts off, or typing it would change nothing on screen. It offers only what some row or account has.
- **A list inside a section is `MultiSelectList`**, the list `MultiSelect` opens in its popover. A flat list of short names (tags, statuses, currencies) takes `optionStyle="pills"`: each option is a pill that is on or off, with its `icon` in it (`tagOptionIcon`, `currencySymbolFor`), and the search and Clear are the same; Select all is left out, since every pill pressed is no filter. **Nothing ticked is every row, so Select all in the panel sets no filter**: `MultiSelectList` draws every box ticked for the reader to take some off, and keeps `value` empty until they do. A hierarchy, a grouped list or one of long names keeps its rows. The choices that narrow a section's own list (an account's institution and type, `AccountFilterFields`) are the bare `OptionPills` under their name, never a dropdown inside the panel; one that takes a single answer (status, tax treatment) is the segmented control, with counts (`AccountStatusSegments`, `AccountTaxSegments`, which the account pickers' chips open too). In the panel all but the status are folded until pressed, under a row that says what each is set to. One choice out of a few that is the filter itself is `FilterChoices`; dates are `DateFilterFields` over a `PeriodFilter`, where pressing the period that is on goes back to All Dates. A button or pill that is on takes `choiceButtonClass` (`components/ui/choice-button.ts`), which keeps it apart from the others in a Windows contrast theme too.
- **What the bar does to the filters is `useFilterControls`**: the search box's text and its pause, a typed filter, Clear all, a chip taken off (`remove`), and Undo for both. How a filter reads in a chip is `useFilterText`, so a chip, a section and a saved filter say it the same way.
- **A named period is kept by its name** and worked out against today on each read (`useResolvedPeriod`, `lib/period-filter.ts`); stored dates would list November under "This month" in December.
- **`FilterBar` and `FilterPanel` take the same `saved`**, the surface's saved filters, from one `useSavedFilters` call (`lib/saved-filters.ts`). The bar's `SavedFiltersMenu` lists them, saves one, and while closed names the one that is on, with "changed" once it was edited; the list is read as soon as a filter is on, not before. The panel's `FilterPanelSave` saves the filters just chosen, where they were chosen, while they are not saved already. It is the panel's only save button: where the accounts can also be saved alone, for every account picker (`usePanelAccountFilters`), its form asks which is meant. A saved filter that was changed is updated by a button that names it (`changedFrom`); its name is never put in the name box, where Enter would overwrite it. Deleting one asks first. The shared value is how both agree on which saved filter is being edited and hear of each other's changes. A surface supplies its name in the server's list, its filters as saved values, how to read them back and how to put them on. A saved filter is applied as it was saved: an id that no longer exists stays in it, because dropping the id would show more than the reader asked for. The filters carry that origin (`fromSaved`, in the link and in the browser's copy too), so the clean-up of deleted ids never takes a saved filter's last one, on a reload either; the mark goes once the reader has taken out every record the saved filter named (`editedFilters`, `recordLists`). Its Show Accounts goes in the URL as a link's does, never into the reader's saved preference; it is remembered apart from that (`rememberSavedFilterStatus`) so the filter comes back whole on the next visit, and Clear all takes off only what is in force over the preference. A surface whose filters a link or Back can replace passes `replacements`, so the menu does not offer to overwrite the saved filter that was on before. Nobody acting for another person is offered them. The account section of Transactions and of Bills & Deposits is one: `AccountFilterFields` inside `PanelAccountFilters` (`components/filters/`), over an `AccountFilterSource` each page answers for its own filters. It also carries the account pickers' saved filters: those hold accounts alone and serve every report and widget, so putting one on replaces the account filters and keeps the rest (`docs/frontend/ui-conventions.md`, "A choice of several accounts").
- **A feature's only way in has a word on it, and an action is offered where the work that leads to it ends.** Saving filters first shipped as a bare bookmark icon beside Filters, and the person who asked for the feature took it to be missing: nothing in the panel, where the filters are chosen, said they could be saved. An icon alone is for a control the reader already knows from elsewhere (close, edit, delete) or for a phone's bar, beside a second way in that has words.
- **Switching is its own control, beside the filter that adds.** On Transactions `FavouriteAccountsRow` sits above the bar, one button per starred account: a click shows that account alone, a second click every account, and the other filters stay. Choosing an account in the search box or the panel adds it to the ones already chosen, so neither replaces the row; it was left out when the panel arrived and was missed at once. It keeps every open starred account in place whatever the filters are; one outside the account filters (`matchingIds`) is drawn muted and still switches, because a row that came and went with the filters moved the page under the reader. It switches through the account card's own handler, which also drops a report's scope the account is not in. A pressed button filled with the accent is `bg-blue-600 text-white` in both modes: the ramp follows the palette, and white on the 500 step is under 4.5:1 in 11 of the 18 dark palettes.
- **`inset="card"`** puts the bar inside a register's card, under its heading, where the filters change that register only.
- **A selection belongs to the filters it was made under.** Every filter that decides which rows are listed is part of the selection's key (`selectionUserFilterKey` on the Transactions page), the rules that name accounts included; one left out lets a bulk delete reach rows the chips exclude.
- **A range that ends before it starts says so**, with a button that swaps its ends (`ReversedRange`), under the fields themselves: the empty list alone does not say which filter made it.
- **A list offers only what its rows use**, and what is already chosen: an account, category or type no schedule has can only empty the list. A saved filter is still named, applied and replaced against every record (`PanelAccountFilters offered`), or replacing one would drop the accounts not on offer.
- **A long list starts with what is ticked in it.** `MultiSelectList` draws the options it was opened on at its top too, a child with its parent's name, and leaves that part still while the reader ticks.
- **An empty result names the way out.** A chart that totals the rows is left out with them; a balance is drawn whether or not a row matches. `NoMatches` (`components/filters/`) offers each filter whose removal brings rows back, with the count, and never a filter that would not help; it says so when no single one is to blame, and stands over the sheet's button too (`noMatchSlot` in the store), since the sheet covers the list. A request that failed is `RegisterLoadError`, never an empty list. A filter by institution, type, tax treatment or Show Accounts names accounts by rule, so the register asks for nothing until the accounts are known (`scopeNeedsAccounts` on the Transactions page); `accountIdsForFilters` answers no account, never every account, for a rule it cannot evaluate. On a surface whose filters are not in the URL those buttons go through `useFilterWayOut`, never the page's own `onChange`, so the bar offers Undo for them too.

## Navigation between views is `Tabs`; a segmented control filters one list

| The control switches ... | Use |
|---|---|
| between different views or sections of a page (Groups / People; Expenses / Balances / Files / Settings; Brokerage / Cash registers) | `Tabs` (`components/ui/Tabs.tsx`), as on the security, payee and category detail pages |
| the subset of one list (Active / Archived, All / Pending / Applied) | the segmented control, with counts |
| the shape of one view (Table / Calendar) | `ViewModeToggle` |

The two look different on purpose: `Tabs` says "you are now somewhere else", the segmented control says "the same list, filtered". Using the pill for navigation makes a section look like a filter.

## A detail page looks like the security detail page

- Chevron + "Back to <List>" **above** the title, and `EntitySwitcher`'s caret after the title (`ui-conventions.md`, "A detail page returns to its list above the title"). Not "All <Things>".
- Actions on the title row, primary last.
- Then, top to bottom: the `SummaryCard` row (`SummaryCardGrid`), an optional grid of charts, then `Tabs`, then the tab's own toolbar and list as on a list page.

## A report keeps its toolbar while it reloads

- **The toolbar stays mounted.** Loading, error and empty states render inside the chart card, below the toolbar, as `SpendingByCategoryReport.tsx` does, so focus in a `DateInput` survives a reload. Never return early with a skeleton for the whole report (`forms-and-formatting.md`, "A screen hosting a date field does not answer a load with a second tree").
- **Loading** inside a report is `Skeleton` (`components/ui/LoadingSkeleton.tsx`).
- **An error** is `ReportError` with `useReportData().reload` as its retry.
- **The date range** is `DateRangeSelector` with `showCustom`. Its `ranges` presets are not standardised yet (a dozen different sets today); pass a set an existing report already uses rather than a new one.
- **A chart / table switch** is `ChartViewToggle`.
- **Legends**: a pie or donut chart uses `ChartLegend`; every other chart uses the recharts default `<Legend />` at the bottom, at the same font size.
- **The toolbar wraps** (`ui-conventions.md`, "A report toolbar wraps").
- **The controls keep one order**: `ReportToolbar` (`ui-conventions.md`, "A report's toolbar is `ReportToolbar`").

## A settings section is one card

- One card per section with an `h2 text-lg font-semibold mb-4`; a sub-group inside it is headed `h3 text-sm font-semibold mb-1` (`ProfileSection.tsx`, `BackupRestoreSection.tsx`).
- The danger zone is the red-bordered card, last on the page (`DangerZoneSection.tsx`).
- The page is `max-w-4xl mx-auto`, and saves on change (`ui-conventions.md`, "A settings screen has one save contract"). The Settings page itself carries the section sidebar, so it is `max-w-6xl` and its content column keeps the `4xl` width; its loading state and `app/settings/loading.tsx` take the same frame.
- A settings sub-page (AI, bank sync, shared access, emergency access, tours) returns to Settings with `BackToSettingsLink` above its `PageHeader`, never a `&larr; Back` text link.

## Loading, errors and feedback

- **Loading**: a route has a `loading.tsx` built from the `*Skeleton` components in `components/ui/LoadingSkeleton.tsx`; a report uses `Skeleton`; a component uses `LoadingSpinner`. Never plain "Loading..." text.
- **A load error outside a report** is `EmptyState` with `ExclamationTriangleIcon` and a "Try Again" `Button`, inside `role="alert"` (`RuleEditor.tsx`). A page whose first load failed puts it in the place of its figures, chart and list (`app/bills/page.tsx`), since those would read as zeros and as an empty account; a refresh that fails over rows already drawn keeps them and says so in a toast. There is no shared inline error banner yet; do not hand-roll a new one, use this pattern.
- **A button that saves shows progress with `<Button isLoading>`**, not a label ternary such as `isSaving ? t('saving') : t('save')`.
- **Feedback after a write** is `react-hot-toast` (default import `toast`): `toast.success(...)` on success, `toast.error(getErrorMessage(err, t('...Failed')))` on failure, plain `toast(...)` only for information.

## Repeated sections use the existing layout

When a section already exists on a reference screen, the new screen uses the same component and the same layout, even when it shows other data:

- **Attachments**: `AttachmentsSection` as in New Transaction. "Attachments" label on the left, the buttons on the right, "No attachments yet" below. No extra card around it, no `EmptyState` with an icon inside a form. An extra action (share a document) goes into the same button row.
- **Warranties**: the same row layout as Attachments.

## Buttons with the same label do the same thing

- Two buttons on one screen with the same label do the same action and have the same style. If one of them does something else (records a payment that is not in the list), it gets its own label ("Record Other Repayment").
- A row action repeated on every row is an outline button or a `RowActions` entry. A screen-level action is in the header or the toolbar, not below the last row.

## Switches have labels

`ToggleSwitch` always has its visible label beside it. A switch with no text next to it, or with a button attached where its label should be, cannot be understood without trying it. A navigation link next to a switch goes on its own line.

## Known debt

Each line is a reference screen or shared component that does not yet follow a rule above. They were decided in issue #1914 and are tracked in the code issues it links (#1915 to #1919). The rule is the target; the code listed here is not a pattern.

| Rule | Where the code still differs |
|---|---|
| `Th` / `TH_CLASS`, sortable header holds a `<button>` | `AccountList`, `TransactionList`, `HoldingsList` and `InvestmentTransactionList` hand-copy the header class. `CurrencyList` and `SecurityList` use `SortableTh` (`components/ui/Table.tsx`). |
| Toolbar above the list | Accounts keeps its search and filters inside the list card, with no toolbar above the list. |
| Navigation is `Tabs` | Investments switches Brokerage / Cash registers with a segmented control (`InvestmentViewToggle`); the switch sits in each register's header, so moving to `Tabs` means a `tabpanel` around each register in both hosts. |
| Count line is `ListBottomPager` `totalLabel` | Currencies and Securities draw a centred "N items" line. |
| One summary grid | List-page summary rows write their own gaps instead of `SummaryCardGrid`. |
| A report keeps its toolbar mounted | Most reports return early with a skeleton card. |
| Title Case labels and buttons | Whole feature areas use sentence case (auth, import, email receipts, rules, GEM, warranties, Monte Carlo, loan detail), and button labels are split about evenly. |
| `<Button isLoading>` | Several save buttons swap their label with `isSaving ? ... : ...`. |
| Wording | Save buttons read "Save", "Save changes", "Save Changes" and "Update"; retry reads "Try again", "Retry" and "Try Again"; placeholders mix "e.g." and "e.g.,"; about half the confirmation titles are questions. |

## Before you open the PR

Put the new screen next to its reference screen at the same width and check:

- [ ] dialog: `title` passed to `Modal`, title size, no X, no full-width lines, one primary button, `FormActions` with Cancel first, help in tooltips
- [ ] confirmation: `ConfirmDialog`, Title Case action title, question in the body, `Button` variants
- [ ] labels: Title Case nouns, "(optional)", no marker on required fields, no questions, no colons
- [ ] wording: "Save" / "Save Changes", "Try Again", "e.g.", "...", "Failed to ..." without a period
- [ ] money: currency picker beside the amount, currency shown once
- [ ] list page: `PageHeader` with `help` and actions, `SummaryCardGrid`, search with placeholder and live filter, segments with counts, table with `Th` and sortable `<button>` headers, `ListBottomPager`
- [ ] navigation with `Tabs`, filters with the segmented control
- [ ] filters always visible (a side panel's chips stay on screen while it is closed); refresh and export in their standard places
- [ ] report: toolbar stays mounted, `ReportError`, `DateRangeSelector`, `ChartViewToggle`
- [ ] states: skeleton or spinner by place, `EmptyState` error with "Try Again", `isLoading` on save, toast on write
- [ ] existing sections (attachments, warranties) use their component and layout
- [ ] no two buttons with the same label and different behaviour
- [ ] nothing in [Known debt](#known-debt) copied into the new screen
- [ ] at 375 px nothing leaves the screen

## Shared expense review and list chrome

The dashboard greeting keeps its Customize action, a gear beside the title, which puts the dashboard into edit mode (a sticky bar under the header, controls over each widget) rather than opening a dialog. Feature entry points belong
in the existing app navigation, not permanent shortcuts beside that greeting.
Shared expenses is under Tools on desktop and in the navigation drawer on a
phone. The dashboard regression checks that removing the duplicate shortcut
does not remove Customize; the navigation registry tests retain the Tools entry.

The shared-expenses walkthrough anchors group selection to the loaded list.
The phone sheet uses the existing tooltip placement resolver to flip above a low
anchor: scrolling alone cannot uncover a short page's last row. An anchorless
selection step cannot supply that geometry. The desktop, phone and
empty-group journeys in `e2e/tests/shared-expenses-tour.spec.ts` exercise this
interaction and completion persistence.

Shared activity uses Notifications; render private review state only on its explicit
page, and a known-zero result as a plain empty state, never an app-wide notice.
`SharedReviewContent.test.tsx` covers actionable, revoked, failed and stale-identity
responses. Tab panels and expense attachments own their top spacing; browser
geometry tests cover the rendered gap, since component fragments cannot carry it.
Shared group and expense cards use ListTopToolbar with the complete paging state
and ListBottomPager outside the card, including a filtered one-page result.
