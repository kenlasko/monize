# Reports

Monize includes 50 built-in reports across 10 categories, plus custom report builders for your transactions and your investment holdings.

---

## Overview

Navigate to **Reports** from the top navigation bar. The Reports page lists every built-in report and every custom report you have saved, each as a card with its category, name, and a one-line description. Click a card to open the report.

![The Reports page, with the category filter and the report list](images/reports-page.png)

- **Search reports by name or description...** -- narrows the list as you type
- **Category** -- buttons for **All Reports** and each category, each with the number of reports in it. Monize remembers the category you picked
- **Density** -- the button showing **Normal**, **Compact**, or **Dense** cycles between three layouts; Dense shows the reports as a table. On a phone the reports are a two-column grid of tiles
- **New Report** -- create a custom report (see [Custom Report Builder](#custom-report-builder)); on a phone or tablet it is the **+** button in the bar at the bottom of the screen

---

## Report Categories

| Category | Description |
|----------|-------------|
| **Spending** | Expense breakdowns by category, payee, and time |
| **Income** | Income analysis and cash flow |
| **Net Worth** | Net worth trends and account balances |
| **Tax** | Tax-relevant summaries and payroll deductions |
| **Debt & Loans** | Debt payoff projections, amortization schedules, and credit use |
| **Investment** | Portfolio performance, allocation, transaction history, and planning |
| **Insights** | Behavioural patterns, anomalies, money flows, and fees |
| **Maintenance** | Data quality and cleanup tools |
| **Bills** | Scheduled transaction calendars and payment history |
| **Budget** | Budget tracking, health scores, and trend analysis |
| **Custom** | The custom transaction reports you have saved |

Every report is always listed. A report that needs data you do not have yet -- an investment account, a budget, a loan -- opens with a message saying so.

---

## Using a Report

Every report page has a **Back to Reports** link and, beside its title, an arrow (**Switch to another report**) that opens a searchable list of every report -- your favourites first, then each category -- so you can move between reports without going back to the list.

![Switching to another report from the report's title](images/report-switcher.png)

On a phone or tablet, once you scroll the report's title away, the header bar reads **Reports – *report name*** with the same arrow beside it. If the line does not fit, the header shows just the report's name.

### The Report Toolbar

Every report keeps its controls in the same places, in a card above the figures. The first row starts with the account picker (or, on a report with none, the picker that chooses what the report is about, such as the budget, the loan or the securities), followed by the date range. The **Chart**/**Table** switch and the **Refresh** and **Export** buttons are at the right of the same row. Any other settings, such as a grouping, a view or a toggle, are on a second row underneath. A report with no date range has no second row: its other settings follow the account picker. A report shows only the controls it uses. On a phone the controls stack, and **Refresh** and **Export** are the last line of the card.

### Date Range Selection

Most reports have a row of range buttons above the chart. Each report offers the ranges that suit it, from **1D**, **1W**, **MTD**, and **1M** through **3M**, **6M**, **YTD**, **1Y**, **2Y**, **5Y**, and **10Y** to **All Time**. Most also have **Custom**, which shows **Start Date** and **End Date** fields for any range you like.

Each range is a period that ends today: **1M** is the current month, **3M** the current month and the two before it, and **1W** the current week, starting on the first day of the week you chose in Settings. **MTD** runs from the 1st to today, and **YTD** from 1 January to today. **1Y**, **2Y**, **5Y** and **10Y** are the last 365 days (or two, five or ten years of days) up to today.

Beside the buttons, the selected period is shown between two arrows, for example **< Sep - Nov 2026 >**. Click the left arrow to step back one period and the right arrow to step forward again; you cannot step past the current period. **1M**, **3M** and **6M** move one month per click, **1Y**, **2Y**, **5Y** and **YTD** one year, **1W** one week and **1D** one day. Earlier **MTD** and **YTD** periods stop at the same day as today, so you compare like with like: in late November, the **MTD** before Nov 1-28 is Oct 1-28. Earlier **1Y**, **2Y**, **5Y** and **10Y** periods are whole calendar years: the **1Y** before the last 365 days is last year, then the year before. Click the period itself to pick one from a list of earlier periods; yearly lists reach back to the year of your first transaction. **All Time** and **Custom** have no arrows. Choosing another range button returns to the current period.

### Account Selection

Reports that can be limited to some of your accounts have an accounts selector. Monize remembers your selection for each report between visits, [kept separately for each user](settings-and-security.md#sharing-a-browser) of the browser. In **Spending by Category**, **Income by Source**, **Income vs Expenses** and **Cash Flow**, opening Transactions from the report carries over the selected accounts. **All Accounts** covers every account, including any you open later. **Select all** means the same: every box is ticked, and the figures are those of **All Accounts**. The cash flow forecast and the Cash Flow Sankey start from only some of your accounts, so there **Select all** ticks each account in the list; so do the places that [keep a fixed list](#saved-account-filters).

To choose accounts by what they are instead of one by one, open the selector and click **Filter**, between **Select all** and **Clear**. A line of choices opens above the accounts: **Institution**, **Type**, **Tax** and **Status**. Only the ones that tell your accounts apart are listed. Click one to see what it offers: as many institutions or types as you want, and one answer for the tax treatment and the status, each with how many accounts it leaves.

![The account selector with its Filter line open and Credit Card chosen](images/account-picker-filter.png)

- Every account that matches is ticked and the list shortens to them. An account you open later joins by itself if it matches
- Untick one of them and the report covers only the accounts left ticked; tick it again, before you close the selector, to go back to every match
- Untick the last one and nothing changes yet: the filter stays and the report keeps its last figures until you tick an account. To cover every account again, click **Clear**
- The search box looks through every account. One that the filter leaves out is listed under **Not in this filter**, and ticking it drops the choices and keeps the accounts you ticked
- Only the accounts the selector lists can match. Most reports and widgets list your open accounts, so there an account leaves the filter when you close it. **All Accounts** still counts its history, and [Transactions](transactions.md) and [Investments](investments.md) list closed accounts too
- **Show the other accounts** brings the rest of the list back. Ticking one of those drops the choices and keeps the accounts you ticked
- When nothing matches, the selector reads **No accounts** and the report is empty; it never falls back to all of them
- **Clear** goes back to **All Accounts**

### Saved Account Filters

A set of accounts you use often can be kept under a name and used in every account selector: reports, dashboard widgets, the [Investments](investments.md) page and the cash flow forecast.

- To save one, choose the accounts, by **Filter** or by ticking at least two, then click **Save as account filter** at the bottom of the selector, type a name and choose **Save**. You can also save one from the **Accounts** section of the filter panel on [Transactions](transactions.md#saved-filters) and [Bills & Deposits](bills-and-deposits.md#filtering)
- Saved filters are listed at the top of the selector with the number of accounts each covers. Click one to use it, and click it again to take it off
- To change one, use it, change the accounts, then click **Save as account filter** and choose **Update** with its name on it. Every report and widget that uses it follows
- **Delete**, at the bottom of the selector, removes the one in use after asking you to confirm. Reports and widgets that used it keep the accounts it covered when you last opened them

![The account selector with two saved account filters, one of them in use](images/account-picker-saved.png)

Some places keep a fixed list of accounts: transaction rules, custom and investment reports, Monte Carlo scenarios and the GEM strategy. There a filter ticks the accounts that match now, and an account you open later is not added. Transaction rules and custom reports list the holdings and the cash of an investment account separately, so a filter saved there names only the ones you ticked.

Account filters are kept with your account, so they are the same on all your devices and are part of your [backups](backup-and-restore.md). They are not shown while you act for another person.

### Filtering from Reports to Transactions

You can click most data points -- a bar, a pie segment, a Sankey flow, or a table row -- to open the Transactions page with filters pre-applied, so you can drill down from a summary to the transactions behind it. A payee opens exactly that payee's transactions.

The Transactions page you open this way shows a **Back to report** button, to the left of **Quick Add**. It returns you to the report as you left it: the same period, accounts, tag filter, view, sort and folded sections, scrolled back to where you were. Figures are fetched again, so an edit you made in Transactions shows. Your browser's Back button does the same, apart from the scroll position. The button is there only for that visit: once you go to another page, it is gone the next time you open Transactions.

On the **Income vs Expenses** report, clicking an income or expense bar opens the contributing transactions and split lines for the days of that month included in the report. An uncategorized receipt appears under income and an uncategorized payment under expenses. A salary reversal stays with income, and a purchase refund stays with expenses. For example, if the report covers May 1–14, both bars open May 1–14 in Transactions. Changing the category of selected rows in this view updates only the matching postings, including when you select all matching pages. If a split has an uncategorized +5 receipt and −8 payment, changing its category from the income bar updates the +5 line.

On the **Cash Flow Sankey** report, clicking a transfer flow such as **Savings & investments** or **Debt payments**, or an account under one, opens only the transfers that make up its amount. Each transfer is listed once, on the account in the report. A transfer between two accounts that are both in the report, such as a credit card payment, is not listed, just as it is not drawn. A split transaction shows only its matching transfer lines, such as the principal of a mortgage payment. The line above the filters names the flow; choose **Clear** beside it to see all transactions for the same accounts and dates.

### Partial Figures

Amounts in another currency are converted to your default currency at the exchange rate of each transaction's own date, or at the rate a foreign-currency entry recorded, never at today's rate, so last year's spending reads the same whatever the currency has done since. A transfer between an account in another currency and one in your default currency counts at the amounts it actually moved: 100 USD that arrived as 90 EUR is 90 EUR in every report, even when only the USD account is included. While the receiving side is still an estimate written by an import (the row carries an **Estimated amount** badge until the other account's file is imported or you confirm the amount), its amount is not yet what arrived, so the side that was imported converts at the exchange rate of its own date instead, and is reported as missing a rate when there is none. The estimate itself stays in the totals, and a figure that includes one is marked with a note saying how many estimated amounts it holds; search transactions for `is:provisional` to list them. A transfer line inside a split transaction counts as a transfer of the split's account, exactly like a separate transfer, and the split's other lines count as ordinary income or expenses.

When a figure cannot be worked out completely -- for example an amount in a currency with no exchange rate for its date -- the report says which figures are partial and what is missing (such as the currency to add a rate for on the [Currencies](currency-management.md) page) instead of showing a wrong total. On **Income vs Expenses**, the Savings Rate is a ratio of two totals, so it shows a dash with the reason while any amount is left out; the income, expenses and savings subtotals stay shown and marked as partial.

The figures a report receives are worked out from the converted amounts themselves and rounded once, to your currency's smallest unit (a cent, or a whole yen), so the screen and the AI Assistant read the same figure. A few totals are still added up on the page from the rows it shows, and some exports write whole units, so these can differ by a cent from the report's own figure for now. A headline total is rounded once from the amounts behind it rather than by adding up rounded rows, so it can differ by a cent from the sum of the rows shown above it. A category whose net is smaller than a cent, for example a purchase and its refund struck at two slightly different exchange rates, still appears, at 0.00, rather than disappearing.

---

## Built-In Reports

### Spending Reports

| Report | Description |
|--------|-------------|
| **Spending by Category** | See where your money goes with a breakdown of expenses by category over time. If figures are left out, for example because an exchange rate is missing, the CSV ends with a note that they are partial. |
| **Spending by Payee** | See spending after refunds by merchant. A purchase of 100 and refund of 150 at the same merchant show −50. The total includes every qualifying merchant. If figures are left out, for example because an exchange rate is missing, the CSV ends with a note that they are partial. |
| **Monthly Spending Trend** | View your spending patterns month over month to identify trends. If figures are left out, for example because an exchange rate is missing, the CSV ends with a note that they are partial. |
| **Monthly & Yearly Breakdown** | Expense and income by category, month by month or year by year, with subtotals, a total, and an average per month or per year. Choose **Monthly** or **Yearly** for the columns: the monthly view offers the 3M, 6M, 1Y and YTD ranges, the yearly view 2Y, 5Y, 10Y and All, and both take a **Custom** range. A yearly column covers whole calendar years, so 5Y shows the five years before the current one. Switching between **Monthly** and **Yearly** keeps the dates on screen as a **Custom** range, so a yearly 2025 opens as January to December 2025 by month, and a monthly range opens as the whole calendar years it falls in; **All** and a window the other view would show nothing for keep that view's own range. A category with no parent and no subcategories is a line of its own, in alphabetical order among the parent categories. Spending recorded directly on a parent category is a row inside that parent's section, counted in its subtotal; only uncategorized transactions are left under **Other expenses** or **Other income**. Switches turn on **Summary only** (just the Summary at the bottom), **Include current month** (**Include current year** in the yearly view), **Show percentages**, and **Highlight deviations** (months or years well above or below the category's average). Transfers are listed separately, click **Income**, **Expenses**, or **Transfers** to fold that group down to its total, and a cell opens its transactions A category cell with offsetting postings shows a clickable zero. An empty cell has no link. If exchange rates are missing, the CSV includes the same note as the report. **Export** offers **CSV**, with every category as numbers for a spreadsheet, and **PDF**, which prints the table as it is on screen, with the same sorting, folded groups and switches, and names the selected accounts and tag at the top. A range with too many columns for one page continues on the next, with the category names repeated. |
| **Year Over Year Comparison** | Compare income, expenses, and savings across whole calendar years: **2Y** to **5Y** end with the current year (the arrows step the window back a year at a time), **All Time** starts at your first year with transactions, and **Custom** takes a start and an end year. Changes posted to an asset’s configured valuation category are excluded. If figures are left out, for example because an exchange rate is missing, the CSV and PDF say that they are partial. |

In **Monthly & Yearly Breakdown**, the **Transfers** group lists money moved between your own accounts, outside income, expenses and the balance. A transfer that holds a [Transfer category](categories-and-payees.md#categories-on-transfers) is listed first under that category, with an outgoing and an incoming row and the category's subcategories nested, so a regular contribution between two accounts you included still shows what moved. Every other transfer, including one that holds an Income or Expense category, stays in its per-account row. Each side of a transfer is counted once, so the group's total does not change. A side in an investment account's securities holdings, or one an investment transaction created, is left out, whether it is a whole transfer or a line of a split, as the Cash Flow report leaves it out.

![The Transfers group of the Monthly & Yearly Breakdown, with a Transfer category's outgoing and incoming rows above the per-account rows](images/report-monthly-breakdown-transfers.png)

In **Spending by Category**, a refund reduces spending in the expense category assigned to it. A purchase of 100 and a refund of 150 show **−50** for that category. A full refund shows **0** and the category stays visible. A refund received this month can therefore give the month negative spending even when the purchase was in an earlier month. Monthly Spending Trend and the assistant’s category breakdown include that credit. Monthly Comparison shows the change in money and leaves percentage growth unavailable when the previous month had a net refund. The monthly spending trend returned by the assistant and MCP includes up to ten category rows. Its monthly total includes every eligible category. **Uncategorized** counts only the money that went out: an uncategorized receipt is income, as Income vs Expenses shows it, so it never lowers Uncategorized spending. With 700 of uncategorized payments and 200 of uncategorized receipts, Uncategorized shows 700, the same expenses Income vs Expenses and Monthly Comparison show.

![The Spending by Category report](images/report-spending-category.png)

If you have [category groups](categories-and-payees.md#category-groups), **Spending by Category** has a category-group filter and a **By category / By group** switch. The filter keeps only spending in the groups you pick; **No group** keeps spending in categories with no group, and uncategorized spending. A category with no group of its own takes its parent's group. **By group** shows one row per group, with its total and share as Monize works them out, and the chart, table and CSV show groups in place of categories. Clicking a group opens the transactions of its categories in Transactions. When that list cannot be exact, for example for a group holding uncategorized spending, or one whose category has a subcategory in another group, the row is not clickable. The filter and the switch are not remembered between visits.

#### Investment Fees, Taxes and Income in Category Reports

A fee or a tax on an [investment transaction](investments.md#fees-and-taxes) that you gave an Expense category counts as spending in that category, in **Spending by Category**, the **Monthly & Yearly Breakdown**, **Income vs Expenses**, **Cash Flow**, the category's page and the [budget](budgets.md#category-list) of a line that names the category. A distribution that you gave an Income category counts as income in that category, at its gross amount (the dividend before its taxes came off), in **Income by Source** and the same reports. A fee, a tax or a distribution with no category counts in none of these reports, and the cash deposit of a distribution never counts by itself: only the categories on the investment transaction do, so nothing is counted twice.

> [!NOTE]
> A trading fee or tax on a buy, a sale or a reinvestment is seen in two places. It is an expense in its category, and it is also inside the investment's cost basis or realized gain, because the cost basis includes what you paid to buy and the proceeds of a sale are after what you paid to sell. Monize does not add the two: giving a charge a category, or taking it away, changes no cost basis, no gain and no balance. **Spending by Category**, the **Monthly Category Breakdown**, **Income vs Expenses**, **Cash Flow**, the **Cash Flow Sankey**, a category's own page and each budget line say how much of their figure is trading fees and taxes ("Of this, $6 is investment trading fees and taxes, which are also inside your investment cost basis and realized gains"). The other side says it too: **Realized Gains & Losses**, the capital gains of **Dividend Income**, the investment report, the **Investment Transaction History** and a security's own page note that gains and cost basis are after fees and taxes, and that a fee or tax you gave a category also appears in your category reports. The taxes withheld from a dividend are in no cost basis and no gain, so they are not noted this way.

![The Monthly & Yearly Breakdown report](images/report-monthly-breakdown.png)

### Income Reports

| Report | Description |
|--------|-------------|
| **Income vs Expenses** | Compare your income to expenses and track your savings rate over time. If figures are left out, for example because an exchange rate is missing, the CSV ends with a note that they are partial. |
| **Income by Source** | See income after reversals by source. Receiving 100 and reversing 150 against the same source shows −50. An exact reversal leaves a visible zero row. If figures are left out, for example because an exchange rate is missing, the CSV ends with a note that they are partial. |
| **Cash Flow Statement** | Detailed view of money coming in and going out across all accounts |

![The Income vs Expenses report](images/report-income-expenses.png)

If you have [category groups](categories-and-payees.md#category-groups), **Income vs Expenses** has the same group filter, and a **By group** view that lists each group's income, expenses and net for the whole period, with the report's own total beneath. A group with a missing exchange rate is marked partial on its own and does not affect the others. Clicking a group opens the Transactions page over the report's accounts and whole period, narrowed to that group with a `group:` search term (**No group** uses `-group:*`). A group whose name holds a `*`, or is too long for a search, is not clickable. The filter and the switch are not remembered between visits.

#### Including Realized Capital Gains

**Income vs Expenses** keeps investments out of income and expenses: buying or selling a security is not spending or earning. To see your whole financial result for a period, turn on **Include realized capital gains and losses**, on its own row under the report's controls. The report then shows:

| Figure | What it is |
|--------|------------|
| **Total Income** and **Total Expenses** | Your income and expenses, exactly as without the switch |
| **Operating Result** | Income less expenses (the Savings figure) |
| **Realized Capital Gains** | The sales in the period that made a gain |
| **Realized Capital Losses** | The sales in the period that made a loss, as a negative amount |
| **Total Realized Result** | The operating result plus the realized gains and losses |

For example, income of 50,000 and expenses of 45,000 give an operating result of 5,000; with 8,000 of realized gains and 2,000 of realized losses the total realized result is 11,000. The chart draws the realized gains and losses beside each month's income and expenses, with the total result in place of savings, and the table, the CSV and the PDF carry the same columns. Unrealized gains and losses (a holding's change in value you have not sold) are never included.

The gains are the ones the **Realized Gains & Losses** report shows, in your reporting currency, counted on the date of each sale. While the switch is on, the account selector also offers your investment accounts, so you can choose which accounts' sales count; with **All Accounts** every account's sales do. Turning the switch off leaves the investment accounts you chose saved for the next time it is on. A sale whose gain cannot be worked out (shares added with no cost, or a missing exchange rate) is left out, the realized figures are marked partial, and a note under them names the securities and the missing rates and links to the **Realized Gains & Losses** report. A trading fee or tax you gave a category is both an expense and inside a gain, as described [above](#investment-fees-taxes-and-income-in-category-reports), and the report says how much of the expenses it is.

Monize remembers the switch in your browser. A sale belongs to no category group, so realized gains are left out while a category group filter is set or the **By group** view is shown, and a note beside the switch says so. The **Include tagged transfers** stacking switch is hidden while realized gains are shown.

#### Tag Breakdowns

In **Cash Flow Statement**, **Spending After Refunds by Category** shows the net for each expense category. A 100 purchase and a 150 refund in the same category appear as −50 on screen and in the PDF. The cash inflow and outflow summaries still describe money moving in and out.

**Income vs Expenses** and **Cash Flow Statement** can split their figures by a [tag key](tags.md#keyvalue-tags). Choose a key in the **Tag key** list (for example `project`; **None** removes the breakdown again) and the report adds a breakdown with a tab for each of the key's values (and one for untagged rows), showing that value's income, expenses, tagged inflows and outflows, **Balance**, and **Balance %**. Tick **Include tagged transfers** to count transfers that carry the tag as well.

![Income vs Expenses broken down by the values of a tag key](images/report-tag-breakdown.png)

**Spending by Category**, **Income by Source**, **Budget vs Actual**, and **Monthly & Yearly Breakdown** can instead focus on a single **Tag value**: choose a key in the **Tag key** list, then the value. They then show the **Available funds** for that value (its income plus the transfers tagged with it) next to what was spent. In **Spending by Category** and **Monthly & Yearly Breakdown**, choosing a value also narrows the report's own rows to transactions tagged with it. A tag on a single split line counts that line only. **All values** shows every row. Investment activity carries no tags, so it is left out while a value is chosen.

### Net Worth Reports

| Report | Description |
|--------|-------------|
| **Net Worth Over Time** | Track your total net worth including all accounts, assets, and liabilities. The **Bar style** switch shows each month as one **Net worth** bar or stacked **By account type** |
| **Account Balances** | See what every account was worth on any date you pick (**Balance as of**), grouped by assets and liabilities, account type, institution, open or closed, or favourite, and sorted by name or balance. Filters narrow it to some institutions, account types, or statuses. The CSV export writes each balance as a number in its account's own currency, with the currency in a column beside it |

![The Net Worth Over Time report](images/report-net-worth.png)

### Tax Reports

Payroll deductions with yearly maximums are tracked on the [Taxes](taxes.md) page.

| Report | Description |
|--------|-------------|
| **Tax Summary** | The categories you include on tax reports for one tax year, grouped by treatment, tax form and line, with receipt coverage (see [Tax Summary](#tax-summary)) |
| **Payroll Deductions** | For each payroll deduction category, the year's total against its maximum, paycheque by paycheque, and every year on record. Pick the **Year** to show. Until you have set up a payroll deduction rule, it offers **Open Payroll Deductions** |

#### Tax Summary

The Tax Summary lists only the categories you have included on tax reports. To include one, edit the category on the [Categories](categories-and-payees.md) page, tick **Include on tax reports** and choose its treatment: Taxable income, Non-taxable income, Deductible expense, Tax credit, Tax paid or Informational. A deductible expense or tax credit can carry a percentage, such as 50 for client meals, and the category can name the tax forms, lines and copies it belongs to, one or several. Forms and lines are kept under [Tools > Taxes > Tax forms & lines](taxes.md#tax-forms-and-lines). The report toolbar has a **Manage tax forms & lines** link to that page, and the page links back to the report.

Pick the year with **Tax year**. The year starts on the date set under **Tax year starts on** in [Settings](settings-and-security.md#dates--numbers): a year starting 1 January is labelled 2026, and one starting 6 April is labelled 2026-2027 and runs from 6 April 2026 to 5 April 2027. The report opens on the tax year that holds today.

![The Tax Summary report for a tax year: summary cards for taxable income, deductions and tax credits claimable and tax paid, above one section per treatment listing the T1 General form, its lines and their categories with receipt coverage](images/report-tax-summary.png)

| Part | What it shows |
|------|---------------|
| **Summary cards** | Taxable income, non-taxable income, the deductions and tax credits you can claim (with the amount recorded beneath each), and tax paid |
| **Sections** | One card per treatment, with its **Total**, and its **Claimable** amount for deductible expenses and tax credits. Click a card's heading to fold it away |
| **Forms and lines** | Inside each section, each form (and copy, such as "T2125 (copy 2)") lists its lines, and each line its categories. Categories with no form appear under **Unassigned**, last; categories with a form but no line appear under **No line**. A category on several lines appears under each of them, and each form and each section counts it once, so a section's total is not the sum of its forms' when a category is on more than one form. The CSV likewise has a row for each line a category is on, so do not add up its amounts across lines. Use the arrow beside a form or line to fold it |
| **Percentage** | A category with a percentage shows it beside its name, and its claimable amount is its total times that percentage. A refund lowers its category |
| **Receipts** | Each line and category shows how many of its transactions have a receipt or other attachment, such as "12 of 15 with receipts". When some are missing the pill is a link that opens those transactions only, using the search `-has:attachment` |

Click a line or category to open its transactions for the tax year on the Transactions page. A transfer, such as an RRSP contribution, counts once, on the account it leaves.

A [retirement plan](taxes.md#plans-and-the-tax-summary) contribution kind that has a tax treatment is reported on its own tax line, marked **Retirement plan**, in place of the categories its transactions would otherwise count under. It shows the plan and kind name, such as "Ken's RRSP: Contribution", and counts the contributions made in the plan's contribution window for that tax year. When that window is not the tax year (an RRSP year that runs to 1 March of the next year, say), the dates follow the name and a note above the sections says so. A line with a plan on it is not a link, and neither is the plan's receipt pill; click the plan itself to open its contributions in the Transactions page. When only some of a category's transactions belong to a plan, the category stays with the rest and is marked with how many more are **counted in a retirement plan**; its link lists them all. A kind with no treatment is not listed here, and its transactions stay under their own categories.

A transfer under a deductible expense or tax credit category counts only when it moves money from an ordinary account into one marked **Tax-advantaged** in its [account settings](accounts.md#creating-an-account), such as chequing to your RRSP. A withdrawal from the RRSP, or a move between two tax-advantaged accounts such as an RRSP to a TFSA, never counts, even under the same category. (A retirement plan works differently: a transfer out under the category or payee of one of its kinds lowers that kind's amount, unless the kind counts [only transfers into the plan](taxes.md#creating-a-retirement-plan).) A transfer between two accounts that are not marked, or into an account that belongs to someone else, is left out too, and a note above the sections counts those transfers and links to **Accounts** so you can mark your RRSP, IRA, HSA or similar account. Income, tax paid and informational categories count their transfers on the account they leave, whichever accounts they are.

A category's tax form line can require tags (**Only when tagged** in the category's Tax section, or under Tax forms & lines). Under such a line the category shows **Only when tagged** with the tags, and its figure there counts only the transactions, or split lines, carrying one of them, so the same category can show a different amount on another line. Opening the line or the category in the register filters on those tags too; a line whose categories require different tags opens nothing, because one register filter cannot show them all. A line can also count only some payees, or all but some (**Payees counted**). The category then shows **Only for** or **All payees except** with the payees, and opening it in the register filters on those payees too. A category shown as **Counted by more than one payee rule** is on the line through two of its tax form lines with different payee rules (one of their lines was deleted); it opens nothing, because one register filter cannot show both. A transaction no line of its category counts is left out of every figure. The CSV has an **Only when tagged** column and a **Payees counted** column.

When nothing in the year belongs to a tax-included category, the report explains how to include categories, with links to **Categories** and to **Tax forms & lines**. Below the sections, a note counts the income and expense categories with transactions in the year that are not included on tax reports, so you can review them.

A figure in a currency with no exchange rate for its date is left out and the figure is marked as partial: a section reads **Known subtotal** instead of **Total**, and the note names the currency to add a rate for on the [Currencies](currency-management.md) page. The **CSV** export has one row per category and retirement plan, with its form, copy, line number, line name, treatment, percentage, amount, claimable amount, transactions and transactions with receipts; an amount that could not be converted is left empty and the **No rate for** column names the currency. A plan's row also has the first and last day of its window in the last two columns.

### Debt & Loans Reports

| Report | Description |
|--------|-------------|
| **Debt Payoff Timeline** | Visualize your debt reduction progress with projections for payoff dates. Shows balance over time with historical payments and projected payoff, payment breakdowns (principal vs interest), and summary metrics including estimated payoff date. Supports multiple payment frequencies and Canadian mortgage calculations. |
| **Loan Amortization Schedule** | Detailed payment schedules for mortgages and loans with principal vs interest breakdown for each payment period |
| **Credit Utilization** | See how much of your available credit you are using across credit cards and lines of credit. |
| **Loan Overpayment Simulator** | Pick a loan and model extra payments to see how much sooner it would be paid off and how much interest you would save. Includes an account selector across all your debt accounts and mirrors the loan detail page's simulator (rendering the revolving view for a line of credit). |

> **Note:** The debt and loan reports work with Loan, Mortgage, and Line of Credit accounts; Credit Utilization also covers credit cards.

#### Loan Detail Page Tools

Beyond the reports above, each loan, mortgage, and line of credit has a dedicated **account detail page** with interactive planning tools. (The Loan Overpayment Simulator report embeds these same tools with an account selector.)

| Tool | What it does |
|------|--------------|
| **Overpayment Simulator** | Model extra payments and see how much sooner the loan would be paid off and how much interest you would save. Supports a recurring extra payment (with optional start and end dates, at a chosen frequency) plus up to 50 one-off lump sums, and surfaces a detected-extra-principal hint from your payment history that you can apply with one click. A payoff timeline chart compares the baseline projection against your overpayment scenario. Simulations never change your scheduled payments. |
| **Goal-Seek** | Work backwards from a target instead of guessing an amount. Choose **"save $X of interest"** or **"be paid off by this month"**, and the simulator solves for the recurring extra payment that hits it -- the solved amount drops straight into the simulator so the schedule, chart, and savings cards all recompute at once. Targets already met report zero needed; unreachable targets say so. |
| **Saved Scenarios** | Save and name overpayment scenarios per loan so you can revisit and compare different payoff plans over time. Scenarios can be loaded (click a row), renamed, and deleted. Once you have saved more than one, a **scenario comparison chart** draws each as an arc from today to its payoff date, its height being the interest it saves versus paying the minimum (narrower and taller is better) -- with an interactive legend and a tooltip reporting each scenario's real interest saved and payoff date. The panel exports **CSV** and a **PDF** report (headline cards, the chart, and the comparison table). |
| **Impact of Overpayments Made** | A past-impact section showing how the payments you have already made compare to the original contractual schedule -- extra principal already paid, time already saved, and interest already saved. |
| **Rate History** | Track interest-rate changes over the life of the loan. Add, edit, and delete rate changes with an effective date; when a rate changes you can keep the current payment (shifting the payoff timeline), set a new payment amount, or recalculate the payment to stay on schedule. A **Detect** button infers past rate changes from your payment history -- including loans where the bank books interest separately from principal -- and entries are badged as **Manual**, **Inferred**, or **Initial**. Detection is **non-destructive**: your account's own rate and payment are set only in the edit form and are never silently overwritten, and when a rate change would affect a linked scheduled payment, Monize shows a before/after preview and asks permission first. |

> **Exports:** The Loan Schedule, Rate History, and scenario comparison **export to CSV** from the loan detail page, and the payoff comparison chart exports to **PNG**.

### Investment Reports

Monize includes 14 investment reports for comprehensive portfolio analysis.

| Report | Description |
|--------|-------------|
| **Investment Performance** | Track portfolio returns, gains/losses, and asset allocation over time. Shows current portfolio value and cost basis, and the **Gain/Loss** and **Return** over the period you pick (1D, 1W, MTD, 1M, 3M, YTD, 1Y, 2Y, 5Y, All Time or Custom). Each period is measured from the closing value before it starts, so November is measured from the 31 October close. The periods are calendar periods, so the report's 1M is the current month, not the Investments page's last 30 days. The holdings table gives each security's Gain/Loss and Return for the same period, including its dividends and the buys and sells in it, plus its **% Change** (the price move alone). A position sold during the period still gets its own row, so the rows add up to the period's total. The return chart has a **Portfolio / By account / By security** switch. **Portfolio** draws one line, the cumulative time-weighted return of the whole portfolio, so deposits and withdrawals do not show as steps; **By account** draws one line per investment account (up to 25) from a shared start day; **By security** compares individual securities. A line that cannot be measured over the period is left out and the reason is shown instead of a partial line; the last point of the Portfolio line equals the period's **Return**. In any of the three, **Add a market index** overlays one or more benchmarks (such as the S&P 500) as dashed lines, rebased to 0% on the chart's first day, exactly as on the Security Performance report; an index with no prices for the period is listed with the reason instead. |
| **Gains, Dividends & Interest** | Track capital gains and losses (realized and unrealized) alongside dividend and interest income, by month, by day, or by security |
| **Sector Weightings** | Analyze portfolio sector exposure from individual stocks and ETFs, with drill-down showing direct stock vs ETF exposure per sector |
| **Realized Gains & Losses** | Track realized gains and losses from sold securities for tax planning and performance review, with proceeds, cost basis, and transaction counts. The summary is grouped by security, or by date in months or years (Monize picks months or years from how long the period is, and you can switch); the grouping sits on its own row under the account and date selectors, and the **Bar**/**Table** switch stays beside the refresh and export buttons. A sale's proceeds and a purchase's cost basis are after the fees and taxes on them; a fee or tax that you gave an Expense category also appears in the [category reports](#investment-fees-taxes-and-income-in-category-reports) |
| **Portfolio Value Over Time** | Visualize total investment portfolio value with historical trends, period returns, and portfolio breakdown. Offers a Total view and a **By-security** stacked-area view (each holding plus a cash band and a rolled-up "other securities" band), a per-security **table view**, **CSV export**, and works across **intraday 1D/1W/1M** ranges as well as longer periods. Like the Investments page chart, it separates the **Value Change** from the **Investment Result**, which leaves out your deposits and withdrawals. |
| **Investment Transaction History** | Complete history of all investment transactions with filtering by action type (buy, sell, dividend, etc.), account, and date. Each transaction shows its quantity, price, **Fees/Taxes** and total; a CD or bond redemption's total includes the accrued interest paid with it |
| **Asset Allocation** | See what makes up each slice of your current portfolio, **by security**, **by asset class** or **by country** (see below) |
| **Security Type Allocation** | View portfolio allocation by asset type (stocks, ETFs, mutual funds, bonds) with drill-down into individual holdings |
| **Geographic/Exchange Allocation** | Analyze portfolio geographic exposure by region, by exchange, or by country (looking through funds to their holdings, with uninvested account cash as **Cash**), with bar chart and pie chart views |
| **Dividend Yield & Growth** | Track portfolio dividend yield, per-security yields, year-over-year growth, and payment frequency analysis |
| **Security Performance** | Deep dive into a single security with price history chart (including buy/sell markers), transaction history, and dividend history. You can also select **multiple securities and market indexes** (such as the S&P 500 or the S&P/TSX Composite) **to compare**, or switch to an **All securities** view that draws every active security's cumulative percent return on one chart -- each rebased to 0% at its first available price, so holdings at different price levels and currencies share a single axis. The comparison chart **exports to PDF**, and the report supports account-type and text filters. |
| **Currency Exposure** | Understand currency risk with portfolio allocation by currency, showing native and converted values with exchange rate details |
| **Monte Carlo Simulation** | Project future portfolio outcomes with thousands of randomized return paths and a saved-scenario library (see below) |
| **GEM Strategy** | Track the Global Equities Momentum signal, why it changed, and whether your portfolio matches it (see below) |

![The Portfolio Value Over Time report](images/report-portfolio-value.png)

![The Security Performance report](images/report-security-performance.png)

A security's **Fees and taxes** figure adds up the lines of each investment transaction, and a gain is after them. The income an investment report shows, such as a dividend in **Dividend Yield & Growth** or **Security Performance**, is what the security paid, before the taxes withheld from it; a gain or a return is measured on what was deposited, because the tax withheld from a dividend never arrived.

Investment reports have a **Refresh** button beside the export button to fetch the latest security prices first.

#### Asset Allocation Report

The **Asset Allocation** report shows your current portfolio three ways: **By security**, **By asset class** and **By country**. It opens from the Reports page, or from a slice of the [Asset Allocation chart](investments.md#asset-allocation) on the Investments page, which opens that slice for the same accounts.

![The Asset Allocation report, with a class opened](images/report-asset-allocation.png)

Click a slice, on the chart or in the list under it, to see what makes it up:

- **By security** lists the accounts that hold the security. **Cash** lists your cash accounts.
- **By asset class** and **By country** list the securities in the slice. A fund that is split between several shows only the **Portion** that counts here, beside its **Full value** and the **% counted**. The uninvested cash in your investment accounts is listed under **Cash**.
- **Other** opens into **Smaller slices**, which you can open in turn, and **Not classified**, which says why each security is there: for example, no split is saved on it, or its split adds up to less than 100%.

The items in a slice always add up to it. Your own names for countries and regions are kept as you typed them.

Values are in your reporting currency at the current exchange rate. If a holding has no price, or no exchange rate, the report shows the **Known Value** instead of the total and names what is missing. When your investment cash is a net debt, it is noted under the total rather than drawn. **By security** also leaves out short positions and names them.

Choose accounts at the top; the report remembers them for next time. Accounts that came with a link from the Investments page apply to that visit only. Export to **CSV** for every item in every slice, or to **PDF** for the chart, the slices, and the items of the slice you have open.

#### Monte Carlo Simulation

The Monte Carlo report projects how a portfolio could grow (and be drawn down) by running thousands of randomized market paths.

1. Pick a saved scenario from the **Scenarios** list, or click **New**
2. Fill in the scenario inputs:
   - **Scenario name** and the **Investment accounts** to model
   - **Starting value**, or tick **Use current balance on each run** to start from the accounts' value
   - **Contribution phase** -- **Years**, **Annual contribution**, and **Contribution growth**
   - **Withdrawal phase** -- **Years**, **Annual withdrawal** (in today's money, grown with inflation), and an optional **Target (today's value)**
   - **Additional cash flows** -- **+ Add cash flow** for one-time or recurring inflows and outflows, such as a pension or a home purchase, where a recurring flow can be adjusted for inflation (a one-time flow is in the money of its year)
   - **Return assumptions** -- **Specify expected return** (with **Expected return** and **Volatility**), or **Use historical returns from selected accounts**; plus **Inflation** and the number of **Simulations**
3. Click **Run simulation**

The results show the **Median final** value, the **10th–90th percentile** range, the **Probability of Depletion**, and, with a target, the **Probability Above Target**, over a fan chart of the projected portfolio value (switch to **Table** for the figures by year) and a **Performance Summary**. Tick **Show in today's value** to adjust for inflation.

![A Monte Carlo simulation, with its projected portfolio value and the odds of running out](images/report-monte-carlo.png)

A closed account that a saved scenario still names appears in the **Investment accounts** picker marked "(closed)", so you can remove it; Monize refuses to delete an account while a scenario names it.

Click **Save scenario** to keep the inputs, or **Save as...** to keep them under a new name. After a run, **Edit inputs** reopens the inputs and **Run again** reruns the scenario. To compare scenarios, click **Compare** under the Scenarios list, tick two to four scenarios, and click **Compare selected**: the comparison page runs them side by side and offers **Download CSV**.

#### GEM Strategy

The **GEM Strategy** report follows the Global Equities Momentum strategy: at each evaluation it compares the 12-month returns of US equities (the S&P 500), developed markets outside the US, emerging markets, and a safe asset, and names the one asset to hold. Assign an instrument to each role and one or more of your investment accounts in **Settings**; the tabs then show the **Overview** (the current signal, your portfolio against it, and what to transfer), the **Signals** history, **My portfolio**, and a **Backtest**. You can keep several scenarios and switch between them. A change of signal can also send you a notification.

### Insights Reports

| Report | Description |
|--------|-------------|
| **Recurring Expenses Tracker** | Identify subscriptions, memberships, and recurring charges. Asset revaluations are excluded from payment counts and from the history used to estimate monthly spending. If figures are left out, for example because an exchange rate is missing, the CSV and PDF say that they are partial. |
| **Spending Anomalies** | Detect unusually large transactions and spending spikes. Large-purchase detection starts at ten qualifying payments and counts the eligible parts of a split purchase together as one payment. The spending history excludes entries in configured asset valuation categories |
| **Weekend vs Weekday Spending** | Compare net spending by posting day. Refunds reduce spending on their posting date, even if the purchase was earlier. A split purchase counts once in the transaction count and average, even across categories. In By Category, expand a parent to see the amounts posted to each category. Income-category reversals and asset revaluations are excluded from spending and transaction counts |
| **Monthly Comparison** | Compare any month to the previous month across income, expenses, net worth, and investments. A net refund in the earlier month leaves the expense change in money without a percentage. If a month lacks an exchange rate, the report and PDF label the converted subtotal and withhold the comparison |
| **Cash Flow Sankey** | See where your money came from and where it went: income flowing into spending, savings, investments and debt payments, with what was left over or drawn from your balances. Each part of the diagram shows its amount beside its name; with subcategories shown on a narrow screen, scroll the diagram sideways to see all of it. A subcategory refunded more than was spent shows a negative amount on the diagram. A purchase of 100 and a refund of 150 show 50 coming in, labelled as an expense refund. A refund of 100 leaves a zero row in the table and exports. The **Detail** switch shows categories or subcategories; click a flow to open its transactions. Each side's total is shared out between its flows so the diagram adds up exactly, which can leave a category a cent off the same category in Spending by Category or Income by Source; the report says so under the diagram |
| **Foreign Currency Transaction Fees** | Track the foreign-transaction fees charged by accounts that apply a conversion fee. See [Currency Management](currency-management.md#foreign-transaction-fees) |

![The Cash Flow Sankey report](images/report-cash-flow-sankey.png)

![The Foreign Currency Transaction Fees report](images/report-foreign-currency-fees.png)

### Maintenance Reports

| Report | Description |
|--------|-------------|
| **Uncategorized Transactions** | Find and categorize transactions that are missing categories |
| **Duplicate Transaction Finder** | Identify potential duplicate entries that may need review or deletion |

#### Duplicate Transaction Finder

The **Duplicate Transaction Finder** groups transactions that look like copies of each other within the date range you pick (**1M** up to **10Y**, or **All Time**). **Sensitivity** sets how many days apart two copies may be. Each group carries a confidence level:

- **Very high** -- same account, date, exact amount, payee and category (two uncategorized transactions count as the same category; split transactions never reach this level, since their lines may differ)
- **High** -- same date, amount and payee
- **Medium** -- same date and amount, or same payee and amount within a few days
- **Low** -- same amount within a few days

Each transaction shows its date, payee, description, category, account and amount, and whether it is **Cleared** or **Reconciled**. Click a transaction to open it on the Transactions page.

**Potential Impact** is what the extra copies add up to in your default currency, each copy converted at the rate its foreign-currency entry recorded, or else at the exchange rate of its own date. When a copy is in a currency with no exchange rate for that date, the figure shows what could be converted, marked with an asterisk.

To remove duplicates without leaving the report:

1. Under **Select duplicates**, click a confidence level. Every extra copy in each group at that level is ticked, and one copy per group is left unticked: a reconciled copy first, then a cleared one, otherwise the earliest. Reconciled copies are ticked like any other (history imported from Microsoft Money arrives reconciled), except while **Lock reconciled transactions** is on, when a reconciled transaction is never ticked for you because it cannot be deleted.
2. Untick anything that is not a duplicate, or tick individual transactions yourself. **Clear selection** starts over.
3. Click **Delete selected**, check the count in the confirmation, and click **Delete**. The confirmation warns you when every copy in a group is ticked, so no original would remain.

The report then reloads without the deleted transactions. If **Lock reconciled transactions** is on in [Settings -> Preferences](settings-and-security.md#preferences), a selection that includes a reconciled transaction you ticked yourself is refused as a whole and nothing is deleted.

### Bills Reports

| Report | Description |
|--------|-------------|
| **Upcoming Bills Calendar** | Visual calendar of scheduled transactions and upcoming bill due dates. The **Overdue** and **This Month** counts include every scheduled item, while their amounts add up only the bills: transfers, deposits and investments are left out. The export's **Type** column says which each row is |
| **Bill Payment History** | Track payments for recurring bills and scheduled transactions. A valuation change with the same payee and amount does not settle a bill |

### Budget Reports

| Report | Description |
|--------|-------------|
| **Budget vs Actual** | Compare your budgeted amounts to actual spending over time across all categories. **By Category** adds the **Annual Budget vs Actual** table for a whole year (see [Budgets](budgets.md#annual-budget-vs-actual)) |
| **Rolling Annual Forecast** | The whole year month by month: what happened in the finished months, the budget for the current month and the rest, and optionally the investment gains and losses you have realized (see [Budgets](budgets.md#rolling-annual-forecast)) |
| **Budget Health Score** | Get a 0--100 health score for your budget with detailed per-category impact analysis, for the current month or any period you pick (the budget and spending of every month in it are added together and scored as one) |
| **Seasonal Spending Patterns** | Discover seasonal trends and high-spending months across your budget categories |
| **Budget Trend** | Line chart showing total budgeted vs total actual spending over the period you pick, to track improvement |
| **Category Performance** | Table showing each category's budget performance over multiple months. The trend follows the direction of change even when earlier refunds made usage negative |
| **Savings Rate** | Track your savings rate (income minus expenses divided by income) over time vs your target |
| **Health Score History** | Line chart of monthly budget health scores showing your financial trajectory over time |
| **Flex Group Analysis** | Stacked bar chart for each flex group showing component categories with group limit reference |
| **Seasonal Spending Map** | Heatmap grid showing 12 months across all categories to identify seasonal spending patterns |

![The Budget Health Score report](images/report-budget-health-score.png)

> **Note:** Budget reports need at least one budget. For more details, see [Budgets](budgets.md#budget-reports).

---

## Custom Report Builder

Create your own reports with flexible filtering, grouping, and visualization options. Click **New Report** on the Reports page and choose:

- **Standard Report** -- a report over your transactions (described here)
- **Investment Report** -- a table of your holdings (see [Custom Investment Reports](#custom-investment-reports))

![The Create Custom Report page](images/custom-report-builder.png)

### Report Configuration

| Section | Setting | Options |
|---------|---------|---------|
| **Basic Information** | **Report Name** | A descriptive name for your report |
| | **Description (optional)**, **Icon**, **Background Color** | How the report's card looks on the Reports page |
| **Visualization** | **View Type** | Table, Line Chart, Bar Chart, Pie Chart, or Pivot Table |
| | **Group By** | No Grouping, Category, Category group, Payee, Year, Month, Week, Day, or Tag (not shown for a Pivot Table, which has its own layout; see [Pivot Table](#pivot-table)) |
| **Table Configuration** (Table only) | **Columns to Display** | Which columns the table shows. In a list of individual transactions, **Amount (account currency)** shows each row's amount in its own account's currency, unconverted and followed by its currency code (for example `100.00 USD`), beside **Amount** in your default currency; it has no total, since its rows can be in several currencies. A transaction with no exchange rate for its date stays in the list, so you can still match it against a statement: its **Amount** shows a dash and the total is marked as partial. **Amount (original currency)** shows what a transaction entered in a foreign currency was entered as, with its currency code in the same way (for example, a hotel bill paid in euros from a Canadian-dollar account); other rows show a dash, and so does each line of a split transaction, since only the whole transaction was entered in that currency. It has no total either |
| | **Sort By** / **Sort Direction** | Default or any column, Ascending or Descending |
| **Time Period** | **Timeframe** | Last 7 Days, Last 30 Days, Last Month, Last 3 Months, Last 6 Months, Last 12 Months, Last Year, Year to Date, or Custom Range (with **Start Date** and **End Date**) |
| **Aggregation Options** | **Metric** | No Aggregation, Total Amount, Transaction Count, Average Amount, or Budget Variance |
| | **Direction** | Both, Incoming, or Outgoing |
| | **Category Type** | All, Income, Expense, or Uncategorized |
| | **Include transfers** | Count transfers between your accounts |
| | **Transfer Measure** | None (income and expenses), Outgoing transfers, Incoming transfers or Net transfers: reads transfers instead of income and expenses, by [Transfer category](categories-and-payees.md#categories-on-transfers) when you group by category |
| | **Add to favourites** | Star the report as soon as it is created |

Click **Create Report** to save it. It then appears on the Reports page under **Custom**.

#### Direction and Category Type

**Direction** selects money moving into the account (Incoming), out of it (Outgoing), or in either direction (Both). **Category Type** selects postings by the type of their assigned category. Each line of a split transaction uses its own amount and category. You can combine the two filters. For example, **Incoming + Expense** selects refunds credited to expense categories.

- With **No Grouping** and **No Aggregation**, the report lists individual postings with their signs. With **Include transfers** ticked it is the **Net cash movement**: a transfer between two accounts you both included shows as a negative and a positive row that cancel out, and a transfer with only one side in the report counts only that side. A transfer between accounts in two different currencies counts at the amounts it actually moved when one side is in your default currency: the other side converts to what was received or sent, even when only one of the two accounts is in the report, so both sides cancel out. Until the receiving side of an imported transfer is confirmed by importing that account's file or by choosing **Confirm amount** on it (until then the row carries an **Estimated amount** badge, and you can list such rows with `is:provisional`), the other side converts at the exchange rate of its own date instead, so the two sides can leave a difference. A transfer between two currencies that are both different from your default currency is the exception: each side is converted at the exchange rate of its own date, so the two sides can leave a small difference.
- **Total Amount** shows the signed sum of the selected postings. Money coming in raises the total, and money going out lowers it. A purchase of 100 in September and its full refund in October show as −100 and +100 by month, with a total of 0 for both months. With **Include transfers**, the headline reads **Net cash movement** and each matching leg contributes its signed value. If a transaction appears under several tags, each tag shows its activity and the headline counts each underlying amount once.
- Grouped **No Aggregation** shows the signed sum for each group. **Average Amount** divides the signed sum by the count for the group. For example, with both sides of a 1,000 transfer and a fee of 20 in one category, the grouped sum is −20 and the average over the three postings is −6.67. With **Transfer Measure** set to **None**, the overall Average Amount counts each bank transaction once across all groups. For example, a purchase split into −60 and −40 and a refund of +30 average −35 across two transactions. A category filter selecting only the −60 line and the refund gives −15. Adding a second tag to a purchase keeps the overall average the same.

Pie slices are sized by absolute value. For example, budget variances of +60 CAD and −60 CAD have equal slices and a total of 0 CAD. On a signed pie, positive amounts use cool colours and negative amounts use warm colours. Use the legend to read amounts or open transactions with the keyboard. Rows with a zero amount or a missing exchange rate remain in the legend even when they have no visible slice. When there are more than 15 nonzero values and they all have the same sign, the pie shows the 14 largest by magnitude and an **Other (N)** slice. Select that slice or activate its legend button to see each grouped name and amount. The table and exports retain the individual rows.

#### Previously saved reports

Your existing reports open with the following filters. An individual transaction list uses **No Grouping** and **No Aggregation** together. A grouped report using **No Aggregation** follows the aggregated-report rule.

| Saved setting | Direction | Category Type |
| --- | --- | --- |
| Expenses Only, individual transaction list | Outgoing | All |
| Income Only, individual transaction list | Incoming | All |
| Expenses Only, aggregated report | Both | Expense |
| Income Only, aggregated report | Both | Income |
| Both, any layout | Both | All |

The signs, totals, and transactions included can change. For a purchase of −100 and a refund of +30 in the same expense category, an outgoing transaction list shows the purchase at −100. A **Total Amount** report for expense categories includes both postings and shows −70. An uncategorized payment appears in the outgoing list and is excluded from the expense-category total.

In a category-grouped **Budget Variance** report, an expense refund reduces the actual cost. With a budget of 100, a purchase of 100 and a refund of 150, actual spending is −50. The variance (actual spending minus budget) is −150. If the budget currency has no exchange rate, the variance is unknown. The known subtotal includes only rows with a valued variance. A zero budget can be valued in any currency. An actual that includes spending with a missing rate also stays unknown. A category with no spending has an actual of zero.

For an income-linked budget, the plan uses eligible income received during the selected dates. With income of 1,000 and a 20% allocation, the plan is 200. Spending 40 gives a variance of −160. A fixed allocation of 20 gives a variance of +20 for the same month. If the plan needs a missing exchange rate, the report names the pair. For example, income in JPY needs a JPY-to-CAD rate for a CAD budget, even when viewing the report in USD.

On the next run, a saved **Both / Total Amount** report uses the signed calculation without editing or resaving. For example, salary of +1,000 in one category, a purchase of −100 and a refund of +30 in another previously showed 1,070. The same report now shows 930. Sorting by amount can change the order of the rows. Signed totals have no percentage shares. A report previously sorted by percentage now sorts by signed amount in the same ascending or descending order. When an exchange rate is missing, each grouping withholds the same incomplete category and currency from the known subtotal.

To see one report of everything that came in and went out for a set of categories, in date order, choose **No Grouping**, **No Aggregation** and **Both**, and filter by those categories.

### Report Filters

The **Filters (optional)** section narrows the report to the transactions you care about. With no filters, every transaction is included.

1. Click **Add filter group**
2. In the group, pick a field -- **Account**, **Category** (which also offers *Uncategorized* and *Transfers*), **Payee**, **Tag**, **Tag pattern** (tags chosen by their names, below), or **Text** (a free-text search on the transaction's details) -- and a value
3. Click **Add OR condition** to add another condition to the same group: a transaction matches the group if it matches any of its conditions
4. Click **Add AND group** to add another group: a transaction must match every group

In a **Category** condition, *Uncategorized* matches transactions and split lines with no category, leaving out transfers. *Transfers* matches transfers between your accounts, whatever category they hold.

Two settings under **Aggregation Options** can still leave these out. Transfers are read only with **Include transfers** ticked. A **Category Type** of **Income** or **Expense** leaves out everything with no category, and also transfers that have no category or a Transfer category. When you choose *Uncategorized*, *Transfers* or a Transfer category in a filter, the builder ticks **Include transfers** for transfers and sets **Category Type** to **All** where the current type would leave your choice out. You can change either setting afterwards. A report you saved earlier keeps its settings, so if it comes up empty, edit it: set **Category Type** to **All**, and tick **Include transfers** if you want transfers.

A **Payee** condition can match every payee but a few: click **Select all** with the search box empty, then untick the payees to leave out. The condition reads **All payees except** and the number left out, and transactions with no payee still match it; with every payee unticked it reads **Only transactions with no payee**. Opening Transactions from the report carries a list of up to 315 accounts, categories, payees or tags; a longer list is left off, so the Transactions page then shows more than the report.

Under the filter groups, **Category groups** limits the report to the groups you tick. **No group** matches lines whose category has no group, and lines with no category. A category with no group of its own counts as being in its parent's group. This filter applies together with every filter group above it, so a line must satisfy both.

#### Tag Patterns

A **Tag pattern** condition picks tags by their names rather than one by one, so a report keeps up with tags you add later. Each rule compares one part of the tag's name with some text:

- **Tag name** compares the whole name; **Tag key** and **Tag value** compare the two halves of a [key:value tag](tags.md#keyvalue-tags) (`Projects:Rome/23` has the key `Projects` and the value `Rome/23`). A tag with no colon has no key or value, so only a **Tag name** rule can match it.
- **is**, **starts with**, **ends with** and **contains** compare the text as written; **matches pattern** compares the whole part with a pattern in which `*` stands for any characters and `?` for exactly one. Upper and lower case are treated alike.
- Click **Add rule** to add up to three rules. A tag must satisfy every rule.

For example, **Tag key** *is* `Projects` and **Tag value** *matches pattern* `*/??` matches `Projects:Rome/23` and `Projects:Paris/25` but not `Projects:Draft`. Grouped by **Tag**, the report shows one total per project. Below the rules, the builder lists the tags that match today. The report reads the rules again each time it runs, so a holiday tagged `Projects:Vienna/26` next year appears without editing the report. A pattern that matches no tag matches no transaction. Add a **Tag pattern** and a **Tag** condition to the same group to include both the tags the pattern matches and tags you pick by hand.

To require two tags, put each tag in its own group. Both must apply to the same posting. A split line can use its own tags and tags on the parent transaction. Tags on two different split lines do not satisfy the intersection.

For example, one group with *Category = Restaurants* OR *Category = Coffee Shops*, AND a second group with *Account = Visa Rewards*, reports dining out paid with that card.

![A filter group in the custom report builder](images/report-filter-builder.png)

### Custom Investment Reports

An **Investment Report** is a table of your holdings with the columns you choose, valued on a date you choose.

| Section | Setting |
|---------|---------|
| **Basic Information** | **Report Name**, **Description (optional)**, **Icon**, **Background Color** |
| **Columns** | Choose from about 40 columns (quantity, average cost, cost basis, last price, market value, gain, % gain, type, currency, and more). Remove a column with its remove button, add one from **Available columns**, and drag to reorder. Symbol is always included |
| **Accounts** | **Investment accounts to include** -- leave empty for all |
| **Grouping & Sorting** | **Group By** (No Grouping, Account, Symbol, or Currency), **Sort By**, and **Sort Direction**. Tick **Combine the same security held in multiple accounts** to show one row per security |
| **Report Date** | **As of date** -- leave empty to always value the report on the latest market day |
| **Layout** | **Holdings list** (the columns above) or **Pivot table**. A pivot table has **Rows** and **Columns** (Account, Security, Security type or Currency), an order for each, a **Figure** to add up (market value, cost basis, gain, income, commissions and the other money columns, or **Number of holdings**) and **Show percentages**. The **Columns** and **Grouping & Sorting** sections are hidden while it is chosen |

![The Create Investment Report page, with its column chooser](images/report-investment-builder.png)

**Total Annualized Return** is the yearly rate your own money earned in a holding (its money-weighted return, or XIRR). It counts every purchase, sale and dividend from the date it happened. For example, 1,000 invested for two years that paid a 500 dividend after the first year and is still worth 1,000 returned 28.08% a year. Shares added or transferred in count at the closing price on or before that date. The column is blank until 30 days after the first purchase, when no price is stored for such a date or the security split after that price, for positions that were ever short overnight, and when no single rate up to 1,000% a year fits the history, which can happen in a holding's first months.

A report with no account selected covers all accounts. A closed account that a saved report still names appears in its account picker marked "(closed)", so you can remove it; Monize refuses to delete an account while a report names it.

Saved investment reports appear under the **Investment** category. When viewing one, you can change the accounts and the **As of date**, switch the **Currency** between each holding's own currency and your home currency, refresh prices, and export to CSV.

An investment pivot table adds each holding's figure into the cell for its row and column, converted to your default currency, with row, column and grand totals. A holding whose currency has no exchange rate leaves its cells and totals marked as partial, showing the part that could be converted. **Swap rows and columns** turns the table on screen without editing the report, and **Export** saves it as CSV (which opens in Excel) or PDF in the orientation you see. A holding held in two accounts stays two holdings, so a table by account adds up.

---

## Chart Types

Custom transaction reports support five visualization types, chosen with **View Type**:

### Table

A tabular view showing rows of data with columns for the grouped dimension and the selected metric. With **No Grouping** and **No Aggregation**, it lists the individual transactions.

![A custom report displayed as a table](images/report-chart-table.png)

### Line Chart

A trend line connecting data points over time. Best for showing changes over months, weeks, or days.

### Bar Chart

Bars comparing values across groups. Best for category or payee comparisons.

![A custom report displayed as a bar chart](images/report-custom-chart.png)

### Pie Chart

A circular chart showing proportional breakdown. Best for understanding the composition of spending or income.

### Pivot Table

A pivot table lays two fields out against each other, one down the side and one across the top, with a total for every row, every column and the whole table. Choose it as the **View Type**, then set the **Pivot table layout**:

| Setting | Options |
|---------|---------|
| **Rows** / **Columns** | Category, Income and expenses, Category group, Payee, Account, Account type, Tag, Tag key, Year, Quarter, Month or Week. The two must differ, except two different tag keys. **Income and expenses** already holds the categories, so it cannot be paired with **Category** |
| **Tag key** | With **Tag key**, the key whose values become the headers: with tags named `Project:Trip A` and `Project:Trip B`, the key `Project` gives a **Trip A** and a **Trip B** header. Spellings that differ only in case or spacing (`project: Trip A`) share one header. A transaction with no value for the key sits under **No Project** |
| **Order rows by** / **Order columns by** | Name (A to Z or Z to A) or Total (highest or lowest first), each axis on its own. Periods in name order run in date order; Uncategorized, Untagged and the other "none" headers always come last |
| **Show percentages** | No percentage, or each figure as a percent of its row total, its column total or the grand total |
| **Swap rows and columns** | Exchanges the two fields |
| **Reconcile with account balances** | Shown when one of the two fields is **Tag key**. Adds a block under the table that compares the key's tags with the money in the accounts; see [Reconciling Tags with Account Balances](#reconciling-tags-with-account-balances) |

The **Metric** is **Total Amount**, **Transaction Count** or **Average Amount**. Each line of a split transaction counts with its own amount, category and tags, so a 100 purchase split 60 to Fuel and 40 to Tolls adds 60 to Fuel and 40 to Tolls. **Transaction Count** counts transactions, so that purchase counts once in each of Fuel and Tolls and once in the grand total. By **Category**, a category with subcategories is a bold subtotal you can fold with the arrow beside it; postings on the parent category itself show on a row of their own, such as **Transport (itself)**.

For example, rows by **Category** and columns by **Tag key** `Project`:

| Category / Project | Trip A | Trip B | Total |
|---|---|---|---|
| **Transport** | **−120** | **−45** | **−165** |
| Fuel | −80 | −45 | −125 |
| Tolls | −40 | | −40 |
| Accommodation | −300 | −210 | −510 |
| **Total** | **−420** | **−255** | **−675** |

A transaction can carry more than one tag, so on a **Tag** or **Tag key** axis it appears under each tag it has, and those headers can add up to more than the total. The table says so above it. Every total, the grand total among them, counts each transaction once. A percentage is the figure's signed share of its whole, and an average has none.

When a figure needs an exchange rate Monize does not have, it shows as unknown with the part that could be converted beside it, and the report names the missing rate. A table with more than 2,000 rows or 200 columns is refused; choose a coarser field or narrow the filters.

The table scrolls in its own area, about one screen high. The column headers, the first column and the closing line stay in view while the rest moves. This holds for every pivot table, investment ones included.

Click a figure to open the Transactions page filtered by both its row and its column (a cell), by one of them (a total), or by the report alone (the grand total). **Untagged** opens the transactions with no tag. A header the Transactions page cannot filter by, such as **No payee**, a payee typed without being saved, or **No Project**, leaves its figures as plain text rather than opening a list with more in it than the figure. On the report, **Swap rows and columns** turns the table without editing it, and **Export** saves the table in the orientation you see as CSV, which opens in Excel, or as PDF, with every row, folded or not. With **Show percentages**, the CSV has a percentage column beside each column of figures.

#### Income and Expenses Report

Choose **Income and expenses** for the **Rows** or the **Columns** to lay the table out as an income statement: **Income** with its categories and subcategories, then **Expenses** with theirs, each with a subtotal you can fold, and **Net income** as the last line. Pair it with a period to compare months, quarters or years, or with **Account** or **Tag** to compare those. Choosing it sets the report's **Category Type** and **Direction** to include both sides.

![An Income and expenses pivot table by month, closing on Net income](images/report-pivot-income-expenses.png)

- **Expenses are positive amounts**, and **Net income** is income less expenses. A category that got back more than it spent shows a negative figure
- **Uncategorized** transactions sit together on one row: under **Income** when they add up to money in over the report's period, under **Expenses** otherwise
- **Transfers** count in neither. When the report includes them, they have a section of their own below **Net income**, and the table closes on an **Overall total** of the two. A transfer between two accounts that are both in the report cancels out and shows as zero
- **Order rows by** sorts the categories within **Income** and within **Expenses**; Income always comes first
- **Show percentages** takes a category as a share of its own section, so Fuel is a percentage of **Expenses**
- With **Transaction Count** or **Average Amount** there is no **Net income** line, and the table closes on **Total**
- When you narrow **Direction** or **Category Type** to one side, a **Total Amount** table also closes on **Total** instead of **Net income**. If it then holds more than one section, such as **Expenses** and **Transfers**, expenses show as negative amounts, so that the sections add up to the **Total**

Click **Income**, **Expenses**, **Net income** or **Transfers** to open the transactions of that section. A dividend, a fee or a tax that you gave a category on an [investment transaction](investments.md#fees-and-taxes) counts in the figure, but the Transactions page does not list it, so there the list adds up to less.

#### Reconciling Tags with Account Balances

If you divide the money in your accounts into buckets with a tag key, such as `Bucket:Vacation` and `Bucket:Insurance`, tick **Reconcile with account balances** to check that the buckets still add up to the money you have. Add an **Account** filter naming the accounts, set **Rows** to **Month** and **Columns** to **Tag key** `Bucket`, and a **Reconciliation** block appears under the table:

| All movements, all dates to 31 December 2026 | Amount |
|---|---:|
| WS Joint Spending | 3,517.77 |
| WS Joint Savings | 49,491.51 |
| Tangerine Savings | 28,426.36 |
| **Accounts total** | **81,435.64** |
| **Tagged total (Bucket)** | **81,435.64** |
| **Unassigned** | **0.00** |

**Unassigned** at zero means every dollar in the accounts is in a bucket. If Tangerine then pays 50.00 of interest and you do not tag it, the Accounts total becomes 81,485.64 and **Unassigned** shows 50.00 in the warning colour.

- The block counts every movement up to the report's end date, whatever the report's start date, direction, category type or other filters. Those change the table only
- An account's opening balance cannot carry a tag, so it counts as unassigned. To put it into buckets, add a split transaction of 0.00 with one line per bucket, each with its tag, and one untagged line for the same amount the other way
- An account in another currency is converted at the rate of the end date, or at today's rate if the end date is still to come. Without a rate, its figures and the totals show as unknown, and a note names the missing rate
- On a report ending before today, an account whose first transaction is later than the end date shows 0.00: its opening balance counts from that first transaction on
- The accounts must be your own, and in one filter group with no other kind of condition. Otherwise the block says why it was not computed. A [joint account](shared-access.md#joint-accounts) that another person shares with you cannot be reconciled

The CSV and PDF exports include the block and its notes below the table. If the table is empty, **Export** saves the block on its own.

##### Including Realized Capital Gains in a Pivot Table

To see your whole result with the detail of each category, turn on **Include realized capital gains and losses** under the pivot table's layout. The switch is saved with the report. The table then ends with four lines in place of **Net income**:

| Income and expenses | January | February | Total |
|---|---|---|---|
| **Income** | **3,000** | **3,000** | **6,000** |
| Pensions | 3,000 | 3,000 | 6,000 |
| **Expenses** | **2,000** | **2,200** | **4,200** |
| Housing | 1,200 | 1,300 | 2,500 |
| Other expenses | 800 | 900 | 1,700 |
| **Operating result** | **1,000** | **800** | **1,800** |
| Realized capital gains | 500 | 300 | 800 |
| Realized capital losses | −100 | −200 | −300 |
| **Overall result** | **1,400** | **900** | **2,300** |

The gains are the ones the **Realized Gains & Losses** report shows, in your reporting currency, on the date of each sale. When the report includes transfers, they stay below the **Overall result**, and the table closes on an **Overall total** of the two.

- The switch is there when the report shows a **Total Amount** with **Direction** and **Category Type** covering both sides
- A sale has only an account and a date. The gains are left out, and the report says why, while it filters by a category, category group, payee, tag or text, or while the other field is something else than a period, **Account** or **Account type**. An account filter does apply. For a brokerage and cash pair choose **both** accounts: the sales count with either one, but dividends, fees and taxes you gave a category count only when the account they were posted to, usually the cash account, is chosen
- A sale whose gain cannot be worked out (shares added with no cost, or a missing exchange rate) marks the gains, the losses and the result as partial. A note names the securities and the missing rates
- The gains, the losses and the **Overall result** do not open the Transactions page, because a gain is not a transaction there. **Operating result** opens the income and expenses behind it
- A trading fee or tax you gave a category is an expense and is also inside the gain, as explained under [Investment Fees, Taxes and Income in Category Reports](#investment-fees-taxes-and-income-in-category-reports)

### Viewing a Custom Report

A saved custom report opens with its saved timeframe. Monetary totals, table rows, and PDF exports use the currency in which that report was calculated. Pick another period from the buttons above the report (1W, MTD, 1M, 3M, YTD, 1Y, 2Y, 5Y, All Time or Custom), the same as on the other reports, and use the arrows beside the period to step back and forward, without editing the report. Choose **Use saved timeframe** to go back. Export becomes available when the selected timeframe has loaded. If it fails to load, click **Try Again**. A report that reaches the row limit says so and asks you to narrow the timeframe or filters.

Click a row, bar, slice or legend entry to open the Transactions page over the report's date range with the report's own account, category, payee, tag and search filters applied:

- A transaction in an ungrouped list opens on the page that holds it, briefly highlighted
- A category, payee or tag narrows the list to the one you clicked
- A year, month, week or day narrows the dates to that period

A report grouped by **Category group** shows one row per group, with the groups' names, and a **No group** row for lines whose category has none. Its totals equal the category totals added up by group. Clicking a group row opens the Transactions page over the report's own filters and dates, narrowed to that group with a `group:` search term (**No group** uses `-group:*`). On a report with a **Category groups** filter, other groupings carry the filter into the search: one group as `group:="Home"`, several as one list, `group:="Home"|"Travel"`, and **No group** alone as `-group:*`. A filter the search cannot express makes the report's rows not clickable, and a note says why: **No group** together with other groups (the search cannot combine "no group" with named groups), a group whose name holds a `*`, or a search that would pass 200 characters.

The Transactions page combines its filters with AND and allows several values per filter, so a filter group that mixes two kinds of condition (for example *account OR category*), or two groups on the same kind, is left off and the page lists more than the report rather than fewer. A **Payee** condition that matches every payee but a few is carried over as long as it is the only condition in its group. A **Tag pattern** is not carried over; click a tag row in a report grouped by **Tag** to open that tag's transactions. The report's direction (income or expenses only) and its transfer setting are not carried over either.

---

## Exporting Reports

Reports can be exported for sharing, printing, or archiving. Depending on what the report offers, the button reads **Export PDF**, **Export CSV**, or **Export** with a choice of **CSV** and **PDF**.

A PDF includes:

- Summary cards with key metrics
- Charts and visualizations
- Data tables with the full report contents

The export preserves the report's current filters and date range. PDFs embed a Roboto font subset so non-Western text -- Polish, Cyrillic, Greek, and currency symbols -- renders correctly, and chart images are compressed so files stay small.

---

## Saving and Favouriting Reports

### Saving Custom Reports

A custom report is saved when you click **Create Report** in the builder. It then appears in the Reports list alongside the built-in reports.

### Favouriting Reports

Mark frequently used reports as favourites for quick access:

1. On the Reports page, click the star (**Add to favourites**) on a report
2. Favourite reports appear first in the list, and at the top of the report switcher

Favourites are saved to your account, so they follow you to every device, and the Dashboard's Favourite Reports widget lists them.

### Editing Custom Reports

Open a custom report and click **Edit** at the top right. The builder opens with the report's settings; click **Update Report** to save. Built-in reports cannot be edited, but you can create a custom report with similar parameters if you need a variation.

### Deleting Custom Reports

Open the custom report, click **Edit**, then **Delete Report**, and confirm. Built-in reports cannot be deleted.
