# Currency Management

Monize supports multiple currencies for international users or anyone with accounts, securities, or purchases in different currencies. Every figure is converted to your home currency at the exchange rate for its own date.

---

## Supported Currencies

Monize knows every ISO 4217 currency, and you can add a currency of your own, including a cryptocurrency (see [Cryptocurrencies](#cryptocurrencies)). You choose which ones you use: your home currency when you first sign in, and any others you add from the Currencies page, from the transaction form, or through an import. A currency you have not added stays out of your lists.

### Managing Currencies

Navigate to **Tools > Currencies** to view and manage your currencies.

![The Currencies page, listing each currency with its usage and its exchange rate to the home currency](images/currencies-page.png)

The page shows the number of **Total Currencies**, **Active**, and **Inactive**, a search box, and an **All** / **Active** / **Inactive** filter. A line under the buttons names where the exchange rates come from. Each row shows:

| Column | Description |
|--------|-------------|
| **Code** | The three-letter currency code. Your home currency is marked **Default**, and a cryptocurrency **Crypto**, with its price symbol beneath |
| **Name** | The currency's name |
| **Symbol** | The symbol shown with amounts, such as $, €, or £ |
| **Decimals** | How many decimal places amounts in this currency have (2 for most, 0 for the yen, up to 8 for a cryptocurrency, 8 by default) |
| **Usage** | How many of your accounts and securities use the currency, abbreviated: "15 accts, 5 secs" |
| **Rate** | What one unit of the currency is worth in your home currency, from the latest stored rate (N/A when none is stored yet) |
| **Status** | Active or Inactive |
| **Actions** | **Details**, **Edit** (for currencies you created), **Deactivate** / **Activate**, and **Delete** |

A currency that is in use, and your home currency, cannot be deactivated or deleted. Deactivating a currency hides it from the currency lists without deleting it.

### Currency Details

Click a currency's row, or **Details** in its actions, to open its details page. **Back to Currencies** above the title returns to the list, and the arrow beside the title jumps straight to another active currency (inactive currencies are not listed). On a phone or tablet, once you scroll the title away, the header bar reads **Currencies – *currency*** with a chevron that opens the same menu.

![The details page of a currency, with its totals, its exchange rate chart and its rate history](images/currency-detail.png)

The cards at the top show:

| Card | Description |
|------|-------------|
| **Transactions** | How many of your transactions use the currency: those posted in an account in the currency, and those paid in it from an account in another currency. Void transactions and the lines of a split are not counted |
| **Total in** the currency | Every one of those amounts added up, ignoring whether it was spent or received, so a purchase and its refund count as the money that moved |
| **Total in** your home currency | The same total in your home currency, each transaction at its own exchange rate where it has one and at the rate for its date otherwise. If a rate is missing for some transactions, the card reads **Converted Part in** your home currency instead, says how many transactions it leaves out and which rate is missing; use **Fill gaps in rate history** below the cards to fetch it, or on the details page of the currency the missing rate names when it is another one (a payment in this currency from an account in a third one) |
| **Latest Rate** | What one unit of the currency is worth in your home currency, with the date and the source of the latest stored rate |

Below the cards, **Stored Rates** says how many daily rates Monize holds for the currency against your home currency and the dates they cover, and offers **Fill gaps in rate history** (see [Rate History](#rate-history)). The chart and the table reload with what it fetched.

The **Exchange Rate** chart draws the stored rate over time as a line, in your home currency per 1 unit of the currency, with the period buttons above it. The rates your own transactions settled at (a purchase entered in a foreign currency, or a transfer between accounts in the two currencies) are highlighted as dots at their own value, so a payment made at a rate far from the market's stands out. Hover over the chart to see the rate on a day and the transactions near it.

The period you pick on the chart applies to the cards and the table below it as well:

| Card | Description |
|------|-------------|
| **Rates in Period** | How many rates the period holds, stored and from your transactions, and the first and last date among them |
| **Average Spread** | How far the rates your transactions settled at were from the stored rate for the same date, on average, whether yours was higher or lower. A transaction with no stored rate within 45 days before its date cannot be compared; the card says how many there are, names the missing pair and the oldest date it is missing on, and **Fill gaps in rate history** fetches what the rate provider holds for them |

The **Rate History** table lists every rate in the period, a page at a time, with its **Date**, the rate both ways round, and its **Source**: Yahoo Finance, Frankfurter (ECB), Frankfurter (central banks), Euro fixed rate, Money import, KMyMoney import, or **Transaction** for a rate one of your transactions settled at, with what the transaction was. Click a column heading to sort by it, use **All** / **Yahoo** / **Frankfurter** / **Transactions** above the table to show one source, and click **Export CSV** to download every row the filter shows.

Your home currency has no exchange rate of its own, so its page shows the transaction count and total only.

### Adding a Currency

1. Click **+ New Currency**
2. Type the **Currency Code** (for example `SEK`) or its name, and click **Lookup** to fill in the **Name**, **Symbol**, and **Decimal Places**. If **Lookup** finds nothing, fill them in yourself
3. Check the details and click **Create Currency**

If the code is already in your list but inactive, the form offers **Reactivate** instead.

![The New Currency form](images/currency-form.png)

You can also add a currency without leaving a transaction: the transaction form's currency picker has **Add currency...**.

A code that is not an ISO 4217 code is accepted too, and the form notes that it is not a standard currency code. If it is a cryptocurrency, click **Use Cryptocurrency** and see [Cryptocurrencies](#cryptocurrencies) below.

---

## Cryptocurrencies

A cryptocurrency such as bitcoin can be a currency in Monize, so that a [crypto wallet account](accounts.md#cryptocurrency-wallets) can hold it. Add the coin on the Currencies page like any other currency, with **Cryptocurrency** as its kind.

![The New Currency form for a cryptocurrency, with its price symbol verified](images/currency-form-crypto.png)

### Adding a Cryptocurrency

1. On **Tools > Currencies**, click **+ New Currency**
2. Type the **Currency Code**, for example `BTC`
3. Under **Kind**, choose **Cryptocurrency** (the other choice, **Fiat Currency**, is an ordinary currency). For a code that is not a standard currency code the form offers **Use Cryptocurrency**, which does the same
4. Type the coin's **Price Symbol** (see below) and click **Verify**. Monize checks the symbol with Yahoo Finance, shows **Priced in** and the currency the symbol is quoted in (for example "Priced in EUR"), and fills in the **Name** if it is empty
5. Fill in the **Symbol** shown with amounts, such as ₿, check the **Decimal Places**, and click **Create Currency**

The coin is then offered in the **Currency** list of a new crypto wallet account. On the Currencies page it is marked **Crypto** beside its code, with its price symbol beneath.

### Codes and Price Symbols

A currency code is always three letters. Most coins' tickers already are (`BTC`, `ETH`, `SOL`); a coin whose ticker is longer takes a three-letter code of your choosing, and its price symbol carries the real ticker. Dogecoin, for example, can be `DOG` with the price symbol `DOGE-USD`.

The **Price Symbol** is Yahoo Finance's symbol for the coin against an ordinary currency: the coin's ticker, a hyphen, and the currency's three-letter code, such as `BTC-EUR`, `ETH-USD` or `DOGE-USD`. It tells Monize which coin to fetch exchange rates for. **Verify** accepts only a symbol Yahoo Finance reports as a cryptocurrency.

The price symbol is optional, but without one the coin has no exchange rate: a wallet in that coin still keeps its balance in the coin, but its value in your home currency is shown as unknown everywhere (never as zero), and the page names the missing rate. On the Currencies page such a coin shows **No price symbol**. Edit the currency to add one; the next rate refresh fetches its rates.

### Exchange Rates for a Cryptocurrency

A coin's exchange rates are fetched every day, **weekends included**, because crypto markets never close: with the other currencies on weekdays, and on their own on Saturday and Sunday. The line under the Currencies page's buttons lists **Crypto pairs (Yahoo)** among the rate sources.

The price symbol names the coin; the currency it is priced against is each currency you use. If your home currency is CAD, Monize asks for `BTC-CAD` even when the price symbol is `BTC-EUR`, so the rate is the market's own rather than one converted through a third currency.

### What You Can Change

- **Kind** -- once anything uses the code (an account, a transaction, a security, a stored exchange rate, and so on), its kind cannot change, and Monize refuses the edit. A coin stays a coin, and an ordinary currency stays ordinary
- **Price Symbol** -- can be changed at any time; the next refresh fetches rates for the new symbol
- **Decimal Places** -- up to eight; a cryptocurrency defaults to eight (a satoshi for bitcoin), while ordinary currencies keep two or their standard count. An amount with more decimal places than the currency carries is refused rather than rounded; [Precision](accounts.md#precision) has the detail

A cryptocurrency is only for crypto wallet accounts: no other account type, and no security, can use it. To hold a coin as an investment, track it as a [crypto security](investments.md#cryptocurrency) priced in an ordinary currency instead.

---

## Home Currency

Your home currency (the **Default Currency**) is the primary currency used for:

- **Dashboard totals** -- All account balances are converted to your home currency
- **Net worth calculations** -- All assets and liabilities are expressed in your home currency
- **Reports** -- Financial reports use your home currency for aggregation
- **Portfolio totals** -- Holdings in other currencies are converted for the Investments page totals

You choose it when you first sign in, and can change it at any time in **Settings > Preferences** under **Default Currency**. The Rate column on the Currencies page then shows every rate against the new home currency.

---

## Exchange Rates

### Automatic Updates

Monize fetches the latest exchange rates for the currencies you use every weekday at 5:05 PM New York time, after the markets close, and stores them so that every past date keeps its own rate. Click **Refresh Rates** on the Currencies page to fetch them immediately; the line under its label shows how long ago the rates were last updated.

Rates come from **Frankfurter**, which blends the published rates of about a hundred central banks and reaches back decades (US dollar to Canadian dollar from 1953), including currencies that no longer exist such as the German mark, then **Yahoo Finance** for anything Frankfurter does not answer. A currency the euro replaced in 1999 (the Austrian schilling, Belgian franc, German mark, Spanish peseta, Finnish markka, French franc, Irish pound, Italian lira, Luxembourg franc, Dutch guilder and Portuguese escudo) converts to euros at its fixed conversion rate on every date, before 1999 as well, labelled **Euro fixed rate**. Against any other currency it uses Frankfurter's market rates, which end when the currency was withdrawn (2001 or 2002). Rates stored before Monize switched to the central-bank blend keep their **Frankfurter (ECB)** label. A cryptocurrency's rates always come from Yahoo Finance through its price symbol, every day of the week (see [Exchange Rates for a Cryptocurrency](#exchange-rates-for-a-cryptocurrency)).

### Rate History

A currency's [details page](#currency-details) shows the rates Monize holds for it against your home currency. Its **Stored Rates** section has:

- **Stored history** -- the first and last dates stored, and the number of observations
- **Fill gaps in rate history** -- fetches the daily rates your reports are missing, from the first date your data uses the currency up to today

The chart and the **Rate History** table below it list the stored rates themselves. The same summary and button appear in the edit form of a currency you created.

![The stored rates of a currency, with the button that fills the gaps](images/currency-rate-history.png)

Reports dated before the first stored rate cannot convert that currency. After an import or a backup restore, Monize fills the rate history of every foreign currency the imported or restored accounts and their securities use, from the first date they use it up to today, in the background; you do not need to start it. Use **Fill gaps in rate history** for anything it could not fetch, for example while a rate provider was not answering.

### Rate Direction

A rate is always a number of one currency per **one unit** of another, and which way round it reads depends on where you are looking:

- The Currencies page's **Rate** column and a currency's details page both show your home currency per 1 unit of the row's currency; the details page's table also shows the reciprocal beside it.
- A transaction's own rate (a foreign-currency purchase, a cross-currency transfer, a foreign-currency investment trade) shows the *account's* currency per 1 unit of whatever you entered it in -- which is only the same number as the Currencies page when the account happens to be in your home currency.

Monize stores each currency pair's history in a single fixed orientation -- a cryptocurrency paired with a fiat currency is always stored coin-to-fiat, and any other pair in plain alphabetical code order -- and shows you the reciprocal whenever that is not the direction you asked for, so the rate on the details page is the same observation whichever way round it is stored.

### Historical Rates

When Monize converts an amount, it uses the exchange rate for the transaction's own date -- the newest stored rate on or before that date -- not today's rate. This keeps historical reports accurate. If no rate close enough to that date is stored, Monize does not guess: the figure is shown as partial, and the page names the currency pair that needs a rate.

### Rates on Individual Transactions

A transaction that records its own exchange rate -- a cross-currency transfer, a purchase in a foreign currency, or an investment trade in a currency other than the account's -- is always converted at that rate, rather than the market rate of the day.

---

## Foreign-Currency Purchases

To record a purchase made in another currency, for example a hotel bill in euros paid with a Canadian-dollar card:

1. In the transaction form, click the currency picker beside the amount (**Entry currency**) and choose the currency you paid in
2. Enter the amount in that currency
3. Monize shows the **Total in** the account's currency, converted at the day's rate (shown as "1 EUR = ... CAD" with its date). If no rate is stored for that day, enter the converted amount yourself -- for example from your statement

The register can show such transactions in the account's currency or the original one.

### Foreign Transaction Fees

Many credit cards add a fee to purchases in a foreign currency. Set the account's **Foreign Currency Conversion Fee (optional)** in the account's settings, and Monize includes the fee in the converted total of each foreign purchase ("Includes a 2.5% foreign transaction fee"). The account's page then shows a **Foreign Currency Transaction Fees** section, and the **Foreign Currency Transaction Fees** report totals the fees across your accounts over time. When the accounts you choose use different currencies, the report shows the fees in your default currency, each one converted at its own transaction's rate. If a currency has no rate, its fees are left out and the total is marked as partial. See [Accounts](accounts.md) for the account settings.

![The Foreign Currency Transaction Fees report](images/report-foreign-currency-fees.png)

---

## Cross-Currency Transfers

When you transfer money between accounts that use different currencies, Monize handles the conversion:

### How It Works

1. You create a transfer from Account A (e.g., USD) to Account B (e.g., CAD)
2. Enter the **Transfer Amount** in the source account's currency
3. The **Amount Received** in the destination currency is calculated from the exchange rate; correct it to the amount that actually arrived if your bank used a different rate
4. Both transactions are linked

### During Import

Cross-currency transfers imported from QIF files require special handling because the QIF format does not record exchange rate information:

1. The first side of the transfer is imported normally. The other account's side is created for you with an **estimated amount**: the amount converted at the historical exchange rate for the transfer's date. If no rate is available for that pair and date, the row is not imported and the import result names the pair and the date
2. The estimated side shows an **Estimated amount** badge, and hovering over it explains the estimate. Search transactions for `is:provisional` to list every such row
3. When the other account's file is imported, Monize matches the transfer, replaces the estimate with the amount that file states, and the badge goes. When one QIF file holds both accounts, the transfer is recorded once with the amount each account states
4. If you already know the amount that actually arrived, or the estimate is right, choose **Confirm amount** on the row to keep it as it is. The action can be undone from the action history. Editing the transfer and entering a different amount for that side confirms it as well

If two investment accounts have several different transfers between them on the same day, Monize pairs the amounts that fit that day's exchange rate. A row it cannot tell apart from the others is not imported, and the import result names it with its accounts, date and amount. The same happens when you have already confirmed an estimate and the other account's file then states a slightly different amount. Find the recorded transfer it belongs to and enter the right amount there; importing the file again then adds nothing. If the row is a separate transfer, enter it by hand.

The estimate counts in your balances, net worth and reports, which mark each figure that includes one ("includes estimated amounts") rather than leaving it out. A closed account whose balance is zero adds nothing to your net worth, so its estimates do not mark your current net worth; the months it still held money in are still marked. Editing the memo or any other field never changes whether an amount is an estimate.

Importing a Microsoft Money `.mny` file brings across Money's own exchange rate history as well (shown with the source "Money import"). Importing a KMyMoney file does the same with KMyMoney's own rate history (shown with the source "KMyMoney import").

---

## Currency in Reports

### Conversion for Reports

All reports automatically convert amounts to your home currency using:

- The exchange rate on the transaction date for historical accuracy
- The latest rate for current balance reports

### Multi-Currency Accounts in Reports

When a report includes accounts in different currencies, the amounts are all converted to your home currency before aggregation. This means:

- A spending report correctly compares a $100 USD purchase with a $130 CAD purchase
- Net worth reports accurately combine assets across currencies

If a rate is missing for some amounts, the report says which figures are partial and which currency needs a rate, rather than leaving the amounts out silently or counting them unconverted.

### Currency Exposure

The **Currency Exposure** report (under **Investment** on the [Reports](reports.md#investment-reports) page) shows how much of your portfolio is held in each currency, with its native value, the exchange rate, and the converted value.

![The Currency Exposure report](images/report-currency-exposure.png)

---

## Investment Securities and Currency

Each security trades in its own currency, which is filled in when you look the security up (for example USD for a NYSE or NASDAQ listing, CAD for the TSX, GBP for the London Stock Exchange). You can change it in the security's form.

If you hold securities that trade in a different currency than your investment account, the market values are converted to the account's currency for display, and to your home currency for portfolio totals. An investment transaction in a foreign security records its own **Exchange rate** and **Converted Total**. See [Investments](investments.md#transaction-fields).
