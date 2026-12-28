# Pivot tables in custom reports

Specification for issue #3095: a custom report (transactions) and a custom
investment report (holdings) can lay their figures out as a pivot table, a
field of the reader's choice down the rows and another across the columns,
with nested subtotals and grand totals in both directions. Approved to build by
the maintainer on the issue ("add this capability to both custom standard and
investment reports").

## 1. Where it lives

- **Custom report.** A new view type, `PIVOT_TABLE`, beside Table, Line, Bar
  and Pie. Its layout is `config.pivot` (`rows`, `columns`, `percentOf`,
  `reconcileAccounts`, section 9, and `includeRealizedGains`, section 10); the
  report's `groupBy` is not read while the view is a pivot. Filters, period,
  direction, category type, transfers and the transfer measure apply exactly
  as they do to every other view. The response carries `pivot` and an empty
  `data`; `summary` is the grand total.
- **Investment report.** `config.pivot` (`rows`, `columns`, `measure`,
  `percentOf`) switches the holdings list to a pivot of the same holdings at
  the same as-of date. The response carries `pivot` beside the groups.
- Both layouts are stored in the existing `config` JSONB column, so no
  migration is needed and a report saved before this reads as before.

## 2. Fields

| Report | Field | Header | Overlaps |
|---|---|---|---|
| Custom | `CATEGORY` | a category, nested under its parent with a subtotal | no |
| Custom | `INCOME_EXPENSE` | Income, then Expenses, each a subtotal over its category tree; section 8 | no |
| Custom | `CATEGORY_GROUP` | the line's effective category group, "No group" | no |
| Custom | `PAYEE` | the payee, "Unknown" for none | no |
| Custom | `ACCOUNT`, `ACCOUNT_TYPE` | the account, the account's type | no |
| Custom | `TAG` | each tag of the line (its own plus its row's), "Untagged" | yes |
| Custom | `TAG_KEY` (+ `tagKey`) | each value of `key:value` tags of that key, "No value" | yes |
| Custom | `YEAR`, `QUARTER`, `MONTH`, `WEEK` | the period of the transaction date | no |
| Investment | `ACCOUNT`, `SECURITY`, `SECURITY_TYPE`, `CURRENCY` | the holding's | no |

The two axes must differ (two `TAG_KEY` axes with different keys differ;
`INCOME_EXPENSE` and `CATEGORY` do not, both are the category tree).
Each axis sorts independently by label (a period chronologically) or by its
total, ascending or descending; a header for lines with nothing on the axis
(Untagged, No value, Unknown payee, No group, Uncategorized) always comes last.

A category with postings under a descendant is a **subtotal** header (its own
postings plus every descendant's), followed by a header for its own postings
(when it has any) and then its children, recursively. The tag-key value is
compared case-insensitively, so `Project:Trip A` and `project: trip a` are one
header.

A report's tag filter is a condition on the joined tags, so the rows it
returns carry only the tags it named. A `TAG` axis shows those, as the
one-axis Tag grouping does; a `TAG_KEY` axis reads every tag of each line
apart from the filter (`loadAllLineTags`, `report-custom-pivot.integration.spec.ts`),
since the key's values are almost never the tags the filter named.

## 3. Invariants

| # | Invariant |
|---|---|
| P1 | **A cell is the one-axis figure.** Every figure is settled by the same net cells a grouped custom report settles a group by (`createNetCells`, INV-REPORT-004): a category's lines net within it, the direction is judged on that net, and FX eligibility is per cell and currency. One difference: a count (and the average over it) counts transactions on every axis, so a split with two lines in one category counts once there, where the one-axis category grouping counts lines; the grand total's count is then the number of transactions, as the headline's is. |
| P2 | **A posting counts once in every total (INV-REPORT-008).** A line is added once to each row total, column total and the grand total it belongs to, never once per header it sits under. On a tag axis the headers can sum past the total; the table says so (`overlapping`). A split line contributes its own amount under its own tags: a 100 expense split 60/40 across two projects is 60 and 40. |
| P3 | **A subtotal is not a total.** A figure a missing rate left partial, or any figure of a truncated read, is `value: null` with `knownValue` the part that converted; the reader sees it marked partial. A count needs no rate. An investment figure with a holding whose measure or rate is unknown is withheld the same way. |
| P4 | **Shares are of a stated whole.** `percentOf` is ROW, COLUMN or GRAND. A share keeps its sign against its whole's; a whole that nets to zero, or a withheld side, has no share. An average has none. |
| P5 | **Rounded once.** Each figure is rounded once from its unrounded aggregate at the reporting currency's places (INV-REPORT-005); totals fold aggregates, never rounded cells. |

## 4. Response shape

```jsonc
"pivot": {
  "rows":    { "field": "CATEGORY", "headers": [ { "key": "tree:<id>", "label": "Transport", "depth": 0, "subtotal": true, "drill": { "categoryId": "<id>" } }, ... ], "overlapping": false },
  "columns": { "field": "TAG_KEY", "tagKey": "project", "headers": [ ... ], "overlapping": true },
  "cells":        { "<rowKey>": { "<columnKey>": { "value": 120, "count": 2, "percentage": 28.6 } } },
  "rowTotals":    { "<rowKey>": { ... } },
  "columnTotals": { "<columnKey>": { ... } },
  "grandTotal":   { "value": 910, "count": 6 },
  "percentOf": "NONE"
}
```

A layout that asks for it adds `reconciliation` (section 9).

`drill` names what a header pins in the Transactions register (category,
group, payee, accounts, tags, dates). A header the register cannot narrow to
(Untagged, No value, no payee) pins nothing: the register then lists more than
the cell, never less. When both axes pin tags, the column's tags become a
`tag:=` search term so the register ANDs them.

Limits: 2000 row headers and 200 column headers; past either the run is
refused with a message naming the count, never silently cut.

## 5. Worked example (the issue's)

Expenses, all dates, rows `CATEGORY`, columns `TAG_KEY` `project`, label order. A legacy "Expenses only" report reads money out as positive:

| Category | Trip A | Trip B | Total |
|---|---:|---:|---:|
| Accommodation | 300 | 400 | 700 |
| **Transport** | **120** | **90** | **210** |
| Fuel | 100 | 60 | 160 |
| Tolls | 20 | 30 | 50 |
| **Grand total** | **420** | **490** | **910** |

(`report-pivot.spec.ts` "lays out the issue's example".) An expense report as the builder now stores it (Both, expense categories) is signed: the same table reads -300, -120 and so on, a refund nets against its purchase in its cell, and a share is the signed figure over its signed whole (-100 of -400 is 25%) ("signs the figures of an expense report as it is stored").

## 6. Client

- The form offers Pivot table as a view; choosing it shows a row field and a
  column field (with a tag-key input for `TAG_KEY`), a sort for each, the
  share to show, and a Swap rows and columns button.
- The viewer renders the table with indented, collapsible subtotal rows, bold
  totals, partial figures marked, and an overlap note on a tag axis. Swap
  transposes the shown table without a second request, and the form's swap
  flips a row share to a column share so every figure keeps its share.
  Clicking a custom report's cell or total opens the register filtered by
  its headers, the report's own filters and its dates (`pivotDrillDownHref`);
  Untagged is `-has:tag`, and a figure under a header the register cannot
  narrow to (no payee, a name-only payee, no value of a key, no category of
  a transfer) is not a link. Only rows fold; a column subtotal is shown bold.
- Export: CSV (opens in Excel) and PDF, through the report toolbar's export,
  in the orientation shown, every row included; the CSV puts a share in a
  column of its own beside each figure column.

- The table scrolls inside its own area, at most three quarters of the screen
  high, with the column headers, the row headers and the total line kept in
  view (issue #3298). A header cannot stick to the page from inside a box that
  scrolls sideways, so the box scrolls both ways. Each sticky cell paints its
  own background (`docs/frontend/ui-conventions.md`).

## 7. Not in this version

One field per axis (a category's nesting is the hierarchy offered); no
drill-down from an investment pivot cell (holdings have no register filtered
by account and security together).

## 8. The Income and expenses field

Issue #3298, agreed on the issue: one field, `INCOME_EXPENSE`, that lays the
category tree out under Income and Expenses and closes on Net income. It is a
field like any other, so it goes down the rows or across the columns, beside
any other field but `CATEGORY`, and needs no migration.

### 8.1 Sections

Each posting line sits in exactly one section, decided in this order:

| Line | Section |
|---|---|
| a transfer leg (`transactions.is_transfer`, or a split line with a transfer account), whatever category it holds | Transfers |
| its category's topmost ancestor is of type income | Income |
| its category's topmost ancestor is of type expense | Expenses |
| no category, or one whose type is not known | the whole category goes to Income when its converted lines net above zero over the report, else to Expenses |

The last row is the Monthly & Yearly Breakdown's rule for its uncategorized
row, so the two reports place it alike. The net is the known part when a rate
is missing. Inside a section the headers are the `CATEGORY` field's own: nested
subtotals, a parent's own postings, Uncategorized (No category, under
Transfers) last. The axis's sort orders the categories within each section;
the sections keep their order: Income, Expenses, Net income, Transfers. A
section with no line has no header.

### 8.2 Figures

| # | Rule |
|---|---|
| S1 | **An expense is a cost.** Under a total or an average, every figure of the Expenses section reads as money out: positive, and negative where refunds exceed the spending. Income, Net income and Transfers keep the ledger's sign. A count has none. The one exception is a total with no Net income line beside another section (S4). |
| S2 | **Net income is Income less Expenses**, read from the lines of both, never from the rounded figures. |
| S3 | **A transfer is in neither (INV-REPORT-003).** Without a transfer in the table the closing line is Net income. With one, Net income is a line of its own after Expenses, Transfers follow, and the closing line is the Overall total: Net income plus Transfers, the same grand total every other field gives. |
| S4 | **Only a total over both sides has a net.** Under a count, an average or a transfer measure, and in a report that reads one direction or one category type, there is no Net income line and the closing line stays Total: one side is never shown under the name of both. A Total of Expenses alone reads as a cost, like the section. With another section beside it, nothing says how a cost and that section combine, so under a total Expenses keeps the ledger's sign and the sections add up to the Total: Expenses -170, Transfers -405, Total -575. |
| S5 | **A share is of its own section.** Where another field takes a share of the column (or row) total or of the grand total across this axis, a header here takes it of its section's: Fuel is a part of Expenses, not of Net income. Net income is its own whole. |
| S6 | Everything in section 3 holds: a section total counts a posting once, a partial figure is withheld with its known part, and each figure is rounded once. |

### 8.3 Drill-down

A category header pins its category as before. Income and Expenses pin the
register's `income` and `expense` type filters, with `uncategorized` where the
section holds that row; Net income pins both; Transfers pins `transfer`. The
Overall total opens the report's own filters, as every grand total does.

| # | Rule |
|---|---|
| D1 | A purchase and a transfer leg can hold the same category, so a header carries `transfers`, and its link adds `is:transfer` (Transfers and the categories under it) or `-is:transfer` (every other section, category and Net income). The register reads both per split line. |
| D2 | Where the report's own filter names categories, in a form the register can take or not, a section pins the ones its lines hold (`heldCategoryIds`) instead of whole types. The register lists a category with its subcategories, as every report's link does, so a filter on a parent alone still opens the subcategories too. |
| D3 | The type filters read each category's own type and the sections the type at the top of its tree. Where a category's differs, or the report reads one category type, `categoryTypes` is absent and the section pins the categories its lines hold. |
| D4 | A section that has to pin its categories and cannot (a transfer with none, or more than the register's filter takes) is no link. |

A dividend, a fee or a tax categorized on an investment transaction counts in
the figure (INV-CHARGE-005) and is no register row, so there the list adds up to
less, as it does under every other category field.

`pivot.rows` (or `columns`) then carries `total`, the header of its closing
line, which names it and pins its drill-down; absent, the line is Total.

### 8.4 Worked example (the issue's)

Rows `INCOME_EXPENSE`, columns `MONTH`:

| Income and expenses | January | February | Total |
|---|---:|---:|---:|
| **Income** | **3,000** | **3,200** | **6,200** |
| Pensions | 3,000 | 3,200 | 6,200 |
| **Expenses** | **1,500** | **1,600** | **3,100** |
| **Car** | **500** | **600** | **1,100** |
| Fuel | 200 | 250 | 450 |
| Insurance | 300 | 350 | 650 |
| Household | 1,000 | 1,000 | 2,000 |
| **Net income** | **1,500** | **1,600** | **3,100** |

With a transfer of 400 out in January and Include transfers on, Net income
moves above a Transfers section and the table closes on the Overall total:

| | January | February | Total |
|---|---:|---:|---:|
| **Net income** | **1,500** | **1,600** | **3,100** |
| **Transfers** | **-400** | | **-400** |
| No category | -400 | | -400 |
| **Overall total** | **1,100** | **1,600** | **2,700** |

(`report-pivot-income-expense.spec.ts`.)

### 8.5 Test matrix

| Case | Where |
|---|---|
| the worked example, both tables | unit |
| uncategorized net above zero, below zero, and in a split | unit |
| a refund above the spending; a child whose type differs from its parent's | unit |
| an expense category on a transfer leg stays in Transfers | unit |
| count, average, transfer measure, one direction, one category type: no net | unit |
| one direction or one category type with several sections: they add up to the Total | unit, integration |
| shares of a section, on either axis | unit |
| a missing rate withholds the section, the net and nothing else | unit |
| category types, Include transfers and a split transfer line from PostgreSQL | integration |
| drill-down pins, with and without a category filter | client unit |
| each line's figure against the register it opens: a category on a purchase, a transfer and both lines of a split; a child of another type | integration |

## 9. Reconciling a tag key against account balances

Discussion #2090. A reader who divides the money in some accounts into buckets
with a tag key (`Bucket:Vacation`, `Bucket:Insurance`) sees in the table what
moved in and out of each. `config.pivot.reconcileAccounts` adds a
Reconciliation block under it that says whether the buckets still add up to the
money in the accounts. It is a checkbox of the layout, offered and accepted only
with exactly one `TAG_KEY` axis (with two, neither key is the obvious one), and
absent on a report saved before it, which reads as off.

| Line | Figure |
|---|---|
| each account of the report's Account filter | its balance at the report's end date |
| Accounts total | their sum |
| Tagged total | every line in those accounts with a value of the key, from the start of the ledger to the end date |
| Unassigned | Accounts total less Tagged total |

### 9.1 Rules

| # | Rule |
|---|---|
| R1 | **The accounts are the ones the filter names, or none.** They are read from the Account conditions of one filter group holding nothing else. No Account condition (`noAccount`), one ORed with another kind (`mixedGroup`), Account conditions in more than one AND group (`severalGroups`), or an account not in the reader's own ledger, deleted since or shared with them by another person (`accountUnavailable`), gives `notComputedReason` and no figure. A half-finished condition adds no SQL and mixes with nothing; an AND group of other conditions narrows the table only. |
| R2 | **A balance is the ledger's** (INV-BALANCE-001): `ledgerBalanceJoin` and `LEDGER_BALANCE_EXPRESSION` at the report's resolved end date, opening balance included. An account not there yet at that date (`accountExistedOn`, `docs/specs/account-balances-as-of.md` section 3) holds zero on both sides, as the account balances report leaves it out: its opening balance does not travel back. |
| R3 | **The tagged total is cumulative.** It ignores the report's start date and reads the same movements as the balance: no VOID row, none after the end date. A split counts by its lines, each under its own tags and its transaction's (`tagValuesArrayExpr`), once however many values of the key it carries (INV-REPORT-008). |
| R4 | **Every movement counts.** Direction, category type, category groups, Include transfers, the metric and the other filters narrow the table, not the block, which says "All movements, all dates to" its date. An investment's cash leg, which the table leaves out (INV-REPORT-001), is in the balance and so in the tagged total when tagged. |
| R5 | **One rate per account.** Both sides of an account convert at the end date's rate, so a fully tagged account leaves nothing at any rate. An end date still to come has no rate of its own and reads today's (`marketDateFor`, as the account balances report does); `rateDate` is the day read, and the missing-rate note names it. A missing rate withholds the account's figures and every total they are in, with the known part, and `missingCurrencies` names it (INV-FX-001, P3). Zero needs no rate. |
| R6 | **One snapshot.** Both sides are read by one SQL statement (`RECONCILE_SQL`), so a write landing between two reads cannot show as unassigned. |

Totals fold the unrounded aggregates and are rounded once (P5). The figures are
money in the report's currency under every metric. `provisionalCount` counts the
estimated transfer amounts inside the balances that converted
(`docs/specs/provisional-amounts.md`). An opening balance is no transaction and
carries no tag, so it stays unassigned until a net-zero split moves it: lines
tagged to the buckets against one untagged line for the same amount.

### 9.2 Response shape

```jsonc
"reconciliation": {
  "tagKey": "Bucket",
  "asOf": "2026-12-31",
  "rateDate": "2026-12-31",   // today, while asOf is still to come
  "accounts": [ { "id": "<id>", "name": "WS Joint Spending", "figure": { "value": 3517.77, "count": 41 } }, ... ],
  "accountsTotal": { "value": 81435.64, "count": 120 },
  "taggedTotal":   { "value": 81435.64, "count": 120 },
  "unassigned":    { "value": 0, "count": 0 },   // count: transactions with an untagged line
  "missingCurrencies": [],
  "provisionalCount": 0
}
// or, refused
"reconciliation": { "tagKey": "Bucket", "asOf": "2026-12-31", "notComputedReason": "noAccount" }
```

### 9.3 Worked example

| | |
|---|---:|
| WS Joint Spending | 3,517.77 |
| WS Joint Savings | 49,491.51 |
| Tangerine Savings | 28,426.36 |
| **Accounts total** | **81,435.64** |
| **Tagged total** | **81,435.64** |
| **Unassigned** | **0.00** |

An untagged 50.00 interest deposit into Tangerine makes its line 28,476.36, the
Accounts total 81,485.64 and Unassigned 50.00; the Tagged total stays. A figure
other than zero is in the warning colour, with a note saying what to look for.
The block shows under an empty table too, and the CSV and PDF exports carry it
below the table, with the notes the screen shows. With no table the block has
the Export button itself, and the file holds the block alone.

### 9.4 Test matrix

| Case | Where |
|---|---|
| the worked example and the untagged deposit | unit, integration |
| split lines, a net-zero split, two values on one line, a tag on the split's transaction | integration |
| VOID rows, rows after the end date, the start date, a transfer between two of the accounts, an opening balance, and one before the account's first movement | integration |
| a foreign account with a rate and without one | unit, integration |
| an end date still to come, converted at today's rate | unit |
| each refusal of R1 | unit, integration, client unit |
| the checkbox, the warning, withheld and refused states, both exports, the block exported without a table | client unit |

(`report-pivot-reconcile.spec.ts`, `report-pivot-reconcile.integration.spec.ts`,
`CustomReportViewer.reconciliation.test.tsx`.)

## 10. Realized capital gains and losses

Issue #3379, agreed on the issue: an Income and expenses pivot can add the
period's realized capital gains and losses, as Income vs Expenses does. The
switch is `config.pivot.includeRealizedGains`, off by default.

It applies where the table has a Net income (`hasNetIncome`, rule S4): a total
over both directions and every category type, with no transfer measure.
Elsewhere the builder does not offer it and the server ignores it.

### 10.1 Lines

| Line | Holds |
|---|---|
| Operating result | what Net income holds (S2), under the name Income vs Expenses gives it |
| Realized capital gains | the sales with a gain; zero counts here |
| Realized capital losses | the sales with a loss, negative |
| Overall result | the three lines above, never a transfer |

Without a transfer in the table the Overall result is the closing line. With
one it is a line of its own, Transfers follow, and the closing line is still
the Overall total, now Overall result plus Transfers.

### 10.2 Rules

| # | Rule |
|---|---|
| G1 | **The sales are the Realized Gains report's.** They come from `InvestmentTransactionsService.getRealizedGains`, the replay that report and Income vs Expenses read, in the reporting currency, each on its own date under its own account. |
| G2 | **A sale has an account and a date, and nothing else.** The other axis is Account, Account type, Year, Quarter, Month or Week, and only account filters apply. An account filter naming either half of a brokerage and cash pair reads the pair's sales, as the Realized Gains report does. Income and expenses still match only the accounts named, as in Income vs Expenses, so the switch never changes the Operating result; the guide tells the reader to choose both halves. |
| G3 | **A filtered figure is never added to an unfiltered one.** With a category, payee, tag, text or category group filter, or another field on the other axis, no sale is read, the table stays as section 8 lays it out, and `pivot.realized.leftOut` names each reason (`filter`, `axis`), which the report says in words. A condition that filters nothing (an unfinished tag pattern, every payee) is no filter. Filters whose accounts exclude each other read no sale, never every one. |
| G4 | **An unknown gain withholds what it could be in.** A sale with no known cost, or no rate, makes the gains, the losses and the Overall result of its cell and totals partial (P3), and leaves the Operating result alone. `pivot.realized` counts such sales and names their securities and missing rates. |
| G5 | **No sale is a gain of zero.** The four lines are always drawn, and their totals read zero with nothing in them. |
| G6 | **A gain is no row of the register**, so the gains, the losses, the Overall result and an Overall total holding them are no link. The Operating result links as Net income does. |
| G7 | **A trading fee with a category is in both** (INV-CHARGE-006): an expense of its category, and inside the gain. Nothing is netted out; the report carries `InvestmentGainNote`. |

Each of the four lines is a whole of its own for S5.

### 10.3 Worked example (the issue's)

| Income and expenses | January | February | Total |
|---|---:|---:|---:|
| **Income** | **3,000** | **3,000** | **6,000** |
| Pensions | 3,000 | 3,000 | 6,000 |
| **Expenses** | **2,000** | **2,200** | **4,200** |
| Housing | 1,200 | 1,300 | 2,500 |
| Other expenses | 800 | 900 | 1,700 |
| **Operating result** | **1,000** | **800** | **1,800** |
| Realized capital gains | 500 | 300 | 800 |
| Realized capital losses | -100 | -200 | -300 |
| **Overall result** | **1,400** | **900** | **2,300** |

### 10.4 Test matrix

| Case | Where |
|---|---|
| the worked example; with a transfer; across the columns; no sale; only sales | unit (`report-pivot-realized.spec.ts`) |
| a sale with no known gain; one rounding; links; shares; a truncated read | unit (same) |
| which filters, axes and configurations read sales | unit (`report-realized-sales.spec.ts`) |
| real sales by month, account and account type; an account filter by either half; a category filter; the sale's cash never income | integration (`report-pivot-realized-gains.integration.spec.ts`) |
| the switch, when it is offered, what is saved; the notes and the headline | client unit |
