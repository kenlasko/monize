# Pivot tables in custom reports

Specification for issue #3095: a custom report (transactions) and a custom
investment report (holdings) can lay their figures out as a pivot table, a
field of the reader's choice down the rows and another across the columns,
with nested subtotals and grand totals in both directions. Approved to build by
the maintainer on the issue ("add this capability to both custom standard and
investment reports").

## 1. Where it lives

- **Custom report.** A new view type, `PIVOT_TABLE`, beside Table, Line, Bar
  and Pie. Its layout is `config.pivot` (`rows`, `columns`, `percentOf`); the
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
| Custom | `CATEGORY_GROUP` | the line's effective category group, "No group" | no |
| Custom | `PAYEE` | the payee, "Unknown" for none | no |
| Custom | `ACCOUNT`, `ACCOUNT_TYPE` | the account, the account's type | no |
| Custom | `TAG` | each tag of the line (its own plus its row's), "Untagged" | yes |
| Custom | `TAG_KEY` (+ `tagKey`) | each value of `key:value` tags of that key, "No value" | yes |
| Custom | `YEAR`, `QUARTER`, `MONTH`, `WEEK` | the period of the transaction date | no |
| Investment | `ACCOUNT`, `SECURITY`, `SECURITY_TYPE`, `CURRENCY` | the holding's | no |

The two axes must differ (two `TAG_KEY` axes with different keys differ).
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

## 7. Not in this version

One field per axis (a category's nesting is the hierarchy offered); no
drill-down from an investment pivot cell (holdings have no register filtered
by account and security together).
