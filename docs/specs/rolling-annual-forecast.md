# Rolling Annual Forecast

Written 2026-12-29 for issue #3396, from the request and the maintainer's
answers on it (all five recommendations agreed): unbudgeted categories get rows
of their own, transfers stay out of the result, a categorized trading charge
counts once while realized gains are shown, every investment account's sales
count, and the current month is always the budget's.

## 1. Goal

One standard report that answers "where am I likely to end up at the end of the
year": the months that are over as they happened, the rest of the year as the
budget plans it, and the realized investment gains and losses so far. Budget vs
Actual answers a different question and is not changed. Nothing is written: the
report reads the plan and the ledger.

`GET /built-in-reports/annual-forecast?budgetId=&year=&includeRealizedGains=`

## 2. Decisions

1. **A month is actual once it is over.** Months before the reader's current
   month read the ledger; the current month and every later one read the plan
   (INV-BUDGET-007), even where the month's spending is already above it. A past
   year is all actual, a future year all budget. `actualThrough` names the last
   actual month, `null` when there is none.
2. **The actuals are the budget's own read**, `queryCategorySpendingBuckets`:
   its excluded accounts, split lines, subcategory roll-up, float and currency
   conversion, as on the budget page and the Annual Budget vs Actual table.
3. **Income and spending no line counts has rows of its own.** Every Income or
   Expense category no line of the budget claims (INV-BUDGET-004) and that moved
   money in an actual month is a row planned at zero, as are uncategorized
   outflows (an expense) and uncategorized inflows (income). On a budget with a
   float line the float already counts the unclaimed spending (INV-BUDGET-005),
   so only the income rows are added. A row is read once: the synthetic lines
   name only categories no line claims, and leave out a transfer that a
   per-account transfer line or `config.transfersInAsIncome` already counts
   (a mortgage payment with an Expense category stays on "Transfers to
   Mortgage"): money out on an outgoing line, money in on an income line or the
   toggle, both legs together where both accounts are the budget's. Money out
   to an income line's source or an account the toggle sweeps stays with its
   category: those rows are a net that stops at zero, so it would otherwise be
   on no row at all. In a month whose net is above zero it lowers that net too;
   nothing adds the two, since the Transfers section is in no result. A line
   the budget does have, its float included, keeps such a transfer, as on the
   budget page (`docs/specs/transfer-categories.md` section 6.4,
   INV-BUDGET-005).
4. **A transfer is not a result.** Transfer lines, lines on a Transfer category
   and the transfers in of `config.transfersInAsIncome` are listed in a section
   of their own under the results, money in positive and money out negative, and
   are in no income, expense or result figure.
5. **Money out is negative**: expenses, realized losses and transfers out, so a
   column adds up from top to bottom.
6. **Realized gains are asked for** (`includeRealizedGains`), and read from the
   replay the Realized Gains report reads, for every investment account whether
   or not the budget excludes it, from January 1 to today (or the year's end),
   the current month included. Unrealized gains are never in the report, and no
   later month estimates any.
7. **A trading charge counts once** (INV-CHARGE-006). A categorized fee or tax
   on a trade is in the expenses and already inside the cost basis or the gain,
   so while the realized figures are shown the report adds the charges its
   actual months hold back on a line of its own. A charge on shares still held
   is added back too: it is in their basis and counts when they are sold. With
   the realized figures off nothing is added back and the response discloses
   `tradingCharges`, as Income vs Expenses does. A fee planned in a budget month
   stays planned.
8. **An income-linked budget's expense line in a budget month plans its
   percentage of the income the budget plans for that month**, since that
   month's actual income has not happened. In an actual month its plan is the
   Annual Budget vs Actual table's.
9. **Every figure is in the budget's currency.** A sale stated in it (the
   reporting currency, else the holding account's) is taken as it is; any other
   is converted from the reporting currency at the rate of its own date
   (INV-FX-001).
10. **The comparison is annual only**: each row's year of budget and forecast
    less budget. Realized gains have no budget, so their rows and the total
    forecast result have none.
11. **Delegates are refused**, as on every built-in report: the forecast holds
    accounts a Budgets grant does not open.

## 3. Truth table: one row, one month

| Row | Month before the current one | Current or later month |
|---|---|---|
| Budget line | its actual | its plan |
| Category no line claims, uncategorized | its actual | 0 |
| Realized gains and losses | the month's sales | the month's sales up to today, none after |
| Trading charges added back | the charges in that month's expenses | 0 |

Forecast less budget for a line is therefore its variance over the actual
months alone.

## 4. Numerical example

Year 2027, read on May 10. Pension planned at 4,500 a month, received 4,400 in
January and 4,500 in February to April. Rent planned at 1,000 and paid as
planned. No line covers Repairs: 300 spent in March. A trading fee of 10,
categorized as Bank Fees (no line), on a sale on April 3 that gained 500 after
it. A sale on May 5 lost 200.

| | Jan-Apr | May-Dec | Forecast | Budget | Difference |
|---|---:|---:|---:|---:|---:|
| Pension | 17,900 | 36,000 | 53,900 | 54,000 | -100 |
| Rent | -4,000 | -8,000 | -12,000 | -12,000 | 0 |
| Repairs | -300 | 0 | -300 | 0 | -300 |
| Bank Fees | -10 | 0 | -10 | 0 | -10 |
| Operating result | 13,590 | 28,000 | 41,590 | 42,000 | -410 |
| Realized capital gains | 500 | 0 | 500 | | |
| Realized capital losses | 0 | -200 | -200 | | |
| Trading charges already in investment results | 10 | 0 | 10 | | |
| Total forecast result | 14,100 | 27,800 | 41,900 | | |

## 5. Missing data

An actual month with a row that has no rate is unknown: `value` is `null`,
`known` carries the converted part and `missingRatePairs` names the pairs, and
every total over it is `null` the same way. A sale whose gain cannot be worked
out (an unknown cost basis, a missing rate) leaves that month's gains and losses
and the total forecast result unknown, and `realized` names the securities and
the pairs. A plan that depends on an unknown income withholds the budget and the
difference, not the forecast.

## 6. Test matrix

| Case | Where |
|---|---|
| Actual through the last finished month, plan from the current one; past and future years | `annual-forecast.service.spec.ts` |
| Unclaimed categories and uncategorized rows with and without a float | `annual-forecast.service.spec.ts`, `annual-forecast.integration.spec.ts` |
| A categorized transfer a transfer line or the toggle counts is on no row of its own; without one it is | `annual-forecast.integration.spec.ts` |
| Transfers out of the result | `annual-forecast.service.spec.ts`, `annual-forecast.integration.spec.ts` |
| Trading charge added back once, disclosed when the realized figures are off | `annual-forecast.service.spec.ts`, `annual-forecast.integration.spec.ts` |
| A sale in the current month counts, one with no known gain withholds the total | `annual-forecast.service.spec.ts` |
| Income-linked plan in a budget month | `annual-forecast.service.spec.ts` |
| The section 4 example on real PostgreSQL | `annual-forecast.integration.spec.ts` |
| Uncategorized inflows summed and converted | `budget-spending.util.spec.ts` |
| Table, comparison, exports, unknown figures | `RollingForecastReport.test.tsx`, `annual-forecast.test.ts` |
