# Dashboard

The Dashboard is your financial command center -- a single-page overview of your accounts, spending, income, net worth, investments, and upcoming bills.

Use the **Customize** gear beside the greeting to arrange the dashboard in [edit mode](#customizing-your-dashboard). Open features such as [Shared Expenses](shared-expenses.md) from **Tools**, or from the navigation menu on a phone.

![The dashboard greeting and its Customize gear](images/dashboard-header.png)

---

## Overview

When you log in, the Dashboard is the first page you see. It greets you by name for the time of day (Good morning, Good afternoon or Good evening, in your timezone setting), shows today's date, opens with the [dashboard hero](#dashboard-hero) and arranges its widgets in a two-column grid (one column on a phone). Every widget's title is a link to the page or report it summarizes, so you can go from the summary to the detail in one click.

![The dashboard with its default widgets](images/dashboard-overview.png)

The default layout shows these widgets, in this order:

| Widget | Shows |
|--------|-------|
| [Favourite Accounts](#favourite-accounts) | Balances of the accounts you starred |
| [Upcoming Bills & Deposits](#upcoming-bills) | Scheduled transactions coming due |
| [Top Movers](#top-movers) | The day's biggest price moves among your securities (with investments only) |
| [Portfolio Value over Time](#portfolio-value-over-time) | Your investments' value over time (with investments only) |
| [Net Worth](#net-worth-chart) | Net worth month by month |
| [Assets vs Liabilities](#assets-vs-liabilities) | What you own against what you owe today |
| [Expenses by Category](#expenses-pie-chart) | Where your money went |
| [Income vs Expenses](#income-vs-expenses-bar-chart) | Money in against money out |
| [Budget Status](#budget-status) | How your current budget period is going |
| [Spending Insights](#spending-insights) | Observations from the AI insights |

Many more widgets are available but hidden by default; see [Optional Widgets](#optional-widgets).

### Dashboard Hero

Above the widgets, under the greeting, the dashboard hero sums up where you stand. It has two sets, chosen in **Hero Settings** in [edit mode](#customizing-your-dashboard). On **Auto**, the default, it slides from one to the other every minute if you have investments, and otherwise stays on net worth. Choose **Net worth** or **Portfolio value** instead to keep it on one set. Whichever you choose, the two dots after the greeting's gear and help icons switch to the other set at any time. On Auto, it does not change while your pointer is over it or you are using one of its controls, and once you click a dot it stays on that set until you open the dashboard again.

**Net worth**:

- **Net worth** -- your net worth as of the current month, in your default currency
- **Change this month** -- how far net worth has moved since the end of last month, as an amount and a percentage
- **Assets, liabilities and invested** -- what you own, what you owe, and the value of the securities you hold (the cash in your investment accounts is not counted as invested). An account with **Exclude from net worth** turned on is in none of them
- **Net worth chart** -- net worth month by month over **1Y**, **2Y**, **5Y** or **10Y**

![The dashboard hero showing net worth](images/dashboard-header.png)

**Portfolio value**:

- **Portfolio value** -- the total value of the investment accounts you choose, with those accounts named in brackets the way the [Investments](investments.md) page's Portfolio Summary names them
- **Change over the timeframe** -- how far that value has moved over the timeframe you choose, deposits and withdrawals included. It is a change, not a return
- **Holdings and cash** -- the value of the securities held and the cash beside them
- **One return** -- your choice of **Simple return**, **TWR**, **MWR** or **CAGR**, the same figures, since inception, as the Portfolio Summary on the Investments page
- **Portfolio chart** -- the value of the securities over the timeframe, which can be any of the Investments page chart's: **1D**, **1W**, **MTD**, **1M**, **3M**, **YTD**, **1Y**, **2Y**, **5Y** or **All**. If a holding's quote provider has no intraday prices, **1D** says so instead of drawing a chart

![The dashboard hero showing portfolio value](images/dashboard-hero-portfolio.png)

In either set the highest and lowest points on the chart carry a green and a red value bubble; click a bubble's **x** to hide it until the chart changes. A figure that includes an account whose currency could not be converted, or a holding with no current price, is marked with an amber **\***; hover over it for what is missing. A point that could not be fully worked out is left as a gap in the chart, and a change or return the figures cannot support is shown as unknown, with the reason on hover.

The hero is on by default. With it off, the dashboard opens with just the greeting and today's date.

To keep your net worth from being read over your shoulder, click the eye beside the large figure, or the figure itself. Every amount in the hero is replaced by dots, in both sets at once: the large figure, the change, the figures under it, the return, and the next bill's amount in the Pebble style. The chart keeps its line but loses its value bubbles and the values it shows on hover, and on a phone the figure the header repeats once you scroll down is hidden too. Click the eye or the large dots to show them again. **The widgets below the hero keep showing their amounts**, so account balances and bills on the same page can still be read. Your choice belongs to the browser you make it in, not to your account, and it stays as you left it the next time you sign in, so you can keep the figures hidden on your phone and still see them on your computer. In case you show the figures and forget to hide them again, turn on **Hide the figures at the start of every visit** in the hero's settings: each time the dashboard opens in that browser, the figures start hidden. **Reset to default** in the hero's settings turns the every-visit setting off.

When the data behind one of the default widgets (Favourite Accounts, Upcoming Bills, Top Movers, Portfolio Value, Expenses by Category, Income vs Expenses, Budget Status, Net Worth and Assets vs Liabilities), the hero or the Cash Flow Forecast could not be loaded, it says so (for example "Couldn't load your accounts") and tells you to reload the dashboard. It does not show its empty message, such as "No upcoming bills" or "No active budget", because that would claim there is nothing to show. The other widgets keep working. Some optional widgets do not yet have this message.

---

## Customizing Your Dashboard

Click the **Customize** gear beside the greeting to put the dashboard into edit mode. A bar appears under the header (on a phone or tablet the page scrolls to it), each widget dims and shows its controls along its top, and a dashed **Add Widget** tile ends the grid. The widgets themselves do not respond to clicks while you arrange them.

![The dashboard in edit mode](images/dashboard-customize.png)

- **Move a widget** -- use the arrow buttons on the widget to move it one place earlier or later. Widgets flow left to right on a large screen and stack in a single column on a phone, where the arrows point up and down. You can also drag a widget by its grip, the six dots at the left of its bar, with the mouse or a finger, or move it one place at a time with the arrow keys while the grip has focus
- **Resize a widget** -- on a wide screen, each widget's bar has a **Width** and a **Height** choice. Width runs from a third of the row (for widgets narrow enough to allow it) up to the full row; height sets how tall the widget is at least, from **Auto** to **L**. The widget changes as soon as you press one. Sizes do not apply on a phone, where every widget fills the screen width, so the choices are not shown there. On a wide screen you can also resize a widget by dragging its bottom-right corner, which snaps to the same sizes
- **Remove a widget** -- click the widget's **X**. It goes back to the list of widgets you can add
- **Add a widget** -- click **Add Widget** in the bar, or the dashed tile, and choose one of the widgets that are not on the dashboard. It is added at the end
- **Add a widget again** -- a widget with its own settings (a timeframe, the accounts it covers, a chart type), such as Net Worth, Expenses by Category or Spending by Payee, stays in the **Add Widget** list after you add it. Adding it again puts another copy on the dashboard, starting at its default settings, and each copy keeps its own settings, size, name and description, so you can show, say, this month's spending beside this year's. Give a copy its own name with the widget's gear to tell the two apart. Removing a copy deletes its settings; the other copies keep theirs. Widgets without settings of their own, such as Favourite Accounts, Upcoming Bills and Top Movers, can be on the dashboard only once
- **Fill a short row** -- on a wide screen, where a row ends with empty space of a third of the row or more, edit mode shows a dashed **Add Widget** space there. Clicking it lists only the hidden widgets that fit that space, and the one you choose fills it exactly. You can also drag a widget by its grip onto the space: it moves there and, if it is wider than the space, narrows to fit. A widget that cannot be that narrow is not taken by the space
- **Hero Settings** -- switches the [hero](#dashboard-hero) on or off, sets whether the hero's amounts start hidden on every visit (in this browser only), and picks **Auto** or one set. **Net worth** sets how far back its chart goes; **Portfolio value** sets the accounts it covers (all of them if you choose none), the timeframe, and the return shown beside the holdings and cash. **Auto** offers the settings of both, each set's under its own **Net worth** or **Portfolio value** heading so you can tell which chart a setting belongs to. **Save** in that dialog keeps the hero's settings at once, and **Reset to default** there puts the hero back on Auto, over one year
- **Reset to default** -- in the bar, puts the standard layout back

A widget that has nothing to show yet, such as Top Movers before you have any securities, is drawn in edit mode as a tile with its name, so you can still move or remove it.

Click **Done** to keep the new layout, or **Cancel** (or press **Escape**, or your browser's Back button) to put the layout back the way it was; if you changed anything, Monize asks before throwing the changes away. The layout is not saved until you click **Done**; the hero's settings are the exception, saved as soon as you press **Save** in **Hero Settings**, so Cancel does not undo them. At least one widget must stay on the dashboard. Your layout is saved to your account, so it **syncs across all your devices**.

On a phone, edit mode works the same way: you can add, remove and move widgets, but not change their sizes.

### Per-Widget Settings

Configurable widgets show a **gear icon** in their header. Click it to open that widget's settings, where (depending on the widget) you can:

- Choose a **Timeframe** preset. Each widget offers the ranges that suit it: the spending and income widgets offer MTD, 1M, 3M, 6M, 1Y and YTD; Portfolio Value offers 1W, MTD, 3M, 6M, YTD, 1Y, 2Y, 5Y and All; Net Worth offers 1Y, 2Y, 5Y and 10Y
- Choose the **Accounts** the widget covers, with the same selector as the reports: tick them, choose them by institution, type, tax or status under **Filter**, or use a [saved account filter](reports.md#saved-account-filters). A widget set to a filter picks up accounts you open later
- Pick the **Chart type** or **View** (for example, pie or bar, region or country, labels or legend)
- Set a custom **Display name** and **Description** so the widget's header reads however you like

![The settings of the Expenses by Category widget](images/dashboard-widget-settings.png)

The chosen timeframe is shown beside the gear. These per-widget settings also persist across your devices.

### Optional Widgets

The widgets below are hidden by default and can be added with **Add Widget** in [edit mode](#customizing-your-dashboard). Most are derived from a report and carry their own gear settings.

| Widget | Shows | Availability |
|--------|-------|--------------|
| [Cash Flow Forecast](#cash-flow-forecast) | Projected balances from your scheduled transactions | Always |
| [Favourite Securities](#favourite-securities) | Quotes for the securities you starred | With securities only |
| Favourite Reports | The reports you've starred; click one to open it | Always |
| [Spending by Payee](#spending-by-payee) | Spending grouped by payee | Always |
| [Monthly Spending Trend](#monthly-spending-trend) | Spending and income trended by month | Always |
| [Income by Source](#income-by-source) | Income grouped by source, as a pie or bar chart | Always |
| [Credit Utilization by Account](#credit-utilization) | Utilization for each credit account | Always |
| [Total Credit Utilization](#credit-utilization) | Combined used vs available credit | Always |
| [Sector Allocation](#investment-allocation-widgets) | Portfolio breakdown by sector | Investments only |
| [Security Type Allocation](#investment-allocation-widgets) | Holdings by security type or asset class | Investments only |
| [Geographic Allocation](#investment-allocation-widgets) | Holdings by region, exchange, or country | Investments only |
| [Top Recurring Expenses](#top-recurring-expenses) | Your largest recurring expenses | Always |
| [Weekend vs Weekday Spending](#weekend-vs-weekday-spending) | Spending split between weekends and weekdays | Always |
| [Cash Flow Sankey](#cash-flow-sankey) | Where your income came from and where it went | Always |
| Warranties expiring soon | Warranties that expire in the next 30 days (see [Warranties](warranties.md#dashboard-widget)) | Always |
| [Retirement Plans](#retirement-plans) | Each retirement plan's current year against its limits | Always (not for delegates) |
| [Trivia](#trivia) | Facts about your money and your records in Monize, one at a time | Always |

> [!NOTE]
> The investment widgets (Top Movers, Portfolio Value, Sector Allocation, Security Type Allocation, and Geographic Allocation) only appear when you have investment holdings, and Favourite Securities only when you have securities.

> [!NOTE]
> **Delegates:** If you're viewing an account you've been granted access to, the dashboard has no hero and is limited to the Favourite Accounts widget, plus Upcoming Bills and the expiring-warranties widget if those sections were granted. The **Customize** gear is hidden for delegates, so a delegate cannot arrange the owner's dashboard. See [Shared Access](shared-access.md).

---

## Favourite Accounts

This widget lists the accounts you starred as favourites. Each card shows:

- **Account name** and its institution, beside the institution's logo when it has one (or a star when it doesn't)
- **Current balance** in the account's currency (the currency is named when it is not your home currency)
- For credit cards with statement dates set, the payment **Due** day and the **Settlement** day of the billing cycle

![The Favourite Accounts widget](images/dashboard-favourite-account.png)

Click a card to open that account's transactions, or its detail page if you chose **Show its dashboard** under **Default Account View** in [Settings -> Preferences](settings-and-security.md#preferences).

To mark an account as a favourite, go to **Accounts** and click the star beside it. See [Favourite Accounts](accounts.md#favourite-accounts).

### Reordering Favourites

You can reorder your favourite account cards to arrange them in the order you prefer:

1. Click **Reorder** in the widget's header
2. Drag the account cards into your preferred order, or use the up and down arrow buttons
3. Click **Done**; the new order is saved automatically

### Brokerage Accounts

When an investment account is a favourite, the dashboard card displays its **market value** rather than the cash balance. Clicking it opens the Investments page filtered to that account.

---

## Upcoming Bills

The **Upcoming Bills & Deposits** widget shows your scheduled transactions that are coming due, ordered by date. Each entry shows:

- **When it is due** -- Overdue, Today, Tomorrow, or the number of days left
- **Name** and payee, with a **Bill**, **Deposit**, **Transfer**, or **Reminder** badge
- A **Manual** badge on schedules that are not posted automatically
- **Amount** of the occurrence
- A **warning** when posting it would take an account below zero, saying which account, to what balance and on which day, for example "Would take Primary Chequing to -$2,099.10 on Jan 1"

The warning counts scheduled transfers into the account, and other schedules due before the listed bill, even when they are not on the list. A schedule that repeats before that bill, such as a weekly transfer or bill, counts at every occurrence, but the warning shows only on the occurrence the list shows. On one day, money coming in (a deposit or a transfer in) counts before that day's bills. Transactions you have already entered with a later date count from that date on. If they could not be loaded, the widget names the accounts it could not check, and those get no warning.

![The Upcoming Bills & Deposits widget](images/dashboard-upcoming-bills.png)

Two switches in the header change what the widget shows:

- **Due soon** lists what is overdue or inside each schedule's reminder window, and any schedule due within a month that would take an account below zero, however short its reminder window; **All upcoming** lists the next occurrence of every active schedule, however far off
- The **List** and **Calendar** buttons switch between the list and a small month calendar, which shows the same entries without the warning

![The Upcoming Bills & Deposits widget in calendar view](images/dashboard-upcoming-bills-calendar.png)

The list shows a few more entries than you have favourite accounts, with a **+N more** link to the rest. For each account, the first entry due within a month that would take it below zero always gets a place on it. Click an entry to open it in [Bills & Deposits](bills-and-deposits.md), ready to post.

This helps you anticipate upcoming cash flow needs and ensure sufficient funds are available.

---

## Cash Flow Forecast

The **Cash Flow Forecast** widget (opt-in) is the same forecast as on the [Bills & Deposits](bills-and-deposits.md#cash-flow-forecast) page, with its own period and accounts. Choose **7D**, **30D**, **90D**, **6M**, or **1Y** in the header, and pick the accounts to forecast in the gear settings. With none picked, one line shows the total of your chequing, savings and cash accounts. A note above the chart names any of them that goes below zero, and when.

![The Cash Flow Forecast widget](images/dashboard-cash-flow-forecast.png)

A scheduled transaction that fell due and was neither posted nor skipped counts on the first day of the forecast.

---

## Budget Status

If you have an active budget, the Budget Status widget summarizes your current budget period:

- **Overall progress** -- the share of the budget spent, and the amount spent against the total
- **Safe to spend today** -- how much you can spend per day and stay on track
- **Days left** in the current budget period
- **Top Categories** -- the categories closest to their limits, with progress bars

Click **View full budget** to open the full [Budget Dashboard](budgets.md#budget-dashboard).

![The Budget Status widget](images/dashboard-budget-status.png)

> [!NOTE]
> Without an active budget, the widget offers a **Create Budget** button instead.

---

## Spending Insights

The Spending Insights widget lists the active observations from [Financial Insights](ai.md#financial-insights) -- notable changes in spending, unusual transactions, and other things worth your attention -- each as a short, plain-language note coloured by severity. The header counts how many are active.

Insights are generated by your AI provider on the Insights page. Until any exist, the widget offers **Go to Insights**, where you can generate them.

![The Spending Insights widget](images/dashboard-spending-insights.png)

---

## Getting Started Widget

For new users, a **Getting Started** card above the widgets links to the first setup tasks:

- **Review your settings** -- currency, date format, and theme
- **Set up categories** -- create categories or import a default set
- **Add your first account**
- **Import transactions** -- bring in accounts and transactions from any of the [seven supported file formats](importing-transactions.md#supported-formats): CSV, OFX, QFX, QIF, QMTF, Microsoft Money and KMyMoney

**Take the Getting Started tour** starts the guided introduction to the app (**Retake** it once you have finished it), and **See all tours in Settings** opens [Guided Tours](settings-and-security.md#guided-tours), the list of every tour. Click **Dismiss** (the X) to hide the card for good.

---

## Top Movers

If you hold investments, the Top Movers widget shows the securities in your portfolio with the largest daily price changes, with the trading day it compares named in the header.

- **All**, **Gainers**, and **Losers** filter the list by direction
- **Price** ranks by the change in each security's price; **Holdings** ranks by the change in the value of what you hold
- Click a security to open its price history, with your own buys and sells marked on the chart
- The refresh button fetches the latest prices; **View portfolio** opens [Investments](investments.md)

![The Top Movers widget](images/dashboard-top-movers.png)

Only moves from the same trading day are compared, so a security whose price was not updated today is left out rather than ranked against today's moves.

---

## Portfolio Value over Time

If you hold investments, this widget charts your investments' total value over the chosen timeframe, with the current value and the **Investment result** for the period (what the investments themselves earned, with your own deposits and withdrawals and uninvested cash left out). The refresh button updates the current value. Filter it to specific investment accounts in the gear settings.

![The Portfolio Value over Time widget](images/dashboard-portfolio-value.png)

---

## Favourite Securities

The Favourite Securities widget (opt-in) lists the securities you've starred, each with its latest quote and daily price change. It's a watchlist for the tickers you care about, whether or not you currently hold them.

To add a security here, open **Tools -> Securities** and star the securities you want to track. The refresh button fetches the latest prices, and clicking a security opens its price history.

![The Favourite Securities widget](images/dashboard-favourite-securities.png)

---

## Expenses Pie Chart

The **Expenses by Category** widget is a donut chart of your spending by category over a selectable timeframe (default: 1M), optionally filtered to specific accounts. The total spent sits inside the donut.

- Hover over a segment to see the category name and amount
- Click a segment to open its transactions for the same period and the accounts selected in the widget
- Small categories are grouped into **Other**; click it to see what it contains
- Refunds reduce the category they were filed under, so the figures agree with the Spending by Category report
- A category whose refunds exceed its purchases in the period has no segment; it is listed under **Net refunds** below the donut with its negative amount, and the total inside the donut is net of it. When refunds match or exceed all spending in the period, the widget lists every category with its amount instead of drawing the donut
- In the gear settings, **Top level categories** counts subcategories against their parent, and the **View** choice names the categories in **Labels** beside the donut or in a **Legend** under it

![The Expenses by Category widget](images/dashboard-expenses-pie.png)

---

## Income vs Expenses Bar Chart

This bar chart compares your income and expenses over a selectable timeframe (default: 1M), optionally filtered by account. Each period shows:

- A **green bar** for total income
- A **red bar** for total expenses
- Totals for **Income**, **Expenses**, and **Net** below the chart

Income and expenses are classified by **category type** (income category vs expense category), not by the sign of the amount. Clicking on an income or expense bar navigates to the Transactions page filtered to the corresponding category type for that period.

In the widget's settings, turn on **Realized gains** to include your realized capital gains and losses, as the [Income vs Expenses report](reports.md#including-realized-capital-gains) does. The chart then adds a bar for each period's realized gains and one for its realized losses, the account selector offers your investment accounts, and the totals below the chart read **Income**, **Expenses**, **Operating result**, **Realized gains**, **Realized losses** and **Total result**. The setting follows you across devices like the widget's other settings.

![The Income vs Expenses widget](images/dashboard-income-expenses-bar.png)

---

## Net Worth Chart

The Net Worth chart tracks your total net worth month by month, with the current figure and its change over the timeframe:

- **Assets** -- every account with a positive balance, plus investment market values
- **Liabilities** -- what you owe on credit cards, loans, mortgages, and lines of credit. One in credit at a month's end (paid past zero) counts with the assets that month
- **Net worth** -- assets minus liabilities

By default the bars are stacked **By account type**, showing what each type adds to (or takes from) your net worth, with net worth itself as a line across them. In the gear settings, choose **Net worth** for one solid bar per month, and a timeframe of 1Y, 2Y, 5Y, or 10Y. The two buttons in the header switch to a stacked view of the share of assets against liabilities each month.

![The Net Worth widget](images/dashboard-net-worth.png)

Accounts you excluded from net worth are left out.

---

## Assets vs Liabilities

The Assets vs Liabilities widget compares your **current total assets** against your **total liabilities** as a donut, with your net worth inside it. Where the Net Worth chart tracks the trend, this widget shows the balance between the two sides today. In the gear settings, choose whether the two sides are named in **Labels** beside the donut or in a **Legend** under it.

![The Assets vs Liabilities widget](images/dashboard-assets-liabilities.png)

---

## Spending by Payee

The Spending by Payee widget (opt-in) ranks spending after refunds by payee over the chosen timeframe (default: 3M). Its total includes payees outside the visible chart.

![The Spending by Payee widget](images/dashboard-spending-by-payee.png)

---

## Monthly Spending Trend

The Monthly Spending Trend widget (opt-in) trends your expenses and income month by month, over 6M, YTD, 1Y (the default), or 2Y.

![The Monthly Spending Trend widget](images/dashboard-monthly-spending-trend.png)

---

## Income by Source

The Income by Source widget (opt-in) breaks down your income by category over the chosen timeframe (default: 1Y), after reversals. When a source has negative net income, the widget uses bars so its sign is visible.

![The Income by Source widget](images/dashboard-income-by-source.png)

---

## Credit Utilization

Two opt-in widgets track how much of your available credit you are using. They include credit cards and lines of credit that have a credit limit set.

- **Credit Utilization by Account** shows the utilization of each account

![The Credit Utilization by Account widget](images/dashboard-credit-utilization-accounts.png)

- **Total Credit Utilization** shows your combined used and available credit

![The Total Credit Utilization widget](images/dashboard-credit-utilization-total.png)

---

## Investment Allocation Widgets

Three opt-in widgets break down your holdings, each filterable to specific investment accounts:

- **Sector Allocation** -- your portfolio by sector, counting both the stocks you hold directly and the sectors inside your ETFs

![The Sector Allocation widget](images/dashboard-sector-allocation.png)

- **Security Type Allocation** -- your holdings by security type (stocks, ETFs, mutual funds, bonds, cash), or by **Asset class**, which looks inside funds and counts uninvested account cash as Cash, so its total can be higher than the security type view's

![The Security Type Allocation widget](images/dashboard-security-type-allocation.png)

- **Geographic Allocation** -- your holdings by **Region**, **Exchange**, or **Country**; region and exchange group each holding by where it is listed, while country looks inside funds and counts the uninvested cash in your investment accounts as **Cash**

![The Geographic Allocation widget](images/dashboard-geographic-allocation.png)

---

## Top Recurring Expenses

The Top Recurring Expenses widget (opt-in) finds the expenses that repeat and charts the largest, with your estimated monthly total inside the donut. In the gear settings, choose the range it looks back over (6M to All), the **Minimum occurrences** a charge needs to count, and whether to show **Labels** or a **Legend**.

![The Top Recurring Expenses widget](images/dashboard-recurring-expenses.png)

---

## Weekend vs Weekday Spending

The Weekend vs Weekday Spending widget (opt-in) splits your spending between weekends and weekdays over 1M, 3M (the default), 6M, or 1Y. The **By day** view breaks it down by day of the week. A refund reduces spending on the day it posts. When refunds exceed purchases, the overview shows signed amounts in a bar chart. Purchases and refunds remain visible when they cancel out.

![The Weekend vs Weekday Spending widget](images/dashboard-weekend-weekday.png)

---

## Cash Flow Sankey

The Cash Flow Sankey widget (opt-in) is a flow diagram of the chosen period (default: MTD): income categories flow into your income, and out to expense categories, savings and investments, debt payments, and other accounts, with any leftover shown as unspent. Each part shows its amount beside its name; with subcategories shown in a narrow card, scroll the diagram sideways to see all of it. In the gear settings, choose **Categories** or **Subcategories** for the level of **Detail**, and the **Diagram** or **Table** view. Click a node to open its transactions. The full version is the Cash Flow Sankey report in [Reports](reports.md).

![The Cash Flow Sankey widget](images/dashboard-cash-flow-sankey.png)

---

## Retirement Plans

The Retirement Plans widget (opt-in) shows the current plan year of each plan you set up in [Retirement Accounts](taxes.md#retirement-accounts), as the page shows a folded year: a bar for each limit with what has been used and what is left, with what your scheduled contributions would add by the end of the window, or each kind's total for a plan with no limits. A warning triangle beside a plan means something in its year needs a look on the Retirement Accounts page, and in the last two months of a contribution window the widget says how many days are left. Each plan's figures are in its own currency. In the gear settings, choose the **Plans** to show; with none chosen, every plan is shown, including ones you create later. Click the title to open Retirement Accounts.

![The Retirement Plans widget: the demo's RRSP with its current plan year, a bar for the deduction limit and what its scheduled contribution will add by the end of the year](images/dashboard-retirement-plans.png)

---

## Trivia

The **Trivia** widget points out something about your Monize, one fact at a time. Each day it shows about eight facts, chosen afresh from everything Monize can say about you. The list changes from day to day: a fact that moves with the calendar or with your latest spending (yesterday's spending, an anniversary) shows when it has something new to say, and the others take turns, so a fact you have seen comes back after about a week. A sentence is also worded a little differently from one day to the next. If you have only a few facts to show, you see all of them. The facts cover six topics, each with its own colour and picture:

- **Net worth**: your high point, your biggest single-month jump, your biggest dip, your largest asset, where you stood a year ago, and the milestones you pass.
- **Investments**: your gain or loss, your annualized return, your largest holding, your best performer, and the top mover of the latest trading session.
- **Spending**: yesterday and the last seven days, the month so far against last month, how your budget is pacing, your biggest recent purchase, a streak of days with no spending, and how long it has been since you paid a payee. Over a window that changes (the past 30 or 90 days, the year so far, the past twelve months or all your records) it names the category or payee that took the most, sometimes the second or third largest, and a year-ago month and your biggest spending month.
- **Income**: over a window, how much of what came in you kept, how many months came out ahead, and your biggest source of income, sometimes the second or third.
- **Your records**: how many transactions your registers hold and how far back they go, how many payees you keep, how many scheduled transactions Monize tracks, your upcoming bills for the week and the next one due, and the anniversaries of your first transaction and your accounts.
- **Warranties**: how many of your warranties are still in cover, which runs out next, and a countdown when one is about to.

A fact's figures are picked out in the sentence. The widget stays the same size whatever the sentence, so the widgets around it never move. It moves to the next fact every 12 seconds, pauses while you point at it, and the arrows below it step through by hand.

The list is rebuilt in the first hours of each day, in your time zone, while the widget is on your dashboard, and a fact is only stated when every figure in it is fully known. Upcoming bills are worked out by that daily rebuild, so a list built when you first open the dashboard has none until the next one. If you have an [AI provider](ai.md) set up, it words the facts in your language, marked **Written by AI from your figures**, and may join two facts of one topic in a sentence; every figure still comes from your own data. The provider is sent the amounts, dates and counts of the day's facts so it knows what each one says, and the wording of yesterday's sentences so it does not repeat them. It is never sent account, security, category, payee or warranty names, or the figures from yesterday's sentences. Without a provider, or if it doesn't answer, Monize words the facts itself from the same calculations. A provider reached through the MCP relay is not used for this. To switch the facts off, use **AI trivia** in [AI Settings](ai.md#ai-trivia).

## Refreshing Data

Investment prices can be refreshed manually from the refresh buttons on the Top Movers, Favourite Securities, and Portfolio Value widgets. Prices and exchange rates are also updated automatically on weekdays at 5 PM New York time.
