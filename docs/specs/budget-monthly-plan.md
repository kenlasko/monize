# Budget monthly plan and annual budget vs actual

Written 2026-12-17 for issue #3096, from the request and the maintainer's
approval on it: both halves approved, export is CSV and PDF only (no Excel),
and the annual report goes on the existing Budget vs Actual report, below its
components, when the By Category view is selected.

## 1. Goal

A cash-flow budget: income and expenses are planned in the months they are
expected to happen (a pension paid fourteen times a year, an annual insurance
premium, a holiday), and the plan is compared with what happened, month by
month and for the year.

- A Fixed budget line can carry a planned amount per calendar month. A month
  with no amount of its own plans the line's amount, exactly as today.
- An annual plan screen edits the twelve months of every line of one year:
  past and future months alike, a value applied to several months at once,
  a month's actual copied into its plan, and the year's totals recomputed as
  cells change.
- The Budget vs Actual report, By Category, gains an annual table: every
  month's budget, actual and variance, the year's (and optionally the
  year-to-date) figures, income and expenses in their own sections, category
  subtotals, the monthly net cash flow, a drill-down into the register, and
  CSV and PDF export.

A budget with no monthly amount behaves exactly as before.

## 2. Decisions

1. **One plan, no versions.** A month amount is overwritten in place; there is
   no revision history (the request asks for none).
2. **Fixed budgets only, on non-rolling lines.** The plan is written only on a
   budget whose strategy is `FIXED` and that is not income-linked, and only on
   a line whose `rollover_type` is `NONE`. A rolling line carries its balance
   from one month into the next, so changing a past month would leave every
   later carry wrong; an income-linked expense line's amount is a percentage,
   not money. The annual plan screen shows those lines read-only. Month
   amounts belong to a monthly budget: changing the budget type away from
   monthly is refused while the plan holds any
   (`errors.budgets.budgetTypeNeedsNoMonthPlan`), so no surface has to choose
   between a stored month and an annual amount prorated. Turning
   rollover on for a line that holds month amounts is refused until they are
   cleared (`errors.budgets.rolloverNeedsNoMonthPlan`); the update locks the
   line row, which the plan write also locks before it checks the line.
3. **A stored month amount is read wherever the line's plan for that month
   is read**, whatever the budget's strategy is today, except on an expense
   line of an income-linked budget (a percentage). Changing the strategy
   afterwards does not delete the amounts; changing it back finds them again.
4. **A month amount is money in the budget's currency**, `NUMERIC(24,8)`,
   zero or more, at most 999,999,999,999 like a line's amount.
5. **Clearing a month** (sending `null`) deletes its amount, and the month
   plans the line's amount again.
6. **Writing a month that already has a budget period updates that period's
   record of the line**: its `budgeted_amount`, its `effective_budget`
   (budgeted plus the carry it received) and the period's `total_budgeted` by
   the same difference for an expense line. Every surface that reads a stored
   period (the Overview table, the health score, the period detail) then agrees
   with the plan and the annual report. A period with no record of the line (a
   line added after the period opened) is left as it is. The write locks the
   budget row (`FOR NO KEY UPDATE`, as adding a line does) and then the open
   period, the row a close locks first; a period opening reads the lines' month
   amounts inside its own transaction, so a plan saved while a close runs is
   either restated onto the period the close opened or read by the opening.
   The close re-reads the closed month's plan after its lock too, for its
   bucket snapshot and carries, and the opening of a month with no open period
   (the first page load of a month) locks the budget row before it reads.
   A closed period's bucket snapshot (`budget_period_buckets`) is not
   restated: buckets are a Bucket budget's, which takes no plan.
7. **Copying actuals into the plan is the client's**: it sends the figures the
   annual report showed as ordinary month amounts through the same write. An
   unknown actual (a missing exchange rate) is never copied, and neither is a
   month after the report's year to date: nothing has happened in it yet, so
   its zero is not an actual. The current month has not finished, so it is
   not copied either.
8. **"Initial values from history"** is the same copy from the previous year's
   annual report: each month planned at what happened in that month last year.
9. **The report reads the plan, not the stored periods**, and reads every
   month's actuals live from the ledger through `queryCategorySpendingBuckets`,
   the budget's own read (excluded accounts, split lines, transfer lines, the
   float, subcategory roll-up and currency conversion all as on the budget
   page).

## 3. Invariant

**INV-BUDGET-007: a line's plan for a month is its month amount when one is
stored, else its amount, on every surface that reads the line's plan for a
month.** The readers are `lineMonthAmount`, `linePlanForMonth` and
`linePlanOverWindow` (`backend/src/budgets/budget-month-plan.util.ts`); `resolveBudgetLineBudgeted`
and `openingLineBudgeted` take the period and call it, and the period opening,
the close, the live summary, the alerts, the trend and the custom report's
budget column read it through them.

## 4. Truth table: what a line plans in month M

| Budget | Line | Month amount for M | Plan for M |
|---|---|---|---|
| any, not income-linked | any | none | `amount` |
| any, not income-linked | any | `x` | `x` |
| income-linked | income line | `x` | `x` |
| income-linked | expense line | any | `amount`% of the month's income (unchanged) |

Writes (`PUT /budgets/:id/plan`) are refused, with nothing written, when the
budget is not `FIXED`, is income-linked, a line is not the budget's, a line
rolls over, a month is not `YYYY-MM`, or an amount is out of bounds.

## 5. Numerical example

Pension line, amount 2,000 EUR; month amounts April 4,000 and October 4,000.
Insurance line, amount 0; month amount January 1,200. Groceries 500, no month
amounts.

| | Jan | Feb | Mar | Apr | ... | Oct | ... | Year |
|---|---:|---:|---:|---:|---|---:|---|---:|
| Income: Pension | 2,000 | 2,000 | 2,000 | 4,000 | | 4,000 | | 28,000 |
| Expenses: Insurance | 1,200 | 0 | 0 | 0 | | 0 | | 1,200 |
| Expenses: Groceries | 500 | 500 | 500 | 500 | | 500 | | 6,000 |
| Net cash flow | 300 | 1,500 | 1,500 | 3,500 | | 3,500 | | 20,800 |

Groceries actual January 480: variance `480 - 500 = -20` (under plan, good for
an expense). Pension actual April 3,900: variance `3,900 - 4,000 = -100`
(under plan, bad for income). Variance is always actual minus budget; whether
it is good is read from the section.

## 6. The annual report

`GET /budgets/:id/reports/annual?year=YYYY` returns, per section (income,
expenses), a tree of rows: a category line under its parent category's row,
a parent row's figures the sum of its children's (its own line, when it has
one, listed first among them); transfer lines and the float at the end of
their section. Income not carried by any line (transfers in from excluded
accounts with `transfersInAsIncome`) is its own income row. Each row has twelve
month cells, a year cell and a year-to-date cell (through the reader's current
month when the year is the current one, the whole year for a past one, no month
for a future one).

A month's budget is the line's plan for the month (INV-BUDGET-007) on a
monthly budget; on an income-linked budget an expense line plans its
percentage of that month's budget income, and on an annual or pay-period
budget a line plans its amount's share of a month (a twelfth of a year, or
the pay periods a year holds over twelve), the proration the custom report's
budget column gives a window (`annualLineMonthPlan`).

A cell is `{ budgeted, actual, variance }`. Every figure is in the budget's
currency, folded as `FxAggregate` parts and rounded once at the currency's
places (`docs/specs/report-rounding-and-aggregation.md`).

**Missing data.** A month whose actual has a row with no rate is unknown:
`actual` and `variance` are `null`, `knownActual` carries the converted part
and `missingRatePairs` names the pairs to add. A subtotal, a year cell, the
section total and the net cash flow are `null` while any part is unknown, with
the known part beside them. An income-linked plan derived from income with a
row that had no rate is unknown in the same way: the cell's variance is
withheld and its pairs are named. A month that has not happened yet is not
missing data: its actual is whatever the ledger holds for it (usually
nothing, sometimes a row entered ahead of its date).

## 7. Test matrix

| Case | Where |
|---|---|
| `lineMonthAmount` falls back to `amount`; a stored month wins; income-linked expense ignores it | `budget-month-plan.util.spec.ts` |
| Window plan sums each month's plan weighted by the share of the month covered | `budget-month-plan.util.spec.ts` |
| Plan write refusals write nothing (not FIXED, income-linked, rolling line, foreign line) | `budget-plan.service.spec.ts` |
| A write updates an existing period's line record and total by the difference; `null` deletes | `budget-plan.service.spec.ts` |
| Period opening and close freeze the month's plan | `budget-period.service.spec.ts` |
| Live summary plans the month amount | `budgets.service.spec.ts` |
| Annual report: hierarchy, subtotals, net, YTD, an unknown month nulls its totals | `budget-annual-report.service.spec.ts` |
| Plan editor totals, fill, copy actuals (unknown not copied) | `BudgetAnnualPlan.test.tsx`, `budget-plan.test.ts` |
| Annual report: an income-linked line's month plan, an annual or pay-period budget's monthly share | `budget-annual-report.service.spec.ts` |
| Plan write locks the budget, the open period and the lines; turning rollover on with month amounts is refused | `budget-plan.service.spec.ts`, `budgets.service.spec.ts` |
| Period opening reads the month amounts in its own transaction | `budget-period.service.spec.ts` |
| Annual table: collapse, drill-down link, CSV rows, unknown rendered as unknown | `BudgetAnnualComparison.test.tsx`, `budget-annual-report.test.ts` |
| On real PostgreSQL: the upsert, the restated period line and total, `null` back to the line's amount, the cascade with the line, every refusal (including a type change and a rollover switch) writing nothing | `budget-monthly-plan.integration.spec.ts` |
| Two connections: a save and a close in either order leave the opened month at the saved plan; a save and a rollover switch on one line, exactly one succeeds | `budget-monthly-plan.integration.spec.ts` |
| Undoing a budget delete restores its lines' month amounts | `budget-create-undo.integration.spec.ts` |
