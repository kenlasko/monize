# Investments

Monize provides comprehensive investment portfolio tracking with automatic price updates, cost basis calculation, return measurement, and performance reporting.

---

## Overview

Navigate to **Investments** from the top navigation bar. The Investments page gives you a complete picture of your portfolio: current market values, gains and losses, returns, allocation, value over time, and every investment transaction.

![The Investments page: portfolio summary, asset allocation and portfolio value over time](images/investments-page.png)

At the top of the page:

- **All Investment Accounts** -- a multi-select list of your investment accounts. Tick one or more accounts to show only those; every card on the page then names the selection in its title
- **Refresh** -- fetches the latest prices for your securities (see [Price Updates](#price-updates)). Hover over it to see when prices were last updated
- **+ New Transaction** -- choose **Investment Transaction** (a buy, sell, dividend and so on) or **Cash Transaction** (a deposit, withdrawal or fee in the account's cash); on a phone or tablet, tap the **+** button in the bar at the bottom of the screen for the same choice

> **Tip:** You can open the Investments page already filtered to one account by clicking a brokerage account on the [Accounts](accounts.md) page or a brokerage favourite on the [Dashboard](dashboard.md).

---

## Investment Account Structure

Investment accounts in Monize are composed of two linked accounts:

| Component | Purpose |
|-----------|---------|
| **Brokerage Account** | Holds your securities (stocks, ETFs, mutual funds, bonds) |
| **Cash Account** | Tracks the cash balance within the brokerage |

When you create an investment account, both components are created automatically. The cash account is hidden from the main Accounts list but is managed through the Investments page.

### How It Works

- **Buying securities** decreases the cash balance and adds to holdings
- **Selling securities** increases the cash balance and reduces holdings
- **Dividends** increase the cash balance
- **Transfers** move cash in or out of the investment account

> **Microsoft Money users:** In Microsoft Money, the cash and securities are combined in a single investment account. Monize separates these for cleaner transaction tracking, but the import process handles this mapping automatically.

---

## Portfolio View

On a phone or tablet, once you scroll the page title away, the header bar reads **Investments** followed by the accounts in view, the same label the **Portfolio Summary** shows in brackets (for example **Investments – RRSP, TFSA** or **Investments – All Accounts**). The arrow beside it narrows the page to one account, with your favourites first, or goes back to **All Investment Accounts**. If the line does not fit, the header shows just the accounts.

On a desktop, as soon as the account picker scrolls out of view, a bar pins across the top of the page and slides away when you scroll back up. It reads **Investments** followed by the accounts in view, the same label as the phone header (for example **Investments – RRSP, TFSA** or **Investments – All but TFSA**). The arrow beside it opens the account picker: tick one or more accounts, or clear it to go back to **All Investment Accounts**, without scrolling up. The picker also offers **Filter** and your [saved account filters](reports.md#saved-account-filters). On the right are the **Refresh** button, the **Total Portfolio Value** (marked when it is a partial figure, as on the Portfolio Summary), and a **+** that starts an investment or a cash transaction.

![The accounts bar pinned to the top of the Investments page while scrolled down](images/investments-floating-bar.png)

### Portfolio Summary

The **Portfolio Summary** card shows the **Total Portfolio Value** (holdings plus cash), then two groups of figures. Hover over any figure for an explanation of how it is worked out.

In the Folio and Pebble [UI styles](settings-and-security.md#theme-and-colour-theme), a faint chart behind the **Total Portfolio Value** shows the shape of your portfolio's value over its whole history, from the first month the accounts in view held anything to today. It is the line the **Portfolio Value Over Time** chart draws with **All** selected, so it plots your securities without the cash beside them, and it follows the account picker and redraws after a price refresh or a new transaction. A month that could not be valued, because a price or an exchange rate is missing, is left as a gap rather than drawn as a dip. The chart has no scale of its own: read the figures on the **Portfolio Value Over Time** chart further down the page. In Pebble, the coloured pill under the **Total Portfolio Value** is the **Gain/Loss** listed below it, in money and as a percentage.

![The Portfolio Summary card, with its values and returns](images/investments-portfolio-summary.png)

| Group | Figure | Description |
|-------|--------|-------------|
| **Values** | **Holdings Value** | The current market value of all the securities you hold |
| | **Cash Balance** | Uninvested cash sitting in your investment accounts |
| | **Total Gain** | Portfolio value minus net invested: realized and unrealized gains, dividends, and interest |
| | **Net Invested** | Your own money deposited, less withdrawals |
| | **Cost Basis** | What your current holdings cost, including purchase commissions |
| | **Gain/Loss** | Unrealized gain or loss: market value minus cost basis |
| **Returns** | **Simple Return** | (Market value - cost basis) / cost basis |
| | **TWR (Time-Weighted)** | The return of your investments, unaffected by when you deposited or withdrew money |
| | **MWR (Money-Weighted)** | The annual rate your own money earned, weighting each purchase, sale and dividend by when it happened |
| | **CAGR** | Your annualized growth rate based on net invested against the current value |

When a holding has no current price, or an exchange rate is missing, the card says the figures are incomplete, names what is missing, and shows **Portfolio Value (partial)** instead of a total.

### Asset Allocation

The **Asset Allocation** donut chart has a grouping toggle:

| Grouping | When available |
|----------|----------------|
| **By security** | Always |
| **By tag** | Only when your holdings are tagged |
| **By key** | Only when your holdings carry [`key:value` tags](tags.md#keyvalue-tags) |
| **By country** | Only when country allocation data exists (account cash alone does not count) |
| **By asset class** | Only when asset-class data exists (equities, fixed income, cash, and so on) |

![The Asset Allocation chart, grouped by security](images/investments-asset-allocation.png)

Each view shows the top 10 slices plus an **Other** band that groups the remaining smaller holdings. Allocation percentages always reconcile against the drawn slices, so the labels and the chart agree exactly. Each label shows the slice name and, on one line beneath it, its value followed by its share in brackets (for example `$12,300 (24.6%)`).

Click a slice **by security**, **by country** or **by asset class** to open it in the [Asset Allocation report](reports.md#asset-allocation-report), which lists what makes it up for the same accounts. The tag and key groupings do not open, because their slices overlap.

In every [UI style](settings-and-security.md#theme-and-colour-theme) the donut fills the card and each slice is named in a label beside it, with its value and share; hover over a slice for the full breakdown. Grouped by security, holdings past the ten largest are combined into one **Other** slice so that each slice keeps a label. Where the labels do not fit beside the donut, as on a phone, the chart shows the legend under it instead.

When a holding has no price, or no exchange rate into your reporting currency, it cannot be valued and is left out of every grouping. The chart then says that the percentages cover the known value only and names what is missing (the securities with no price and the currency pairs with no rate), so a share of 100% is never a share of the whole portfolio. Add the missing price on the security's price history, or the missing rate on the Currencies page.

- **By key** charts your portfolio's value-weighted split across the values of a chosen [tag key](tags.md#portfolio-allocation-by-key) (for example, splitting by a `country` or `strategy` key).
- **By country** performs a **geographic look-through**: rather than grouping by an ETF's listing exchange, it looks *through* your funds to their underlying holdings and reports true country-level exposure -- the top 10 countries individually, with the rest collapsed into an **Other Countries** band. The uninvested cash in your investment accounts is its own **Cash** slice, so this view and **By asset class** cover the same securities and cash.
- **By asset class** splits funds (and any GIC or Other security you have classified) into their stock, bond and cash components, with the rest collapsed into an **Other Asset Classes** band. The uninvested cash in your investment accounts counts in the **Cash** class, so the classes cover your securities and your cash together. A security's country and asset-class split come from its price provider where available, or from the **Geographical Allocation** and **Asset Allocation** sections of the security's form. Changing a security to a type with no **Asset Allocation** section (a stock, bond or crypto, for example) removes the asset split saved on it.

### Portfolio Value Over Time

The **Portfolio Value Over Time** chart plots the value of your investments with a range selector: **1D**, **1W**, **MTD**, **1M**, **3M**, **YTD**, **1Y**, **2Y**, **5Y**, and **All Time**. The 1D and 1W ranges use intraday prices where the price provider supplies them. Hover over the chart to read the value on any day.

Under the range buttons, the chart reports for the selected window:

- **Highest Value** and **Lowest Value**
- **Value Change** -- the value at the end of the window less the value at the start
- **Investment Result** and **Return** -- what your investments earned over the window, leaving out deposits, withdrawals and uninvested cash, so buying and selling do not move it

A **View report** link opens the full [Portfolio Value Over Time report](reports.md#investment-reports) for a richer breakdown.

![The Portfolio Value Over Time chart with its period result](images/investments-value-chart.png)

### Portfolio Performance

Beside the chart, the **Portfolio performance** card lists how your investments did over standard periods -- **1D**, **1W**, **1M**, **3M**, **YTD**, **1Y**, **2Y**, **5Y**, **10Y**, and **All time** -- each with the amount gained or lost and a time-weighted return. Deposits, withdrawals and uninvested cash are left out, so the figures measure your investments rather than your saving. Periods longer than your history are not shown.

![The Portfolio performance card](images/investments-performance.png)

### Cash vs. Investment Performance

The **Portfolio Summary** card's **Total Gain**, and the **Total Portfolio Value** it is built from, include your uninvested cash: money sitting in a brokerage's cash account that has not bought anything yet. **TWR**, **MWR**, and the **Investment Result** and **Return** on the **Portfolio Value Over Time** chart and the **Portfolio performance** card leave that cash out entirely -- a deposit into an investment account moves none of them, and neither does a withdrawal. That is why transferring money into a brokerage can change the Total Portfolio Value without moving TWR or MWR at all: the cash counts toward what you are worth, not toward what your investments earned.

### Holdings by Account

The **Holdings by Account** card lists your positions grouped by account. Each account's row shows its total market value and gain; click it to expand the positions.

![Holdings by Account, with one account expanded](images/portfolio-holdings.png)

Each holding displays:

| Column | Description |
|--------|-------------|
| **Symbol** | The security's symbol and name. Click it to open the [security's detail page](#security-detail-page) |
| **Shares** | Number of shares or units held |
| **Avg Cost** | Your average cost per share |
| **Price** | Latest market price |
| **Cost Basis** | What you paid for the holding |
| **Mkt Value** | Current total value (shares x price) |
| **Gain/Loss** | Difference from cost basis, in money and as a percentage |
| **% Port** | The holding's share of the portfolio |

Each account also has a **Cash** row with its **Available Balance** (click it to see the cash account's transactions) and an **Account Total**. Gains are shown in green and losses in red. Click a column heading to sort by it, and use **Columns** to choose which columns to show. Holdings in a foreign currency show their value in that currency and, converted, in your home currency.

### Transfers Recorded as Two Rows

If Monize finds a share transfer that was entered twice -- once as a Transfer Out in one account and once as a Transfer In in another -- a **Transfers recorded as two separate rows** card lists each pair with a **Link** button. Until the two rows are linked, the receiving account cannot inherit the cost basis, so its gain reads as unknown.

---

## Transactions

The **Transactions** section at the bottom of the page is the investment register. It lists every transaction, a page at a time. Two toggles control it:

- **Brokerage** / **Cash** -- the security transactions, or the transactions in the investment accounts' cash
- **Table** / **Calendar** -- a list, or a month calendar (see below)

In the table, the search box and the **Filters** button above the list narrow it, and work as they do on the [Transactions](transactions.md#searching-and-filtering) page: each filter you set becomes a chip you can click to change or remove, and typing in the search box offers the filters that match, such as a symbol, an action or a period. When nothing matches, the list says which filter to remove, and how many transactions each would bring back.

![The brokerage register with the filter panel open and two filters applied](images/investments-filters.png)

- **Brokerage** filters by **Symbol**, **Action** and **Date**. The symbols are listed with their names, and you can tick several
- **Cash** filters by **Date**, **Category** and **Payee**

Only the symbols, actions, categories and payees your transactions use are offered. The Cash register's search works exactly like the one on the [Transactions](transactions.md#search-syntax) page; the Brokerage one is described under [Searching the Brokerage Register](#searching-the-brokerage-register).

Both registers' filters are remembered in this browser, so they still apply when you come back to the page or reload it; **Clear all** removes them. They are [kept separately for each user](settings-and-security.md#sharing-a-browser) of the browser. Switching to another person's finances forgets them, and a remembered security, payee or category that has since been deleted is dropped from the filter. To keep a set of filters you use often, [save it](transactions.md#saved-filters) with **Save these filters** at the bottom of the panel, and bring it back from the **Saved** button beside **Filters**; the two registers each keep their own.

Each row shows its date, account, action, symbol, shares, price, **Fees/Taxes** (the transaction's fees and taxes together, or a dash when it has none), total, and reconciliation status, with **Edit**, **Duplicate** and **Delete** buttons (see [Duplicating a Transaction](#duplicating-a-transaction)). **+ New Brokerage Transaction** (or **+ New Cash Transaction**) adds a transaction.

Click a column heading to sort the register by that column, and click it again to reverse the order, the same way as on the [Transactions](transactions.md) page. Both tabs can be sorted: the Brokerage register by date, account, action, symbol, shares, price, Fees/Taxes, total or status, and the Cash register by the same columns as the Transactions page. On a phone the columns appear as a row of buttons above the list. Each tab remembers its own sort in this browser. The cash balance beside each row is shown only while the Cash register is sorted by date; sorted by any other column, a note above the list says so.

In the Folio and Pebble [UI styles](settings-and-security.md#theme-and-colour-theme), the Brokerage register takes the same look as the Cash register. In Folio it is a ledger: each day's transactions sit under a row naming the date, in place of the Date column, and the status shows as a letter, **C** for cleared or **R** for reconciled, with a key under the table. In Pebble it is a list of day blocks headed Today, Yesterday, then the date. On a wide screen, clicking a transaction shows it in a side panel that stays beside the list as you scroll, the same panel the Cash register uses: the security, action, date, account, the cash account it moved money through, shares and price, each fee and tax, a distribution's gross amount and income category, a redemption's accrued interest, its status and description, with buttons to edit, duplicate or delete it. On a narrower screen, clicking a transaction opens it for editing. Both styles look the same on a phone, where you press and hold a transaction for Edit, Duplicate and Delete. In the Cash register, the figure beside each day is the cash balance at the end of that day when one cash account is in view, the same balance as the [Transactions](transactions.md) register shows, and the day's net amount when several are. The Brokerage register shows the date on its own, because security transactions have no running balance.

### Searching the Brokerage Register

The Brokerage register's **Search** box uses the same syntax as the [Transactions search](transactions.md#search-syntax), over a security transaction's own fields. A word finds the transactions whose symbol, security name, action or memo contains it; a word that reads as a number also matches that exact total, number of shares or price, and one that reads as a date matches that date. A line under the box shows how Monize read your search, and the **?** button lists the syntax; choose an example to put it in the box.

| Type | To find |
|------|---------|
| `has:fees` | Transactions with any fee (also `has:taxes`, `has:charges` for either, `has:memo`) |
| `-has:charges` | Transactions with no fees or taxes |
| `symbol:aapl` | Symbol or security name contains aapl |
| `action:reinvest` | Any reinvestment; `action:=buy` finds buys only. The action is matched by its English name as Monize stores it (`buy`, `dividend`, `capital gain`, `reinvest interest`), in any language |
| `qty:>=100` | 100 shares or more |
| `price:10..20` | Price from 10 to 20 |
| `amount:>1000` | Total over 1000 |
| `date:2026-03` | Any day in March 2026 |
| `memo:"year end"` | Memo contains year end |

The fields are `symbol` (or `security`), `action`, `memo`, `account`, `amount` (the total), `quantity` (or `qty`, `shares`), `price`, `date`, `status`, and `has`. A security transaction has no payee, category, tag or reference number, so those fields are not offered here.

### Investments Calendar

Switch to **Calendar** to see the month as a calendar. The **Layers** buttons choose what each day shows:

- **Transactions** -- the investment transactions on that day
- **Values** -- the portfolio's value at the end of the day
- **Daily change** -- how much the portfolio moved that day, as a percentage

Use the arrows and **Today** to move between months, or click the month to jump to another one. Notes you have added to days (from any calendar in Monize) appear as banners across their days. Click a day to add a note to it, or to start a new investment transaction on that date.

![The investments calendar, showing each day's value and daily change](images/investments-calendar.png)

Click a day's percentage to open **What moved on** that date: the **Market movement** for the day, then the securities that rose (**Gains**) and fell (**Losses**), each with its shares and its price before and after. Cash, distributions and trades are reported separately, so a deposit is not mistaken for a gain.

![What moved on a day: the day's market movement, broken down by security](images/investments-daily-movement.png)

For the biggest daily moves across your holdings at a glance, add the [Top Movers](dashboard.md#top-movers) widget to your dashboard.

---

## Investment Transaction Types

| Action | Description | Cash Impact |
|--------|-------------|-------------|
| **Buy** | Purchase securities | Cash decreases |
| **Sell** | Sell securities | Cash increases |
| **Short Sell** | Sell shares you do not hold. The holding goes below zero (a short position) and the proceeds are held against it until you cover it; selling more than you hold sells your shares first and shorts only the rest | Cash increases |
| **Buy to Cover** | Buy back the shares of a short position. The gain or loss (what the short sale brought in, less what the cover cost) is realized on the cover's date; any shares bought beyond the short are an ordinary holding | Cash decreases |
| **Dividend** | Cash dividend received | Cash increases |
| **Interest** | Interest income received | Cash increases |
| **Capital Gain** | A capital gain distribution | Cash increases |
| **Short-Term Capital Gain** / **Medium-Term Capital Gain** / **Long-Term Capital Gain** | A capital gain distribution, by holding period | Cash increases |
| **Other Income** | Other income a security paid you; it counts with your dividends | Cash increases |
| **Return of Capital** | A distribution that returns part of your investment; it lowers your cost basis | Cash increases |
| **Reinvest Dividend** | Dividend reinvested as additional shares | No cash change |
| **Reinvest Interest** | Interest reinvested as additional shares | No cash change |
| **Reinvest Short-Term Cap Gain** / **Reinvest Medium-Term Cap Gain** / **Reinvest Long-Term Cap Gain** | A capital gain distribution reinvested as additional shares | No cash change |
| **Other Expense** | An expense of a security, such as a custody fee. Enter it as fee or tax lines, each with an optional Expense category; its total is their sum. The security is optional | Cash decreases |
| **Stock Split** | Multiplies the shares you hold in the account (for example 2 new shares for every 1 old). The register shows the ratio in place of a share count, as **2:1** | No cash change |
| **Add Shares** / **Remove Shares** | Add or remove shares without a purchase or sale (for example a gift or a correction). Add Shares can carry an optional cost per share as its cost basis; without one the gains on those shares are unknown | No cash change |
| **Adjust Cost Basis** | Corrects what your shares cost, when your broker's statement shows another cost basis for the same shares; see [Adjusting the Cost Basis](#adjusting-the-cost-basis) | No cash change |
| **Redeem CD/Bond** | A bond or certificate of deposit paying back its principal, with any accrued interest | Cash increases |
| **Transfer** | Move shares to another investment account, keeping their cost basis. The register shows the two sides as **Transfer Out** and **Transfer In** | No cash change |
| **Buy to Open** / **Sell to Close** | Buy or sell contracts of a traded option you hold; see [Trading Options](#trading-options) | Cash decreases / increases |
| **Sell to Open** / **Buy to Close** | Write contracts of a traded option, and buy them back; see [Trading Options](#trading-options) | Cash increases / decreases |
| **Expire** | Closes the whole position in a traded option at zero; see [Expiry, Exercise and Assignment](#expiry-exercise-and-assignment) | No cash change |
| **Exercise** / **Assigned** | Closes contracts of a traded option you hold (Exercise) or wrote (Assigned) and writes the linked buy or sale of the stock at the strike, which moves the cash | Through the stock trade |
| **Grant** / **Vest** / **Exercise (Employee Option)** / **Expire (Employee Option)** | An event on an employee stock option grant, with a number of options (and, for a grant or an exercise, the strike). It changes the grant's counts in the [Employee options panel](#employee-stock-options), and no holding and no balance. An exercise recorded from the panel also writes the purchase of the shares | No cash change |

---

## Creating Investment Transactions

1. Navigate to **Investments**
2. Click **+ New Transaction** and choose **Investment Transaction** (or use **+ New Brokerage Transaction** in the register)
3. Pick the **Brokerage Account** and the **Transaction Type**
4. Fill in the details and click **Create Transaction**

![The New Investment Transaction form, filled in for a purchase](images/investment-transaction-form.png)

### Transaction Fields

| Field | Description |
|-------|-------------|
| **Brokerage Account** | The investment account (for a transfer, **From Account** and **To Account**) |
| **Date** | Transaction date |
| **Transaction Type** | Buy, Sell, Dividend, and so on (see above) |
| **Funds From** / **Funds To** | For a buy or sell, the account the money comes from or goes to. The linked cash account is the default |
| **Security** | The security involved. Type to filter the list; when what you type matches no security, **Create** opens the new-security form with it filled in, without leaving the transaction |
| **Quantity (Shares)** | Number of shares or units |
| **Price per Share** | Price per share or unit |
| **Fees and Taxes** | Each fee or tax on its own line (see [Fees and Taxes](#fees-and-taxes)). A transaction may have none |
| **Description (optional)** | Optional notes |
| **Status** | Unreconciled, Cleared, Reconciled, or Void. A void transaction stays in the register but moves no shares and no cash |
| **Total Amount** | The total, calculated from quantity, price and the fees and taxes; you can also type the total and Monize works out the price |

Some types ask for different fields: a dividend, interest or distribution asks for a **Gross Amount** (what it paid before fees and taxes) and, except for a return of capital, an optional **Income Category**; a stock split asks for **New shares** and **Old shares**; a transfer asks for the **Cost per Share**; a bond redemption asks for **Accrued Interest**; a cost basis adjustment asks for the cost basis on your statement, or the change, and nothing else. When the security trades in a different currency from the account, the form adds an **Exchange rate** and a **Converted Total**.

A bond linked to a government bond programme also asks for its **Bond series**. A Polish savings bond's series follows from the date. A US Treasury security is sold at auction, so a buy names its auction: **Find the auction** lists the auctions issued within a month of the transaction's date, read from TreasuryDirect, each with its term, CUSIP, auction, issue and maturity dates, rate and price, and the buttons above the list narrow it to one term. Choosing one fetches the series if Monize does not hold it yet, sets the date to the issue date (when an auction purchase settles) and, when the price is empty, sets it to the auction price; a TIPS price is left to you, because it includes the inflation adjustment the auction price does not. An auction that has been announced but not held is listed and can be chosen once its results are published.

A US savings bond (Series **I** or **EE**, bought in TreasuryDirect) is not sold at auction: its series is the six-month window its fixed rate is sold for (I202611 is a Series I bond issued from November 2026 to April 2027), and it follows from the date. A savings bond is bought to the cent, so one unit is 0.01 USD of face value: a 1,000.00 USD bond is a quantity of 100,000 at a price of 0.01. Its value is what TreasuryDirect shows: interest is added on the first day of each month and compounded every six months from the issue date (the first day of the month of purchase); it can be cashed from 12 months after the issue date, and cashed before five years it pays the value it had three months earlier. A Series I bond's rate combines its fixed rate with the semiannual inflation rate Treasury announces each May and November; until a period's inflation rate is published its value is unknown. A Series EE bond is worth at least twice its price at 20 years; its rate after 20 years is not published yet, so its value from then on is unknown.

### Fees and Taxes

A buy, a sell, a reinvestment and every distribution can carry fees and taxes, one per line: a brokerage fee beside an exchange fee, a transaction tax on a purchase, or several withholding taxes on one dividend. Click **Add Fee or Tax** to add a line, then choose:

| Column | Description |
|--------|-------------|
| **Type** | **Fee** or **Tax**. Only a label: both are handled the same way |
| **Category** | An optional Expense category. Type a name that does not exist yet to create it |
| **Amount** | In the security's currency |
| **Memo** | Optional, such as "US withholding" |

The trash button removes a line. Under the lines, the totals row shows the **Fees**, the **Taxes** and the **Total charges**. On a phone, each line is a card of its own.

How the charges count:

- A buy's fees and taxes are part of what the shares cost; a sale's come off what it fetched. Your cost basis and realized gains include them, exactly as a single commission always did.
- A distribution deposits its gross less its fees and taxes. The summary under the form shows the **Gross**, the **Taxes**, the **Fees** and the **Net deposited**. You can type either the gross or the net: whichever you typed last stays put when the fees and taxes change, and the other follows. A dividend of $10.00 with $2.50 withheld deposits $7.50 and reports $10.00 of dividend income.
- The **Income Category** of a dividend, interest, capital gain or reinvestment takes an Income category; it is optional.

![A dividend of $100.00 with three taxes withheld, which deposits $75.00 and reports $100.00 under Investment Income](images/investment-dividend-charges.png)

An investment transaction recorded before fees and taxes had lines opens with its commission as one uncategorized fee.

A dividend or other distribution that had a commission before fees and taxes came off a distribution's amount is marked **Review charge** in the register, and a notice above the register counts them; **Show them** lists only those. Open one to choose what happened: keep it (the deposit was the net), lower the deposit by the charge (the amount you entered was the gross), or remove the charge (none was paid). Saving clears the mark.

In the register at **Normal** density, and on a phone, each row shows a **Fee** and a **Tax** pill with their count and amount, a distribution's gross, and its income category. At **Compact** and **Dense** density there is no room for them, but a row left for review still shows **Review charge** beside its symbol.

Use the arrow beside **Create Transaction** to choose **Create Transaction & New**, which saves and clears the form for the next entry, keeping the account, the date and the transaction type. To change a transaction, click **Edit** on its row (the form then has **Update Transaction**).

### Duplicating a Transaction

Click **Duplicate** on a row in the brokerage register to start a new transaction from it, such as next quarter's dividend from the same fund. The **Duplicate Investment Transaction** form opens with the row's account, transaction type, security, funding or deposit account, shares, price, fees and taxes, income category and description filled in. Change whatever differs, usually the date and the amount, then click **Create Transaction**.

![The Duplicate Investment Transaction form, copied from a dividend and dated today](images/investment-duplicate-form.png)

The original row is not changed. The copy is dated today and starts as **Unreconciled**. For a security priced in another currency, the exchange rate is looked up again for the new date rather than copied from the original. Duplicating either side of a transfer opens a new **Transfer** between the same two accounts.

### Quick Fill from Recent Transactions

A new investment transaction has a **history button** (clock icon) next to the **Brokerage Account**. Click it to list your most recent investment transactions, then pick one to fill the form with its transaction type, security, amounts, funding or deposit account and description. The account and the date stay as you set them, and the status starts as **Unreconciled**.

![The history list beside the Brokerage Account, showing the account's recent transactions](images/investment-quick-fill.png)

| Form state | What the list shows |
|------------|---------------------|
| **No security chosen** | The most recent transactions in the chosen account (in every account, if none is chosen yet) |
| **Security chosen** | The most recent transactions for that security in the chosen account |

The list holds as many entries as the cash form's quick fill: set it under **Settings -> Preferences -> Transactions -> Recent transactions in quick-fill** (see [Transactions](transactions.md#quick-fill-from-recent-transactions)). The history button only appears on a new transaction, not when you edit or duplicate one. If you pick a transfer, the form becomes a new **Transfer** from the chosen account, and you choose the **To Account** yourself.

### Total Amount or Price: Which One Wins

**Quantity**, **Price per Share** and **Total Amount** describe the same trade, so changing one recalculates another -- but only one direction at a time, decided by whichever you last typed:

- Edit **Quantity**, **Price per Share** or a fee or tax and the **Total Amount** recalculates from them.
- Edit **Total Amount** directly and Monize works out the **Price per Share** that produces it, keeping every cent of what you typed. A brokerage statement that says a sale of 141 shares came to $820.91 is stored as exactly $820.91, rather than rounded to a price of $5.82 and multiplied back out to $820.62.
- Type **Quantity** and **Price per Share** yourself, then a **Total Amount** that is more than the shares cost (or, for a sale, less than they fetched), and the difference your own fees and taxes do not account for becomes a fee line of its own instead, the way Microsoft Money reads a broker's confirmation: 10 shares at $100.00 for a total of $1,005.00 is a $5.00 fee, not a price of $100.50. Monize resizes that line as you change the total and removes it when nothing is left over; the plus button on another line moves the amount onto that line instead. A total that leaves no such difference works out the price as above.

An imported transaction can carry a total that its quantity, price and fees do not add up to. Microsoft Money's **Renew CD** is one: it records a certificate of 505.05 at $1.00 with a $0.18 fee and $15.05 of interest, and pays $504.87 into the cash account, interest included. Monize keeps the recorded total, so it matches the cash account. When you edit such a transaction, a note under the total says what the other fields come to, and **Use ... instead** replaces the total with that figure. Until you do that, or change the quantity, the price or the total, a change to the interest or a fee moves the cash by that change alone.

Whichever of the two you edited last is what gets saved; reopening the transaction later and editing only the description does not re-trigger either recalculation.

### Un-splitting a Split Cash Transaction

The cash side of an investment transaction is one amount: the trade's. Monize no longer lets you split it into category or transfer lines, but a cash transaction split before that change, often by an import, can still carry lines. While it does, Monize refuses to change, void or delete the investment transaction, because doing so would leave the lines' amounts, and any transfer line's transaction in another account, out of step with the trade.

When you hit that refusal (saving the investment transaction, changing its status, or deleting it from either register), Monize offers to **Un-split** the cash transaction instead. The dialog lists every line that will be removed, names the account of each transfer line, whose transaction in that account is deleted with it, and shows the amount, which stays exactly as it is. It also warns you when the cash transaction is reconciled, and, naming the account, when a transfer line's transaction in another account is reconciled, since deleting it changes a completed reconciliation there. When the investment transaction has two split cash transactions (a transfer between two investment accounts), the dialog takes you through both, one after the other. If the cash transaction changes after the dialog opened, nothing is removed: the dialog shows the lines as they are now and asks you to approve again. Approve it, then make your change to the investment transaction again. An un-split cannot be undone from the action history; the lines would have to be entered again by hand. The [AI Assistant](ai.md#making-changes) and the MCP server can make the same change, through a confirmation card that lists the same lines.

---

## Stock Options

Monize records two kinds of option, the way Microsoft Money does: **options traded on an exchange** (calls and puts you buy or write in a brokerage account) and **employee stock options** (grants from an employer that vest over time). Both live in an ordinary investment account; there is no separate account type.

### Option Securities

A traded option is a security of type **Option**. Choose that type on the [security form](#security-fields) and an **Option details** section appears:

| Field | Description |
|-------|-------------|
| **Underlying security** | The stock the option is on: one of your own securities, never another option |
| **Call or put** | **Call** (the right to buy the stock) or **Put** (the right to sell it) |
| **Strike price** | The price per share the option lets you buy or sell at |
| **Expiration date** | The last day the option can be exercised |
| **Contract size** | Shares per contract. Left empty, a traded option has **100** |

Type the option's symbol in the OCC format your broker shows, such as `AVGO271217C00300000` (a call on AVGO expiring 17 December 2027 at a strike of 300), and Monize fills in whichever of the underlying, call or put, strike and expiry are still empty. The underlying is filled in only when you already have a security with that symbol. Every field stays editable, and a symbol in any other format fills nothing.

### Trading Options

On a security of type Option, the **Transaction Type** list adds the four option trades:

| Action | What it does | Cash Impact |
|--------|--------------|-------------|
| **Buy to Open** | Buys contracts you do not hold yet, opening (or adding to) a long position. What you pay, with its fees, is the position's cost | Cash decreases |
| **Sell to Close** | Sells contracts you hold. The gain or loss against their average cost is realized on the sale's date | Cash increases |
| **Sell to Open** | Writes contracts: you sell options you do not hold, and receive the premium. The position goes below zero, like a [short sale](#investment-transaction-types), and the premium is held against it until you close it | Cash increases |
| **Buy to Close** | Buys back contracts you wrote. What the writing brought in, less what the buy-back cost, is realized on its date | Cash decreases |

For these trades the form asks for **Contracts** in place of shares, and the **Price per Share** is the per-share premium the market quotes (a hint under it reads, for example, "1 contract = 100 shares"). Monize stores the quantity in shares of the underlying, contracts times the contract size, so 2 contracts of 100 at a premium of 3.50 are 200 shares costing 700.00 plus fees. The holdings list shows the position in contracts, and a written position as "(short)": it is worth less than nothing, and counts in net worth that way, just as a short sale does.

| Example (contract size 100) | Contracts after | Cost after | Cash | Realized |
|------------|---------|---------|------|----------|
| Buy to Open 2 contracts at 3.50, fee 1.30 | 2 | 701.30 | -701.30 | |
| Sell to Close 1 contract at 5.00, fee 0.65 | 1 | 350.65 | +499.35 | 148.70 |

The four trades work everywhere a buy or a sell does, including [bills and deposits](bills-and-deposits.md) and the AI Assistant.

### Expiry, Exercise and Assignment

An open option ends in one of three ways, each its own transaction type on the option.

**Expire** closes the whole position at zero, as of the date you give. You enter no quantity, price or cash: Monize takes the whole position the account held just before that date. A long option realizes its remaining cost as a loss; a written option realizes the premium it still holds as a gain. Expire moves no cash.

Nothing closes an option for you. Once an open option is past its expiration date, the holdings list marks it **Expired, still open** and gives it no price: the market no longer quotes it, so rather than valuing it at its last close, the portfolio lists it among the holdings missing a price. Beside the badge, **Expire** records the expiry (after you confirm it), and **Record an exercise or assignment instead** opens a new transaction on the option, dated its expiry. The expiration day itself is still priced.

> [!NOTE]
> Once an expiry is recorded, a change to the option's earlier trades (back-dating one, editing its quantity or deleting it) is refused, because the expiry would no longer close exactly what was open. Delete the expiry, make the change, and record it again.

**Exercise** (on a long option) and **Assigned** (on a written one) close contracts and write the stock trade they cause, in one step. You enter the **Contracts**, and optionally the investment account to **Settle the stock in** (this account by default), a **Commission**, and the cash account the stock trade pays from or into. Monize then writes two linked rows: the option row, and a buy or sale of the underlying at the strike, which carries the cash and the commission. Under the fields, **What this records** shows the stock trade, the strike, and the cash paid or received. When the cash account is in another currency than the stock, the form asks for the exchange rate, as a buy or sale does, and shows what posts to the cash account.

![The New Investment Transaction form on a call option, with Exercise selected](images/option-exercise-form.png)

The option itself realizes nothing. Its premium moves into the stock trade instead:

| You | The stock trade | The premium |
|-----|-----------------|-------------|
| Exercise a call you hold | You buy the shares at the strike | What you paid for the call is added to the shares' cost basis |
| Exercise a put you hold | You sell the shares at the strike | What you paid for the put is taken off the sale's proceeds |
| Are assigned on a call you wrote | You sell the shares at the strike | What you received for the call is added to the sale's proceeds |
| Are assigned on a put you wrote | You buy the shares at the strike | What you received for the put is taken off the shares' cost basis |

For example, a put written at a strike of 50 for 2.00 a share, with a 0.65 fee, brought in 199.35. When it is assigned, you buy 100 shares for 5,000.00 in cash, and their cost basis is 4,800.65. If the option's own cost is unknown (it was bought with no price, say), the stock's cost basis or proceeds is shown as unknown too, rather than the strike alone. If you change the option's earlier trades later, the premium carried into the stock is worked out again.

An exercise cannot close more contracts than the account holds on the date, and an assignment more than it has written. Exercising a put, or being assigned on a call, sells shares, so the account the stock settles in needs them: Monize does not open a short position in the stock for you.

The two rows are one entry. The stock row opens read-only, with a link to **Edit the exercise** (or the assignment); editing the option row changes both, and deleting either row deletes both, with the stock trade's cash. Expire, Exercise and Assigned cannot be part of a split transaction or a bill.

### Employee Stock Options

An employee stock option grant is a security of type **Employee stock option**, tracked in the investment account your employer's plan uses. Monize counts how many options are vested, unvested, exercised and expired, and shows what they would be worth if exercised today. **Employee options are never part of net worth, the portfolio's value or any other total.**

**Adding a grant.** Choose **+ New Transaction**, then **Employee Option Grant** (or **Add a grant** on the panel below). The form asks for:

| Field | Description |
|-------|-------------|
| **Account** | The investment account that holds the grant |
| **Name** | The grant's name, such as "2026 option grant" |
| **Symbol** | Optional. Left empty, it is the company stock's symbol followed by ESO |
| **Company stock** | The stock the options are on, one of your securities |
| **Grant date** / **Expiration date** | When the options were granted, and the last day they can be exercised |
| **Options granted** | A whole number of options |
| **Strike price** | The price per share you pay on exercise |
| **Tax kind** | **Non-qualified (NSO)** or **Incentive (ISO)**; see below |
| **Vesting** | A schedule: 25% after 1 year, then yearly, monthly or quarterly, or **Custom** (the first vest's months and percentage, then each later vest's percentage and how many months apart) |

Under the schedule, a preview lists every vest that will be recorded, with its date and number of options. Each vest is the percentage of the grant rounded down to whole options, and the last vest takes whatever the rounding left, so the whole grant always vests. A vest that would fall after the expiration date is refused. **Add grant** records the grant and every vest, future ones included; a future vest counts once its day comes. No expiry is recorded: the grant reads as expired after its expiration date.

![The Add an employee option grant form, with its vesting preview](images/employee-option-grant-form.png)

**The Employee options panel** appears below **Holdings by Account** on the Investments page, and on an investment account's own page, once you have a grant. It follows the account selection at the top of the page. For each grant it shows the company stock, strike, expiry and tax kind, and the options **Granted**, **Vested**, **Exercised**, **Expired**, **Outstanding**, **Vested outstanding** and **Unvested**, then the **Next vest**, the **Company stock price** and its date, and the **intrinsic value** of the vested and of the unvested options: what exercising them at today's price would gain over the strike, never less than zero. There is no total across grants.

![The Employee options panel, showing one grant's counts and values](images/employee-options-panel.png)

The counts are always shown. The values need the company stock's price: without a stored price for it the panel names the stock and asks you to add a price or a symbol, and a grant with no company stock linked says "Link the company stock to see its value". A grant in another currency than its company stock shows no price and no values, because the stock's price is not in the grant's currency: the panel names both currencies, and **Exercise** stays disabled until you edit the grant's security and set its currency to the stock's. After the expiration date, every option still outstanding reads as expired.

**Exercising.** Click **Exercise** on a grant with vested options. Enter the **Date**, the **Options to exercise** (at most the vested outstanding), **How** you exercise, and the company stock's **Market price** on the day, filled in from its close on that date. The shares go to the account you choose under **Shares go to** (the grant's account by default), and the cash moves through its linked cash account unless you choose another. **What will be recorded** shows the cost at the strike, the taxable benefit, the cash and the shares you keep before you save. When the cash account is in another currency than the grant, an **Exchange rate** field appears, filled in from the market rate on the date.

![The Exercise employee options form](images/employee-option-exercise-form.png)

| How | What Monize records | Cash |
|-----|---------------------|------|
| **Exercise and hold** | An **Exercise (Employee Option)** on the grant, and a **Buy** of the shares at the strike, with the commission | Out: the strike times the shares, plus the commission |
| **Same-day sale** | The same exercise and buy, then a **Sell** of every share at the **Sale price**, with the commission | In: the sale less what the shares cost at the strike and the commission |
| **Sell to cover** | The exercise and buy, a **Sell** of enough shares (**Shares sold**, filled in for you) to pay the strike, the commission and the **Tax withheld**, and an **Other Expense** for the tax withheld under the **Expense category** you pick | The two trades and the expense together; you keep the rest of the shares |

The tax withheld is an expense, not a selling cost, so it does not lower the sale's proceeds or its gain.

The **tax kind** decides the shares' cost basis. From a **non-qualified (NSO)** grant, which is also how every Canadian employee option is treated, the shares take the market price on the exercise day as their cost: the spread over the strike is added to the basis and shown as the taxable benefit. From an **incentive (ISO)** grant, the shares' cost is the strike.

For example, exercising and holding 16 options of an NSO grant with a strike of 350.00, on a day the stock closes at 400.00, with a 10.00 commission, pays 5,610.00 in cash. The 16 shares cost 5,610.00 plus the spread of 16 x 50.00 = 800.00, a basis of 6,410.00, and 800.00 is shown as the taxable benefit.

The rows of one exercise belong together, and each shows "From employee option exercise". Deleting any one of them deletes the whole exercise, with its cash; undo restores it. They cannot be edited one at a time: to change an exercise, delete it and record it again from the Employee options panel.

---

## Securities Management

Securities represent the stocks, ETFs, mutual funds, bonds, and other instruments you hold.

### Accessing Securities

Navigate to **Tools > Securities** to manage your list of securities.

![The Securities page, listing each security with its holdings, exchange, currency and price provider](images/securities-list.png)

The page shows the **Total Securities**, **Types**, **Exchanges**, and **Currencies** you hold, a search box (by symbol, name or ISIN), and an **All** / **Active** / **Inactive** filter. An **ISIN** column appears once one of your securities has one. Each row shows the security's **Symbol**, **Name**, **Type**, **Shares** held and their **Value**, **Exchange**, **Currency**, price **Provider**, the **Source** of the latest price, and its **Status**. Click the star to make a security a favourite, or click a row to open the [security's detail page](#security-detail-page).

### Security Fields

Click **+ New Security**, or **Edit** on a security's row, to open the security form. Type a symbol or name and click **Lookup** to fill in the details from the price provider.

![The Edit Security form](images/security-form.png)

| Field | Description |
|-------|-------------|
| **Symbol** | Ticker symbol (e.g., AAPL, VGRO.TO) |
| **ISIN** | The security's 12-character international code (ISO 6166), such as `US0378331005`. Optional. **Lookup** fills it in when the price provider reports it (London Stock Exchange and Deutsche Börse do). The last digit is checked, so a mistyped code is refused. The same fund listed on two exchanges has one ISIN, so several securities may share it |
| **Name** | Full name (e.g., Apple Inc.) |
| **Type** | Stock, ETF, Mutual Fund, Bond, GIC / Term Deposit, Option, Employee stock option, Cryptocurrency, or Other. An option type adds its option details; see [Option Securities](#option-securities). A GIC adds the terms of its contract; see [GICs and Term Deposits](#gics-and-term-deposits) |
| **Exchange** | Stock exchange (NYSE, NASDAQ, TSX, etc.), filled in from the ticker |
| **Currency** | The currency the security trades in |
| **Quote Provider** | Where prices come from: Auto, Yahoo, MSN, LSE, Deutsche Börse, Web page table, or the bond engine. Leave it on the default to use the instance's default provider |
| **Price table webpage** | Shown below **Quote Provider** when it is **Web page table**: the address of a page with a table of daily prices. **Test** reads it and shows the columns it found and the newest rows |
| **Disable automatic price updates** | Stop fetching prices for a security no provider can price; you then enter its prices yourself |
| **Description** | Free-text notes, filled in from the provider's profile during lookup |
| **Website** / **Investor relations website** | Links shown on the detail page |
| **Tags** | Tags that drive the by-tag and by-key allocation views |
| **Geographical Allocation** / **Asset Allocation** | The fund's country and asset-class split, as percentages, where the provider does not supply it. Asset Allocation is also offered for GICs and Other securities, so they can be counted as Cash or another class |
| **Price change alert (%)** | Notify you when the price rises or falls by at least this percentage from one session to the next (leave blank to turn off). **Include a chart in price alerts** adds a price chart to the alert |
| **Favourite** | Show the security first in lists |

Bonds also have a **Bond kind** and **Country**, which link the security to a supported government bond programme so Monize can work out its value.

### GICs and Term Deposits

A GIC, term deposit or certificate of deposit held in an investment account is a security of type **GIC / Term Deposit**. Choose that type on the security form and a **GIC / term deposit details** section appears, for the terms printed on the certificate or contract. Every field is optional, so enter what you know:

| Field | Description |
|-------|-------------|
| **Annual rate** | The yearly interest rate, in percent |
| **Contract number** | The certificate or contract number, as the institution prints it |
| **Issue date** / **Maturity date** | The first day that earns interest, and the day the deposit ends. The maturity date must be after the issue date |
| **Interest paid** | How often the contract pays interest: monthly, quarterly, every six months, every year, or at maturity |
| **Payment day** | The day of the month interest is paid: the same day as the issue date, or the last day of the month. Choosing **At maturity** hides and clears it |
| **Compounding** | Shown instead of **Payment day** when interest is paid at maturity: how often interest is added to the deposit, or none for simple interest |
| **Day count** (under **More details**) | How the contract counts days to work out interest. Choose one only if your contract names it. Until you do, it is recorded as not stated and the form shows the method Monize assumes: actual days, with a 365-day year (366 in a leap year) |

The terms appear under **About** on the security's detail page. They are a record of the contract: they do not change the GIC's price, value or cost.

- **No price lookup.** Monize never asks a price provider about a GIC, because a symbol you make up can match a real ticker. The lookup and quote provider fields are hidden. Its price comes from your transactions, or from a price you [enter yourself](#manual-price-management). Its detail page has no **Refresh** button and no **News** tab, and its **Price history** tab has no buttons to fetch prices.
- **Changing another security to a GIC** deletes the prices that came from a price provider, because they may belong to a different security. Prices you entered, imported prices and prices from your transactions stay. If you undo the change, Monize fetches the provider's prices again, from your first transaction in the security (or for the last year if there is none), unless automatic price updates are disabled for it.
- **Asset class.** When you create a GIC with both dates and leave **Asset Allocation** blank, it is counted as **Cash** for a term of one year or less and as **Fixed Income** for a longer one. You can change it at any time. A security you already had keeps its allocation when you change its type to GIC.
- **Changing the type** of a GIC to another type deletes its terms. The form warns you before you save, and Undo brings them back.

### Prices from a table on a web page

For a security no provider covers (a gold coin, a fund sold only by its issuer), choose **Web page table** as the **Quote Provider** and enter the address of a page that lists its daily prices in a table, such as a "historical prices" page.

- The table is found by its header row, which needs a date column and a closing-price column. The column names are recognised in every language Monize is translated into: for example **Date** / **Close**, **Datum** / **Schluss**, **Fecha** / **Cierre**, **Date** / **Clôture**, **Дата** / **Закрытие**, or **日付** / **終値**. A price word followed by which price it is also counts, such as **Cours de clôture** or **Prezzo di chiusura**. **Open**, **High**, **Low** and **Volume** columns are read when present. An adjusted close (**Adj Close**) is not taken as the close.
- Date and number formats are recognised from the cells, so `02.11.26` and `3.609,23 €` read as well as `November 02, 2026` and `95.69`. When a page can be read in more than one way and nothing on it says which, it is refused rather than guessed: a price such as `102,345` or `12.345` could have three decimals or none, and `01/02/2026` could be 1 February or 2 January. The other prices on the page, a dotted date (`02.11.2026`) or the language of the column headers settle the separator (Spanish headers do not, because Spain and Mexico write it differently, and neither does **Date** alone, which is both English and French), and short dates are placed by the order of the rows.
- The newest row is the current price and every row is added to the price history; the page is read again at every update. A page that shows only recent days builds up history over time.
- When the cells name a currency (`€`, `£`, or an ISO code such as `CHF`) that differs from the security's, the prices are refused rather than stored in the wrong currency.
- The security is never priced from Yahoo or MSN as a fallback, and the address must be a public website: local and private network addresses are refused.

### Adding Securities

Securities can be added:
- Manually from the Securities page
- From the investment transaction form (type it into **Security** and choose **Create**)
- During import (mapped or auto-created from your Microsoft Money or QIF data)

### Deactivating and Deleting Securities

A security you no longer hold can be **Deactivated** from its row: it disappears from the Active list but keeps its history. While it is deactivated its investment transactions cannot be added, edited, deleted or voided, so its share count stays where it was; to correct one, **Activate** it from its row first (the button is always offered on an inactive security), make the change, and deactivate it again. A security that nothing uses can be **Deleted**, which also deletes its price history. The delete is refused, with a count and a link to each kind of item, while a holding, an investment transaction, a bill or deposit (including a changed upcoming occurrence that buys or sells it), a GEM strategy, a security document or a pending AI review proposal still uses the security. Remove or change those first, or deactivate the security instead.

### Exchange Priority

When looking up securities, Monize searches its price providers and ranks results by exchange. If you primarily invest on non-US exchanges, you can set **Preferred Exchanges** in **Settings** to prioritize results from your exchanges. See [Settings > Preferred Exchanges](settings-and-security.md#preferred-exchanges) for details.

---

## Cryptocurrency

Monize tracks Bitcoin, Ethereum and other coins in two ways:

- **A crypto security** in an investment account, for coins you hold as an investment. The coin has a price history, gains and losses, a cost basis, and a place in your asset allocation, like any other holding. This section explains how
- **A crypto wallet account**, for coins you spend and transfer. The account is kept in the coin, with a register, transfers, and a balance converted at the coin's exchange rate. See [Cryptocurrency Wallets](accounts.md#cryptocurrency-wallets)

To track a coin as a security:

1. Use an [investment account](#investment-account-structure) in your own currency, such as a EUR, USD or CAD brokerage account. Create one for your crypto if you do not have one
2. Open **Tools > Securities**, click **+ New Security**, type the coin and the currency you buy it in as `<COIN>-<CURRENCY>`, and click **Lookup**. For example `BTC-EUR`, `ETH-USD` or `BTC-CAD`
3. Check that the **Type** is **Cryptocurrency**, the **Exchange** is **Crypto**, and the **Currency** is the second half of the symbol (`EUR` for `BTC-EUR`), then save

Then record buys and sells in the account like any other security, with quantities of up to eight decimal places (`0.00512340` BTC).

- **Prices** are refreshed daily, weekends included, because crypto markets do not close, and every 15 minutes while Monize is open (see [Automatic Updates](#automatic-updates)). The last year of prices is fetched when you add the security; to value a past date further back, use **Add Another Year of History** on its Price history tab (see [Historical Prices](#historical-prices)). Bitcoin's history reaches back to 2014 at most, and most other coins have less
- **Value in your reporting currency** is converted through your normal [exchange rates](currency-management.md), like any other holding. A `BTC-EUR` holding in a EUR account shows in your reporting currency, say CAD, at the EUR rate
- **No price in your currency?** Some coins have no pair in some currencies: there is no `BTC-ZAR`, for example. See [Coins Priced in Another Currency](#coins-priced-in-another-currency)
- **A coin per currency**: if you buy the same coin in two currencies, add a security for each (`BTC-EUR` and `BTC-USD`) and keep each in an account in that currency

> [!NOTE]
> **Which one fits?** Choose a security for coin you buy and hold: quantities take eight decimal places, and the Investments page shows what the coin has earned. Choose a [wallet account](accounts.md#cryptocurrency-wallets) for coin you pay with or move between wallets: its register reads like a bank account's, and amounts in the coin keep up to eight decimal places. A wallet needs the coin added as a [cryptocurrency](currency-management.md#cryptocurrencies) on the Currencies page; a security does not. You can use both, for example a security for long-term holdings and a wallet for the coin you spend.

### Coins Priced in Another Currency

If you buy a coin in a currency that has no pair of its own, Monize can convert its prices. Record the security in the currency you trade in, and give it a symbol that does have prices. To hold Bitcoin bought in South African rand:

1. Add or edit the security in **Tools > Securities**
2. Set the **Symbol** to a pair with prices, such as `BTC-USD`, and the **Type** to **Cryptocurrency**. If you click **Lookup** while adding a security, it fills in the pair's currency, so do the next step after it
3. Set the **Currency** to the one you trade in (`ZAR`). The form then says that prices for `BTC-USD` are in USD and will be converted to ZAR
4. Save. Monize fetches prices for as long as you have held the coin, and for at least the last year, and converts each at the exchange rate for its own date

Your trades stay as you recorded them. Converted prices show as **Yahoo (converted)** in the price history.

- **A converted price is an estimate.** The price on your local exchange can differ by a percent or so. You can still [enter a price yourself](#historical-prices), and it is never overwritten
- **If you change the currency later**, the fetched prices are replaced with ones in the new currency. Prices you entered yourself stay as you typed them
- **Weekends** use Friday's exchange rate, because currency markets are closed
- **The daily change** includes the exchange rate's own movement that day
- **If a day has no exchange rate**, it gets no price, and Monize tells you which days. Update the prices again later, or [enter a price yourself](#historical-prices)
- **If nothing is fetched**, check that **Disable automatic price updates** is off for the security. Imports often turn it on. If the price provider was unavailable when you saved, open the security's price history and click **Force Update Prices**

---

## Security Detail Page

Click a security on the Securities page, or its symbol in the holdings list, to open its detail page. The header shows the latest price with the day's change ("today", or "last move" when the market has not traded today), whether the market is open, and the buttons **Favourites**, **Edit**, and **Refresh**. The arrow beside the name switches to another active security (inactive securities are not listed). On a phone or tablet, once you scroll the name away, the header bar reads **Securities – *security name*** with a chevron that opens the same menu.

![A security's detail page: price, position cards, price chart and key information](images/security-detail.png)

Below the header:

- **Position cards** -- **Market value**, **Cost basis**, **Unrealized P/L**, **Units** with the **Avg. cost / unit**, and the accounts the security is **Held in**
- **Price chart** -- switch between **Price**, **Investment value** (what your position was worth), and **Return**, over 1M to All Time
- **Key information** -- symbol, type, exchange, currency, provider, and last price
- **Breakdown** -- the fund's weighting by **Sector**, **Country**, and **Asset class**

The tabs below hold the rest:

| Tab | What it shows |
|-----|---------------|
| **Overview** | **About** (the description, sector, industry, country, website, and tags), **Security performance** over standard periods, **Position info** (first and last transaction, total invested and sold, dividends, fees, realized P/L, total return), and the **Accounts** holding it |
| **Transactions** | Every transaction in this security, with **+ Add transaction** and **Adjust shares** (on a deactivated security, a note saying to activate it first instead). Shares can be adjusted in open accounts only; for a closed account, a note says to reopen it first. Below them, the security's [split history](#split-history) |
| **Price history** | Every stored price, by year and month, with the tools to manage them (see below) |
| **Documents** | Links to the security's paperwork: factsheet, KIID, prospectus, annual reports, tax documents, research |
| **News** | Recent news about the security from the price provider (not shown for a GIC) |

### Split History

Under the transactions on the **Transactions** tab, **Split history** lists the splits the security has had, newest first, each with its date, its ratio (new shares to old shares) and where it came from: **Microsoft Money** for one read from a Money file, **Entered by hand** for one you added or changed.

![The split history on a security's Transactions tab](images/security-split-history.png)

- **Add split** asks for the split's date and the ratio as it was announced: **New shares** 3 and **Old shares** 2 for a 3-for-2 split. A security has one split per date.
- **Edit** and **Delete** on a row correct or remove an entry.

> [!IMPORTANT]
> The split history is a record. Your share counts already include these splits, so adding, editing or deleting one changes no holding, no cost basis and no balance. When the shares you hold in Monize are still the number from before a split, record a **Stock Split** [transaction](#investment-transaction-types) in the account instead: that multiplies them.

A security linked to a government bond has no split history, because a bond does not split. Nor does a GIC.

### Government Bonds

A bond linked to a government bond programme (a Polish savings bond or a US Treasury security; see the **Bond kind** and **Country** fields under [Security Fields](#security-fields)) is valued from its terms of issue rather than from a market price, and its detail page changes to match:

- The **Overview** tab starts with **Your series** (each series you hold, valued on the date you pick), **The bond kind** (the terms of its newest series) and **On sale now**.
- The **Price history** tab becomes **Terms history**.

The bond data on both comes from the issuer's official source. Monize reads it when you press **Refresh** on the security's page, when you record a purchase that needs a series it does not hold yet, and every day for a bond kind with **Fetch new series of this bond kind automatically** turned on (in **The bond kind** card or the security's form).

#### On Sale Now

**On sale now** lists every series of the security's bond kind that can be bought today, side by side: its sale window, length, first-period rate and how the rate is set, how interest is paid, the early redemption terms, and what one bond bought today and held to maturity is worth. **Total return** and **Annualized return** compare products of different lengths; the annualized figure is a comparison, not a promise. For a bond that pays coupons, the maturity value adds every coupon paid, without reinvesting them. A US savings bond is shown per 25.00 USD bought (12.50 USD for Series EE, the amount Treasury's value tables use), and a Series EE bond's value at 30 years is unknown, because its rate after 20 years is not announced yet.

A rate that depends on a benchmark (inflation, a central bank rate) is unknown for the periods that have not started. Those periods are valued at the values in **Assumptions**, prefilled with the latest published value; change one to see what it does to every row, or use **Use the latest published values** to go back. A figure that rests on an assumption carries a **Projected** badge.

*No series is on sale today* means no series of this bond kind has a sale window that includes today among the series Monize holds. The issuer may have nothing on sale, or Monize has not read the current offer yet: press **Refresh** on the security's page to read it.

#### Terms History

**Terms history** charts how the terms changed from one sale month to the next: the first-period rate (or annual rate) and the margin or spread, with the series you hold marked, and the early redemption fee. A month with no stored series is a gap in the line, never a value drawn from its neighbours, and the months missing from the catalog are listed. Below the charts, **Every stored series** lists each series by year, the ones you hold highlighted.

*No series of this product is stored yet* means Monize holds no series of this bond kind. Each **Refresh** on the security's page fetches up to eight missing series, newest first, and **Fetch new series of this bond kind automatically** fills the rest day by day, oldest first.

---

## Price Updates

Security prices are updated automatically and can also be refreshed manually.

### Automatic Updates

- **Schedule:** Weekdays (Monday-Friday) at 5:00 PM New York time, and weekends too for cryptocurrency
- **While Monize is open:** Every 15 minutes, on whatever page you are on, Monize also refreshes the price of each security whose market is trading at that moment. A cryptocurrency trades around the clock, every day; any other security trades during its exchange's session, in the exchange's own time zone. A security priced by the London Stock Exchange or Deutsche Börse is refreshed during that exchange's session (8:00 AM to 4:30 PM London time, or 9:00 AM to 5:30 PM Frankfurt time), and one whose provider reports no session (MSN, a web page, or one never refreshed yet) during the New York session, 9:30 AM to 4:00 PM. The figures on screen update in place, with no message and no reload. Nothing is refreshed while the Monize tab is in the background; coming back to it after 15 minutes or more refreshes at once
- **Source:** Each security's quote provider -- Yahoo Finance by default, or MSN, the London Stock Exchange, Deutsche Börse, a table on a web page, or the bond engine
- **Data:** Daily prices (close, plus open, high, low and volume where the provider supplies them)

A security with **Disable automatic price updates** turned on is never refreshed automatically, and neither is one linked to a bond program: its price comes from the bond engine, and its issuer's offer is fetched only when you ask for it. A GIC is never refreshed, automatically or by hand, because it has no market price.

### Manual Refresh

Click **Refresh** on the Investments page, the Securities page, a security's detail page, or the Dashboard to fetch the latest prices immediately.

### Manual Price Management

You can add, edit, and delete individual price entries for any security. This is useful for:
- Securities no provider can price (e.g., private funds, GICs)
- Correcting incorrect price data
- Adding NAV prices for mutual funds
- Writing off a security that has become worthless: add a price of **0** on the date it lost its value. From that date the holding counts as worth zero, and earlier dates keep their earlier prices. You do not need to record a sale. Also turn on **Disable automatic price updates** for the security, because any newer price replaces the 0

To manage prices:
1. Open the security's detail page and its **Price history** tab
2. Click **+ Add Price** and enter the **Date** and **Close Price** (and optionally the open, high, low, and volume)
3. Use **Edit** or **Delete** on any row to correct or remove a price

![The Price history tab of a security](images/security-price-history.png)

Each price shows its **Source** -- the provider, a manual entry, or a transaction. Manual prices take priority over provider prices for the same date. If you delete a manual price and investment transactions exist on that date, Monize backfills the price from the transaction's buy or sell price.

The Price history tab also has **Force Update Prices**, which re-fetches the whole period you have held the security, and **Add Another Year of History**, which fetches one more year of older prices. A GIC and a bond linked to a government bond programme have neither button, because no price provider is asked about them: use **+ Add Price** instead. A linked bond's price history is on its **Terms history** tab. When the bond is valued from its terms, **Refresh** on the security's page works its prices out again.

### Price Backfill from Transactions

Monize can populate security prices from your investment transaction history. When you buy or sell a security at a specific price, that price can be used to fill gaps in the price history. This is especially useful for securities with automatic price updates disabled, or securities no provider can price.

Transaction-based prices are created automatically during import. For existing data, an administrator can trigger a backfill from the browser console (see [Issues](#issues) below).

### Historical Prices

When you add a new security, Monize fetches its last year of prices so that historical valuations and charts are accurate. Use **Add Another Year of History** on the security's Price history tab to go further back.

---

## Holdings and Cost Basis

Monize tracks your cost basis using the **average cost method**.

### How Average Cost Works

1. When you **buy** shares, the total cost (including commission) is added to your cost basis
2. The average cost per share is: `total cost basis / total shares held`
3. When you **sell** shares, the cost basis for the sold shares is calculated using the average cost
4. **Reinvested dividends** add to both quantity and cost basis
5. A **return of capital** lowers the cost basis
6. An **Adjust Cost Basis** entry raises or lowers it to match your broker (see [Adjusting the Cost Basis](#adjusting-the-cost-basis))

### Example

| Transaction | Shares | Price | Total Cost | Total Shares | Avg Cost |
|------------|--------|-------|------------|--------------|----------|
| Buy 100 | 100 | $10 | $1,000 | 100 | $10.00 |
| Buy 50 | 50 | $12 | $1,600 | 150 | $10.67 |
| Sell 75 | -75 | $15 | $800 | 75 | $10.67 |

### Adjusting the Cost Basis

Your broker's statement can show a different cost basis than Monize for the same number of shares: a merger or spin-off divided the cost differently, a fund reported a distribution it did not pay out in cash, or shares arrived from another broker with another cost. An **Adjust Cost Basis** entry corrects it without a made-up purchase or sale.

1. Click **+ New Transaction**, choose **Investment Transaction** and set the **Transaction Type** to **Adjust Cost Basis**
2. Pick the account, the security and the date of the statement
3. Choose how to enter the amount:
    - **Statement cost basis**: type the total the statement shows for the whole position, not the cost per share. Monize works out the difference
    - **Change**: type the difference yourself. A positive amount raises the cost basis and a negative amount lowers it
4. Check the summary: the shares held on that date, the cost basis before the entry, the change, and the cost basis after it
5. If the security is in another currency than the account, check the **Exchange rate**. Monize fills in the rate of that date and uses it where the account's gains are shown in the account's currency. If it has no rate for the date, type one
6. Say why in the **Description**, and click **Create Transaction**

For example, you hold 1,000 units that Monize says cost $10,500, and the statement says $10,000. Enter $10,000 as the statement cost basis, and Monize records a change of -$500. The units now cost $10.00 each. If you sell them all for $12,000, the realized gain is $2,000 instead of $1,500.

The entry changes the cost basis from its date on, in the security's currency. It moves no shares and no cash, it is not income, a deposit or a gain, and your portfolio value and its returns over a period stay as they were. What changes is the gain on the shares you still hold, and the realized gain of later sales. It appears in the register like any other transaction, where you can edit it, void it or delete it.

What to know before you use it:

- **Monize keeps the change, not the total you typed.** If you later add or correct an earlier transaction, the change stays as it was. Check the entry again afterwards, or the same difference can count twice.
- **Monize uses the average cost.** A broker that sells the oldest shares first, or shares you choose, shows a different cost basis after a partial sale, and both can be right. Adjusting for that difference moves part of the gain between the shares you sold and the ones you kept.
- **Cash the fund paid back to you is a Return of Capital.** That type records the cash as well as the lower cost basis.
- **An unknown cost basis cannot be adjusted.** Shares added without a cost leave the cost basis unknown, and the form says since when. Open that **Add Shares** entry and give it a cost per share instead.
- **The order within a day counts.** The entry applies after the transactions of the same date that you entered before it.
- The cost basis cannot go below zero, and a position you sold short has none to adjust.

The [AI Assistant](ai.md) can record one too: tell it the account, the security, the date and the cost basis on the statement.

### Cost Basis in Your Home Currency

When an account is kept in another currency, its cost basis and net invested are converted to your home currency the way you paid: each purchase at the exchange rate of its own date (or the rate the trade recorded), not at today's rate. A gain in your home currency therefore includes what the currency itself did since you bought. Realized gains, dividends and capital gains across accounts are converted the same way, each at the rate of its own date. A holding with no transaction history has no purchase dates to convert at, so its cost uses today's rate.

### Zero Holdings

When all shares of a security are sold, the holding is removed from your portfolio; its detail page shows the position as closed with its realized P/L. If you buy the same security again, a new cost basis starts from that purchase.

---

## Investment Reports

Monize includes 14 dedicated investment reports. Navigate to **Reports** and choose the **Investment** category to see them.

| Report | Description |
|--------|-------------|
| **Investment Performance** | Portfolio returns, gains/losses, and asset allocation |
| **Gains, Dividends & Interest** | Realized and unrealized capital gains plus dividend and interest income, with monthly breakdowns |
| **Sector Weightings** | Portfolio sector exposure from stocks and ETFs |
| **Realized Gains & Losses** | Tax planning with proceeds and cost basis analysis |
| **Portfolio Value Over Time** | Historical portfolio value trends and period returns |
| **Investment Transaction History** | Complete transaction log with action-type filtering |
| **Security Type Allocation** | Allocation by asset type (stocks, ETFs, bonds, etc.) |
| **Geographic/Exchange Allocation** | Geographic exposure by exchange and region |
| **Dividend Yield & Growth** | Yield tracking, per-security yields, and growth analysis |
| **Security Performance** | A single security's price chart and trades, or several securities and market indexes compared on one chart |
| **Currency Exposure** | Currency risk analysis across your portfolio |
| **Monte Carlo Simulation** | Project future portfolio outcomes with thousands of randomized return paths and a saved-scenario library |
| **GEM Strategy** | Track the Global Equities Momentum signal and whether your portfolio follows it |

You can also build your own holdings reports with the **Investment Report** builder. For full details, see [Reports](reports.md#investment-reports).

---

## Importing Investment Data

Importing investment data from Microsoft Money requires special handling. See the [Importing from Microsoft Money](importing-from-microsoft-money.md) guide for complete details. KMyMoney users: the [Importing from KMyMoney](importing-from-kmymoney.md) guide covers the same ground for `.kmy` and `.xml` files, including how a KMyMoney investment account and its brokerage cash account become Monize's cash and brokerage pair.

### Key Points

- The recommended method is to import the `.mny` file directly. Investment accounts, securities, buys, sells, dividends, reinvestments, share transfers and price history all come across in one pass, stock splits arrive in each security's [split history](#split-history), and share counts are reconciled against Money's own open tax lots afterwards
- If you use the older QIF method instead, Microsoft Money exports investment accounts as two separate QIF files: "Investment" type for securities transactions and "Regular" type for cash transactions
- Import the investment brokerage file first, then the cash file
- With QIF, securities must be mapped to existing records or created during import
- Monize automatically creates the linked cash transactions when importing investment QIF files

For the recommended QIF import order, see [Recommended Import Order](importing-from-microsoft-money.md#part-5-recommended-import-order).

## Issues
### Backfilling historical security price info does not complete
You may encounter an issue where backfilling historical security price info doesn't work, possibly because of price provider rate limits. For a single security, open its **Price history** tab and click **Force Update Prices**. To re-load every security at once, press F12 to open the browser developer tools while logged in as a Monize administrator. Go to the console and run:
```
fetch('/api/v1/securities/prices/backfill', {
  method: 'POST',
  headers: { 'x-csrf-token': decodeURIComponent(document.cookie.match(/csrf_token=([^;]+)/)?.[1]) }
}).then(r => r.json()).then(console.log)
```
### Backfilling historical price info from transaction info
Similarly, since version 1.5.8 Monize can use security transaction history to populate the security prices. This doesn't run on existing data automatically, but an administrator can trigger it from the browser console:
```
fetch('/api/v1/securities/prices/backfill-transactions', {
  method: 'POST',
  headers: { 'x-csrf-token': decodeURIComponent(document.cookie.match(/csrf_token=([^;]+)/)?.[1]) }
}).then(r => r.json()).then(console.log)
```
