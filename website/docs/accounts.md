# Accounts

Monize supports a wide variety of account types to represent your complete financial picture. This page covers creating, managing, and organizing your accounts.

---

## Account Types

Monize supports 11 account types:

| Account Type | Description | Typical Use |
|-------------|-------------|-------------|
| **Chequing** | Checking or current account | Day-to-day banking |
| **Savings** | Savings account | Emergency fund, short-term savings |
| **Credit Card** | Credit card account | Credit card spending and payments |
| **Investment** | Brokerage account | Stocks, ETFs, mutual funds, bonds |
| **Loan** | Installment loan | Personal loans, auto loans |
| **Line of Credit** | Line of credit | Revolving credit facilities |
| **Mortgage** | Mortgage account | Home mortgage tracking |
| **Asset** | Asset tracking | Property, vehicles, collectibles |
| **Cash** | Cash wallet or petty cash | Physical cash tracking |
| **Crypto Wallet** | A wallet holding one cryptocurrency | Bitcoin, Ethereum and other coins you spend and transfer |
| **Other** | Miscellaneous | Any account that does not fit other types |

### Account Type Details

**Credit Card** accounts include a credit limit and optional statement dates (the payment due day and the settlement day of the billing cycle). The available credit is the credit limit minus the current balance.

**Loan and Mortgage** accounts are debt accounts with a dedicated payment setup, so Monize can split each payment into principal and interest, show an amortization schedule, and project your payoff. Mortgages add a mortgage type, a rate-fixed term, and an amortization period. See [Loan and Mortgage Setup](#loan-and-mortgage-setup).

**Line of Credit** accounts are revolving debt accounts with an optional credit limit and interest rate; their [detail page](#line-of-credit) shows a revolving-balance view.

**Investment** accounts are normally created as a linked pair -- a brokerage ledger for your securities and a cash ledger for the money -- shown as one account. See [Investment Account Pairs](#investment-account-pairs) for details.

**Asset** accounts track the value of physical assets like property or vehicles. Transactions on asset accounts represent changes in value, booked to a value-change category you choose.

**Crypto Wallet** accounts hold one cryptocurrency, such as bitcoin, as the account's currency. They work like a chequing account kept in the coin, and their balance is converted to your home currency at the coin's exchange rate. See [Cryptocurrency Wallets](#cryptocurrency-wallets).

---

## Creating an Account

1. Navigate to **Accounts** from the top navigation bar
2. Click **+ New Account** (on a phone or tablet, tap the **+** button in the bar at the bottom of the screen)
3. Fill in the **New Account** form:

![The New Account form](images/create-account-form.png)

### Required Fields

| Field | Description |
|-------|-------------|
| **Account Name** | A descriptive name for the account |
| **Account Type** | Select from the available types |
| **Currency** | The currency this account operates in. It is locked once the account has transactions. A crypto wallet lists only cryptocurrencies, and every other type only ordinary currencies |

### Optional Fields

| Field | Description |
|-------|-------------|
| **Opening Balance** | The starting balance (defaults to 0). For loans and mortgages this is the **Loan Amount** or **Mortgage Amount** |
| **Account Number** | The institution's account number for your reference |
| **Institution** | The financial institution that holds the account (see [Financial Institutions](#financial-institutions)). **Required** for loans and mortgages, where it is labelled **Lender/Institution** |
| **Icon** | Beside **Account Type**. An icon to mark the account with, chosen from the same picker as a [category's icon](categories-and-payees.md), or **No icon**. When set, it replaces the institution's logo wherever the account appears: the account list, its detail page, the transactions page, the dashboard's favourite accounts and every account picker |
| **Credit Limit** | For every type except assets, loans, mortgages, and crypto wallets |
| **Interest Rate %** | For every type except assets and crypto wallets; **required** for loans and mortgages. Accepts up to four decimal places, for example `3.127` |
| **Foreign Currency Conversion Fee** | The percentage your bank adds to purchases in another currency, so Monize can show what foreign transactions really cost you |
| **Statement Dates** | Credit cards only: the **Due Date** and **Settlement Date** (day of the month) |
| **Description** | Any additional notes about the account |
| **Favourite** | Show the account on the Dashboard (the star button) |
| **Exclude from Net Worth** | Leave the account out of net worth figures and reports. On an investment account this covers both its securities and its cash |
| **Tax-advantaged** | Chequing, savings, investment, cash, crypto and other accounts only: mark a tax-advantaged account, such as an RRSP, IRA or HSA. The [Tax Summary](reports.md#tax-summary) counts a deductible transfer, such as a contribution, only when it moves money into one, never when it comes out of one. A [retirement plan](taxes.md#retirement-accounts) contribution kind with a tax treatment counts its contributions whether or not the account is marked. On an investment account both the cash and brokerage halves take the setting |

4. Click **Create Account**

When you edit an existing account, the form also offers **Balance alerts**: **Notify below** and **Notify above** amounts that send you a notification when the balance crosses them. The edit form's **Import** and **Export** buttons import a QIF file into the account or export its transactions.

> [!TIP]
> When importing from Microsoft Money, you do not need to create accounts manually if you plan to create them during the import process. However, creating accounts first gives you more control over the exact names, types, and opening balances.

> [!NOTE]
> When you choose a **Loan** or **Mortgage** account type, the form reveals extra payment fields, and an **Asset** shows a **Value Change Category** and a **Date Acquired** (the asset is left out of net worth before that date). See [Loan and Mortgage Setup](#loan-and-mortgage-setup) below.

---

## Loan and Mortgage Setup

Selecting the **Loan** or **Mortgage** account type on the [account form](#creating-an-account) reveals a dedicated payment setup panel so Monize can track your amortization, split each payment into principal and interest, and project your payoff. Saving it creates the scheduled payment in [Bills & Deposits](bills-and-deposits.md).

### Loan Payment Setup

When you create a **Loan**, the **Loan Payment Details** panel asks for:

| Field | Description |
|-------|-------------|
| **Payment Amount** | The regular payment made against the loan |
| **Payment Frequency** | Weekly, Every 2 Weeks, Semi-Monthly, Monthly, Quarterly, or Yearly |
| **First Payment Date** | The date the first scheduled payment is due |
| **Payment From Account** | The account the payment is drawn from (e.g. your chequing account) |
| **Interest Category** | The expense category the interest portion of each payment is booked to |

As you fill in the loan amount, interest rate, payment, frequency, and first payment date, a **Payment Preview** appears showing the principal and interest portions of the first payment, the total number of payments, and the estimated payoff date.

### Mortgage Setup

**Mortgage** accounts offer everything a loan does, plus mortgage-specific settings in the **Mortgage Details** panel:

| Field | Description |
|-------|-------------|
| **Mortgage Type** | **Annuity (Level Payment)** -- the total payment is the same every period, including most variable-rate mortgages; **Canadian Fixed Rate** -- interest compounds twice a year; **Linear (Constant Principal)** -- the principal part is the same every period and the total falls; **Interest Only** -- you pay only interest and the balance is repaid at the end |
| **Rate-Fixed Term** | How long the interest rate or contract term runs, entered as years plus months; Monize can remind you before it ends |
| **Amortization Period** | The full amortization, entered as years plus months |
| **Payment Frequency** | Monthly, Semi-Monthly (15th and month end), Bi-Weekly, Accelerated Bi-Weekly, Weekly, or Accelerated Weekly. The accelerated frequencies are for annuity mortgages only |
| **First Payment Date**, **Payment From Account**, **Interest Category** | Same as for loans |
| **What an Extra Repayment Does** | Linear mortgages only: whether an extra repayment shortens the term or lowers the installment |

![The New Account form for a mortgage, with its Mortgage Details](images/account-form-mortgage.png)

Not sure which type you have? Click **Not sure? Enter a few installments**, copy two or three consecutive installments from a statement, and click **Suggest a Type**; Monize explains its suggestion, and **Use This Type** applies it.

The **Amortization Preview** shows the calculated payment amount, the **effective rate**, the first payment's principal and interest split, the total number of payments, total interest, and the estimated payoff date. A linear or interest-only mortgage has no fixed payment, so each installment is worked out on its due date from the balance and the rate.

### Mortgage Fees

A mortgage payment often collects more than principal and interest: mortgage insurance, property tax held by the lender, or an administration fee. Under **Mortgage fees**, the last section of the mortgage's details (after the interest and overpayment settings), click **Add a fee** for each one and enter:

| Field | Description |
|-------|-------------|
| **Fee name** | Shown as the memo of the fee's line, for example *Property tax* |
| **Category** | The category the fee is booked to. Each fee needs its own category, and it cannot be the interest category. Type a new name and choose **Create** to add one, as in any category picker (`Parent: Child` creates it under a parent) |
| **Calculated as** | **Fixed amount**; **Percentage of current balance**, recalculated at every payment so it falls as the mortgage is paid down; or **Percentage of original balance**, based on the amount originally borrowed |
| **Value applies** | **Per payment**, or **Per year**, which divides the value over the payments in a year (a yearly property tax of 3,600 paid monthly is 300.00 a payment) |

![The Mortgage fees section of the New Account form](images/account-form-mortgage-fees.png)

Each fee becomes its own line of the scheduled mortgage payment, and the payment amount is the principal and interest plus every fee. Fees are optional. To change them later, open the mortgage's detail page and use **Edit fees** in the **Mortgage fees** panel; saving updates the lines of the next payment. Fees you add before setting up the mortgage's payments are added to the scheduled payment when you set it up. A mortgage with fees can also use [payment matching](#payment-matching): each fee is booked as its own line of the matched bank debit.

![The Mortgage fees panel on a mortgage's detail page](images/loan-fees-panel.png)

### Payment Matching

If your bank posts one undivided debit for each mortgage or loan installment, turn on **Match imported bank payments** and enter a **Payee pattern** (with a `*` wildcard, for example `*MY BANK*`) and an optional **Description pattern**. When an imported or synced bank row matches, Monize splits it into principal and interest, books it as the installment, and marks the scheduled payment as paid, instead of you ending up with a duplicate. On a mortgage with [fees](#mortgage-fees), each fee becomes its own line of the split at the amount it charges for that installment, and the rest of the debit is divided into principal and interest. Turning this on turns off auto-posting on the linked bill, because the bank's own row is what gets matched.

### Guided Payment Setup

If you have already imported transaction history for a loan or mortgage that has no scheduled payment, its edit form offers **Set Up Recurring Payments**. The **Set Up Loan Payments** (or **Set Up Mortgage Payments**) dialog analyses your existing transactions and detects:

- The **payment frequency** and regular payment amount
- The **principal / interest split** from your most recent payment
- Any recurring **extra principal** payments
- An estimated interest rate, interest category, and source account

Each detected value is presented with a confidence indicator for you to review and adjust before clicking **Set Up Payments**. You can also choose to **Automatically post transactions when due**.

If you are not sure how to record loan payments in the first place, a collapsible **How to record loan payments** guide is built into the form: principal is a transfer to the loan account, interest is an expense.

### Overpayment Recognition

So that extra principal payments are scored correctly in the schedule, simulator, and Past Impact analysis, the mortgage form's **Overpayment recognition** settings tell Monize how you record them. An overpayment is recognized as **100% principal** when it matches any one of:

- An **Overpayment category**
- An **Overpayment payee**
- **Overpayment memo text** (a case-insensitive match against the payment's memo)

Any single match is enough -- you do not have to use all three. A loan's detail page offers the same settings under **Payment recognition**.

### Interest Booking Mode

Banks book interest in different ways, and Monize reads all of them. The **Interest Recording** setting tells Monize how to find the interest portion of each payment:

| Mode | Use when |
|------|----------|
| **Automatic (recommended)** | Let Monize detect the style (the default) |
| **Split leg of the payment** | Each payment is a split transaction with a principal line and an interest line |
| **Separate expense (principal is a transfer)** | Interest is booked as its own standalone expense transaction, apart from the principal transfer |

Interest-only grace periods appear as their own rows in the schedule. Interest is counted by its category across your full history regardless of the loan's configured start date, so a migrated loan's earlier activity is not hidden. If you refinance sequentially, give **each refinance its own interest category** so the periods stay cleanly separated. See the [loan detail page tools](reports.md#loan-detail-page-tools) for how recognized overpayments and interest flow into the simulator and rate detection.

---

## Financial Institutions

Each account can record the **financial institution** that holds it -- the bank, brokerage, credit union, or lender behind the account. Institutions are records of their own, kept on **Tools -> Institutions**, so several accounts can share one and each institution carries its brand logo.

![The Financial Institutions page](images/accounts-institutions.png)

### Why Set an Institution

- **Identify accounts at a glance** -- The institution's logo and name appear beside the account in the account list and on the dashboard.
- **Group related accounts** -- The Institutions page counts the accounts at each institution, so you can see your exposure to any one bank or lender.
- **Required for debt accounts** -- The institution is **mandatory** for loan and mortgage accounts, since it identifies your lender. For all other account types it is optional.

### Setting or Changing an Institution

1. Open the account form when [creating](#creating-an-account) a new account, or click **Edit** on an existing account.
2. In the **Institution** field, select an existing institution, or type a new name to create one.
3. Click **Create Account** or **Update Account**.

On the **Financial Institutions** page, **New Institution** adds one with its **Name**, **Website**, and an optional two-letter **Country**. The logo is fetched automatically from the website. Each institution's **Accounts** action lists the accounts assigned to it, where you can add or remove accounts. Deleting an institution unassigns its accounts without deleting them.

---

## Account List

The Accounts page lists all your accounts grouped by type or by institution, each group with its own subtotal.

The switch above the table, beside the row density button, chooses the grouping: **By Type** (the default) or **By Institution**. Institutions are listed by name, each heading led by the institution's logo, and accounts with no institution are gathered under **No Institution** at the end. A [joint account](shared-access.md#joint-accounts) held at an institution you cannot see is grouped under that institution's name, or under **Institution Not Named** when it has none to show. Click a group's heading to fold it; each grouping remembers its own folded groups, and the grouping you pick is remembered in this browser.

![The Accounts page](images/accounts-list.png)

The table has these columns:

- **Account Name** -- with the account's icon (or, when it has none, the institution's logo), the favourite star, and the account's description
- **Type**
- **Status** -- Active or Closed
- **Last Reconciled** -- the date of the account's last reconciliation, or Never
- **Unreconciled** -- how many of the account's transactions are not yet reconciled (unreconciled or cleared, whatever their date): the transactions the [Reconcile](#account-reconciliation) screen lists. It refreshes when you return to the page, so a reconcile done in another tab or on another device shows here too
- **Balance** -- in the account's currency; an investment account shows its combined value with the investments and the cash each on its own line beneath it (at Normal density); at Compact and Dense, hover over or tap the balance to see the same two figures
- **Actions** -- **Details**, **Edit**, **Reconcile**, **Close** (or **Reopen**), and **Delete**

The Balance always stays in view. On a narrower window the columns to its left make room for it: long account names are shortened, and **Last Reconciled** and **Unreconciled** are left out first, then **Status**, then **Type**.

Click an account to open its transactions. Investment accounts open their [detail page](#account-detail-pages), and so does every account if you choose **Show its dashboard** under **Default Account View** in [Settings -> Preferences](settings-and-security.md#preferences). **Details** always opens the detail page.

**Close** works whatever the account still holds (see [Closing Accounts](#closing-accounts)), and **Delete** is available only for accounts with no transactions that no bill or deposit uses (see [Deleting Accounts](#deleting-accounts)).

### Summary Card

At the top of the accounts page, the summary shows:

- **Total Active Accounts**
- **Net Worth** -- assets minus liabilities
- **Total Assets** -- the accounts with a positive balance, plus investment market values
- **Total Liabilities** -- the money you owe. A credit card, loan, mortgage or line of credit in credit (paid past zero) is not owed, so its credit counts in **Total Assets** instead

The three money figures leave out accounts you excluded from net worth.

In the Folio and Pebble [UI styles](settings-and-security.md#theme-and-colour-theme), a faint chart behind the **Net Worth** shows the shape of your net worth over its whole history, month by month up to the current month. It is the monthly net worth the [Net Worth report](reports.md#net-worth-reports) and the Dashboard's [Net Worth chart](dashboard.md#net-worth-chart) draw, and it redraws after you save a change. A month whose balances could not all be converted into your home currency, because an exchange rate is missing, is left as a gap rather than drawn as a dip. The chart has no scale of its own: read the figures in the **Net Worth** report.

Click **Hide summary** above the cards to fold them away, leaving more of the screen for the list; **Show summary** brings them back. The choice is remembered in this browser.

### Filtering

The filters above the list narrow down which accounts are shown. On a phone, each filter takes the full width of the screen, and the panel can be folded away: tap **Hide** in its header to fold it to one line, and **Show filters** to open it again; the choice is remembered in this browser. While it is folded, the header counts the filters that apply, offers **Clear**, and shows each one as a chip you can remove with its **X**. On a wider screen the filters are always shown.

- **Status** -- Switch between **All**, **Active**, and **Closed** accounts. The list opens on **Active**, so closed accounts stay out of the way until you ask for them; a status you pick is remembered, and **Clear** returns to **Active**.
- **Account Type** -- Show only selected account types (e.g. only chequing and savings). It lists just the types you actually have; leaving it empty shows all types.
- **Search** -- A text box that filters accounts by name as you type. Click the **X** inside the box to clear the search.
- **Net Worth** -- Show the accounts included in or excluded from net worth (shown when you have excluded an account).
- **Shared with me** -- Show only the [joint accounts](shared-access.md#joint-accounts) other people share with you (shown when you have any).

A counter beside the filters shows how many accounts match, in the form **"X of Y accounts"**. When the filters match nothing, a **Clear Filters** action resets them all at once.

> [!NOTE]
> Your filter, grouping and row density choices are remembered between visits. The filters are [kept separately for each user](settings-and-security.md#sharing-a-browser) of the browser.

When you leave the Accounts page and come back, by **Back** or by its tab, the list is drawn at once from what it last showed and refreshed underneath, and the page returns to where you had scrolled. The same is true of Transactions, Bills & Deposits, Investments, Reports and Budgets.

---

## Account Detail Pages

An account's **detail page** is tailored to its type, rather than a plain transaction list. The header has **View Transactions** (the account's register) and **Edit Account**, plus **Reconcile** on banking accounts and credit cards (an investment account has its own buttons, below), and a caret beside the account name that switches to another account, with your favourites first. Each account in that menu carries its institution's logo (or its account-type icon when it has no institution), and on a desktop the menu is tall enough to show a long list of accounts without scrolling.

### Banking (Chequing / Savings / Cash)

Crypto wallets open this page too, with every figure in the coin (see [Cryptocurrency Wallets](#cryptocurrency-wallets)).

- Summary cards: **Current Balance**, **Projected Balance** in 90 days, **Money In** and **Money Out** this month, and the **Average Balance** over the trailing 12 months; with an interest rate set, also the **Interest Rate** and the **Interest Earned** this year. If Money In or Money Out could not be loaded, the card shows a dash with a tooltip that says so, never a zero.
- **Balance History** chart, with a **90-day balance forecast** projected from your scheduled bills and deposits
- A **Cash Flow** chart of the net flow over the last 12 months
- **Top Categories** and **Top Payees** this month
- **Recurring Charges** lists scheduled bills on this account. Scheduled investments appear on the account that pays or receives the cash. Under **Possible recurring charges**, choose **Create bill** to turn a recurring charge into a scheduled bill.

![The detail page of a chequing account](images/account-banking-detail.png)

### Credit Cards

- Summary cards: **Current Balance**, **Credit Limit**, **Available Credit**, **Utilization**, and **Interest Rate**
- **Current Statement Cycle**: the statement balance, expenses and payments since the statement, the payment due date, and when the statement closes (needs the card's statement dates)
- **Balance History**
- **Spending This Cycle** by category, including **late-posting, unreconciled charges carried over from the previous cycle**, so the amount owed is right
- **Interest & Fees** charged this year
- A **Payoff Calculator** that estimates how long the balance takes to clear at a fixed monthly payment
- **Make a Payment**, which records a payment (the statement balance, the full balance, or a custom amount) from a chequing, savings, or cash account now, or schedules it monthly

![The detail page of a credit card](images/account-credit-card-detail.png)

### Assets

- **Current Value**, **Purchase Value**, **Total Appreciation**, and the **Annualized** rate
- A **Value History** chart
- **Update Value**, to record a new valuation as of a date
- An **Equity** panel when the asset is linked to its financing loan (for example, a house linked to its mortgage), showing value minus outstanding debt and equity over time. Use **Link Loan** to link one

![The detail page of an asset linked to its loan](images/account-asset-detail.png)

### Foreign Currency Fees

Accounts with transactions in another currency gain a **Foreign Currency Transaction Fees** section: the fees paid per currency, charted over time, and a list of the foreign-currency transactions. Both export to CSV, and the chart to PNG.

### Documents

Every account's detail page has a **Documents** card for files that belong to the account as a whole, such as an account agreement, a fee schedule or a letter from the institution. Add files from the card, or from the **Documents** area of the account's edit form. On a new account, files you choose in the form are uploaded once the account is saved; if one fails, the account is still created and the message names the files to add again from the card. Scanning a paper document works as it does for [transactions](transactions.md). An account holds up to 50 documents.

Documents are visible only to the account's owner. A delegate or a member of a joint account does not see the card.

### Statements

The **Statements** card keeps the statements you have reconciled, one per account and statement date. Its table shows the **Period**, **Statement date**, **Balance** and **Files** of each. A period runs from the day after the previous statement's date to its own date; the first statement shows **Through** its date. A statement recorded without a balance shows **No balance recorded**.

- **Add statement** asks for the **Statement date** and an optional **Statement balance**. If a statement with that date already exists, Monize opens it instead of adding a second, and saves the balance you entered to it.
- Expand a row to see its files and add more. A statement holds up to 10 files.
- Use the row's edit and delete actions to change a statement or remove it. Deleting a statement permanently deletes its files too.

Finishing a [reconciliation](#account-reconciliation) records the statement for its date and balance, so the card fills as you reconcile.

### Investments (Brokerage)

An investment account's detail page is the [Investments](investments.md) view for that one account: its **Portfolio Summary**, **Asset Allocation**, **Portfolio Value Over Time**, holdings, its **Investment Income** this year (dividends and interest, and realized gains), and the brokerage and cash registers of the pair behind a toggle. The header has **Refresh** to fetch the latest prices, **Open in Investments**, and **Edit Account**.

In the Pebble [UI style](settings-and-security.md#theme-and-colour-theme), the **Total Portfolio Value** block is also a chart of the account's value over its whole history, spanning the block behind the figures and drawn like the portfolio chart in the [dashboard hero](dashboard.md#dashboard-hero), with the highest and lowest points marked. It plots your securities without the cash beside them, in the account's currency, one point a month up to today, so it can end below the **Total Portfolio Value** when the account holds cash. A month that could not be valued, because a price or an exchange rate is missing, is left as a gap.

![The detail page of an investment account](images/account-investment-detail.png)

---

## Loan and Mortgage Detail Page

Loan, mortgage, and line-of-credit accounts have a **detail page** with their payment schedule and payoff tools. Open it with the **Details** [row action](#account-list), or from the account panel beside its register.

![The detail page of a car loan](images/loan-detail-page.png)

### Summary Cards

For loans and mortgages, the top of the page shows a row of summary cards:

| Card | Meaning |
|------|---------|
| **Current Balance** | The amount still owed |
| **Original Amount** | The opening balance (or the amount derived from history) |
| **Interest Rate** | The annual rate; Canadian fixed-rate mortgages also show the effective rate |
| **Payment** | The regular payment amount and its frequency (for a linear mortgage, the **Next Installment** and its due date) |
| **Est. Payoff** | When the loan is projected to be fully repaid |
| **Est. Remaining Interest** | The interest still to be paid over the remaining schedule |

Below the cards, the page includes a month-grouped **Loan Schedule** with real per-row interest, a **Payoff Timeline** chart, an interactive **Overpayment Simulator** with **Saved Scenarios** and a scenario comparison chart, an **Impact of Overpayments Made** (Past Impact) analysis, and an editable **Rate History** timeline with **Detect Mortgage Type**. A **Payment matching** panel shows the [payment matching](#payment-matching) rule linked to the loan (or offers **Create one**), lists the installments it settled, and offers **Process history** to run the rule over what you already imported. On a mortgage, a **Mortgage fees** panel lists the [fees](#mortgage-fees) its payment collects and offers **Edit fees**. **Export PDF** saves the whole page as a PDF. The schedule, rate history, and scenario comparison **export to CSV**, and the payoff comparison chart exports to **PNG**. See [Loan Detail Page Tools](reports.md#loan-detail-page-tools) for the full breakdown of each tool.

![The overpayment simulator on a mortgage, with saved scenarios compared](images/account-mortgage-simulator.png)

### Line of Credit

Because a line of credit revolves rather than amortizing to a fixed payoff, its detail page shows a **revolving-balance view** instead of an amortization schedule:

- **Current Balance** -- The amount currently drawn
- **Credit Limit** and **Available Credit** -- Shown when a credit limit is set
- **Utilization %** -- The portion of the limit in use, colour-coded to flag high utilization
- **Peak Balance** -- The highest balance reached (shown when no limit is set)
- **Balance History** -- A chart of the balance over time, counting both draws and repayments

![The detail page of a line of credit](images/account-line-of-credit-detail.png)

---

## Cryptocurrency Wallets

A **Crypto Wallet** account records a cryptocurrency wallet the way a chequing account records a bank account: a register of transactions in the coin, transfers to and from your other accounts, scheduled transactions, reconciliation, and a balance that counts toward your net worth.

Each wallet account holds **one coin**, the account's currency, just as a bank account holds one currency. That is what lets the balance be converted, totalled, and reported like any other account's. A hardware or exchange wallet that holds several coins is several accounts in Monize, one per coin, for example *Ledger BTC* and *Ledger ETH*.

### Before You Start

A wallet's currency is a currency of the kind **Cryptocurrency**, such as `BTC`. Add the coin on the Currencies page first, with the price symbol its exchange rate is fetched from; see [Cryptocurrencies](currency-management.md#cryptocurrencies).

### Creating a Wallet Account

1. On the **Accounts** page, click **+ New Account**
2. Enter the **Account Name** and choose **Crypto Wallet** as the **Account Type**
3. Choose the coin under **Currency**. For a crypto wallet the list shows only your cryptocurrencies (and for every other account type, only ordinary currencies)
4. Enter the **Opening Balance** in the coin, if the wallet already holds some, and click **Create Account**

![The New Account form for a crypto wallet holding bitcoin](images/create-account-form-crypto.png)

If you have no cryptocurrency yet, the form says so and links to the Currencies page; once you have added the coin there, come back to the form and it is in the list. A wallet has no **Credit Limit** and no **Interest Rate**. Its currency, like any account's, is locked once the account has transactions.

### What a Wallet Account Does

A wallet opens the same [detail page](#account-detail-pages) as a chequing account, with its balance, balance history, money in and out, and top categories and payees, all in the coin.

![The detail page of a bitcoin wallet](images/account-crypto-detail.png)

It works like a bank account everywhere else too:

- **Register, transfers and scheduled transactions** -- record what you spend from it, move coin to and from your other accounts, and schedule regular purchases in [Bills & Deposits](bills-and-deposits.md)
- **Reconciliation** -- reconcile the wallet against the balance your wallet software or exchange shows (see [Account Reconciliation](#account-reconciliation))
- **Net worth and reports** -- the balance is converted to your home currency at the coin's exchange rate for each date, in the Dashboard, net worth, and every report. If the coin has no exchange rate, its value is shown as unknown and the page names the missing rate; it is never counted as zero

A wallet is not a bank account in three ways: it cannot be linked to [bank sync](settings-and-security.md#bank-sync), it is not offered as the funding account of an investment transaction (a trade settles in an ordinary currency), and when it is shared as a [joint account](shared-access.md#which-account-types-can-be-written-to) the other person can read it but not write to it. A QIF export writes it as an asset account (`!Type:Oth A`), because QIF has no wallet type.

### Buying Coin

Buying coin with money from your bank is a [transfer](transactions.md#transfers-between-accounts) from the bank account to the wallet:

1. In the transaction form, click **Transfer**, choose your bank account as the **From Account** and the wallet as the **To Account**
2. Enter the **Transfer Amount** you paid, in the bank account's currency (for example `1,700.00` CAD)
3. Enter the coin that arrived in **Amount Received** (for example `0.01249993` BTC). Monize fills it in from the exchange rate; change it to what actually reached the wallet
4. Click **Create Transfer**

Both amounts are recorded, so the rate you really paid is kept with the transaction (see [Cross-Currency Transfers](transactions.md#cross-currency-transfers)). Selling coin is the same transfer the other way, from the wallet to the bank account, with the money that arrived as the **Amount Received**.

### Spending Coin

Paying for something with coin is an ordinary transaction on the wallet: choose the payee and category and enter the amount in the coin (for example `0.00043210` BTC for a coffee). It reaches your spending reports converted at that day's rate.

### Sending Coin with a Network Fee

When you send coin, the network fee leaves the wallet too, but it does not arrive at the other end. Record the send as a [split transaction](transactions.md#split-transactions) on the wallet with two lines:

| Line | Type | Amount (in the coin) |
|------|------|----------------------|
| What the other account receives | **Transfer** to the other account | `-0.00500000` |
| The network fee | **Category**, for example *Fees: Network fee* | `-0.00002500` |

The **Total Amount** is everything that left the wallet, `-0.00502500` here. When the other account is in another currency, such as selling coin into your chequing account, the transfer line also asks for the **Amount Received** in that account's currency (`650.00` CAD); between two wallets of the same coin, the other wallet simply receives the transfer line's amount.

![A split on a bitcoin wallet: a transfer to chequing and a network fee](images/crypto-transfer-fee-split.png)

> [!TIP]
> In the category picker, typing `Fees: Network fee` and choosing **Create** makes a *Network fee* category under *Fees*, so every wallet's fees add up in one place in your reports.

### Precision

Amounts in a cryptocurrency keep up to **eight decimal places**, so a network fee of 2,500 satoshi is entered as `0.00002500` BTC and stored as it is. A coin's **Decimal Places** is eight by default and can be set lower on the [Currencies page](currency-management.md#what-you-can-change); the smallest amount a wallet holds is one unit of the last place, a satoshi (`0.00000001`) for bitcoin. An amount with more places than the coin carries is refused with a message naming the currency and its places, never rounded for you. Ordinary currencies are unchanged: they keep their usual two decimal places (or their standard count).

> [!NOTE]
> **Wallet account or crypto security?** A wallet account is for coin you spend and move: it keeps a register in the coin and treats the coin as money. If you hold coin as an investment and want its price history, gains and losses, cost basis and place in your asset allocation, track it as a [crypto security](investments.md#cryptocurrency) in an investment account instead; a security's quantities take up to eight decimal places as well.

---

## Editing and Closing Accounts

### Editing

Click **Edit** on any account in the list, or **Edit Account** on its detail page, to open the **Edit Account** form. All fields from account creation can be updated, except the currency once the account has transactions. For loans and mortgages, changing the **Payment From Account** moves the upcoming scheduled payments and the payment-matching rule to the new account.

### Closing Accounts

When an account is no longer active (e.g., you closed a bank account), you can close it in Monize:

1. Click **Close** on the account in the list
2. Confirm in the **Close Account** dialog

An account does not have to be at zero to close. If it still has a balance (a few cents of interest you never moved, or an amount still owed on a card you cancelled), the dialog shows the balance. That balance stays in the closed account and keeps counting toward your net worth, the summary cards on the Accounts page and credit utilization. A closed card's credit limit no longer counts, so a balance still owed on it shows as fully used credit and raises your overall utilization. A closed account cannot be edited, so if you do not want its balance counted, edit the account and turn on **Exclude from net worth** before you close it. To change the balance later, reopen the account, record the transaction, and close it again.

An investment account can be closed with securities still in it. They stay in the closed account along with any cash, and keep counting toward your net worth and your portfolio totals at their current market price. To leave them out of net worth, turn on **Exclude from net worth** before you close the account. The shares stay as they were until you reopen the account: an entry that would add, remove, split or transfer them is refused.

One thing still stops a close, because it would change the account after it is closed: a **future-dated transaction**. Delete or void it first.

Closed accounts are hidden from transaction dropdowns and from the account list's default **Active** view, and appear under the **Closed** filter, but their historical data is preserved for reporting. A transaction that already uses a closed account still shows it when you open the transaction, including the account an investment trade was paid from or into. Click **Reopen** to make an account active again. Closing or reopening an investment account acts on both of its ledgers.

### Deleting Accounts

Monize refuses to delete an account that anything else still uses. The message gives a count for each kind of item, with a link to where you can see them: transactions, investment transactions, holdings, bills and deposits, budget lines, bank sync links, shared-expense integrations, GEM strategies, linked loan accounts, rules, custom reports, investment reports, email receipt profiles, Monte Carlo scenarios and budgets. The scheduled-transaction check covers a bill or deposit paid from the account, a transfer into it, an investment funded from it, and a split line (or a changed upcoming occurrence's split line) that transfers into it. If an account has transactions, you must either delete the transactions first or close the account instead. If a bill or deposit uses it, delete that schedule or change it to another account first, or close the account instead. A loan or mortgage's own scheduled payment is the exception: it is deleted together with the account. Deleting an investment account deletes both of its ledgers.

---

## Account Reconciliation

Reconciliation helps you verify that your Monize records match your bank statement.

![Reconciling an account against a statement](images/account-reconciliation.png)

### How to Reconcile

1. Click **Reconcile** on the account in the list (or on its detail page)
2. In **Start Reconciliation**, enter the **Statement Date** and **Statement Ending Balance** from your bank, then click **Start Reconciliation**. Below the balance, Monize shows the previous statement's ending balance (the newest statement recorded before this date), so you can check it against the opening balance printed on the new statement. A previous statement recorded without a balance says so
3. The **Unreconciled Transactions** up to the statement date are listed. Tick each one that appears on your statement (**Select All** and **Select None** help); transactions already cleared start ticked
4. Watch the summary: **Statement Balance** (with the previous statement's ending balance under it), **Reconciled Balance**, the **Selected** total, and the **Difference**
5. When the difference is zero, click **Finish Reconciliation**. The ticked transactions become **Reconciled**

While reconciling you can sort by any column, **Group by money in and out** with a subtotal for each, edit or delete a row, and **Add Transaction** for one that is missing. Rows flagged **Missed** are dated on or before a statement you already reconciled; rows flagged **Overdue** have waited longer than a statement cycle.

Once you have chosen the account and a **Statement Date**, a **Statement files** panel appears on every step. Use **Add statement files** to keep the statement's PDF or scans with the account at any point; adding a file records the statement for that date. Finishing the reconciliation records it too, with the **Statement Ending Balance**. The last step has **View this account's statements**, which opens the account's [Statements](#statements) card.

When you finish reconciling a credit card or line of credit, Monize offers to update the next instance of its scheduled payment to the reconciled balance (**Update Next Payment**), or to create one (**Create Scheduled Payment**).

Accounts with transactions waiting too long to be reconciled show a reconciliation badge in the header, linking straight to that account's reconciliation.

> [!TIP]
> To protect reconciled statements from accidental changes, turn on **Lock reconciled transactions** in [Settings -> Preferences](settings-and-security.md#preferences). Without it, Monize warns before an edit that would change a reconciled transaction's date or amount.

### Transaction Status

| Status | Meaning |
|--------|---------|
| **Unreconciled** | New transaction, not yet on a statement |
| **Cleared** | Matches a bank statement entry |
| **Reconciled** | Confirmed by a completed reconciliation |
| **Void** | Cancelled transaction; it no longer moves the balance |

---

## Favourite Accounts

Mark accounts as favourites to keep them within reach on the Dashboard and the Transactions page:

1. In the account list, click the star icon next to an account (or turn on **Favourite** in the account form)
2. The account will appear in the [Favourite Accounts](dashboard.md#favourite-accounts) widget on the Dashboard, as a [button above the Transactions list](transactions.md#switch-between-favourite-accounts), and at the top of the account list in the Transactions page's filters

---

## Investment Account Pairs

When you create an **Investment** account with **Create as Cash + Brokerage pair (recommended)** turned on, Monize creates two linked ledgers:

1. **Brokerage** -- Holds your securities (stocks, ETFs, mutual funds, bonds, etc.)
2. **Cash** -- Tracks the cash balance within the brokerage, and is where transfers in and out land

The pair appears as **one account** in the account list, pickers, reports, and on the dashboard, under the name you gave it, with its combined value and the investments and cash shown beneath. When you buy securities, the cash balance decreases. When you sell or receive dividends, the cash balance increases. Reconciling an investment account reconciles its cash ledger. The edit form reaches the cash ledger's opening balance, account number, and description in its **Cash account** section.

Clicking an investment account in the list opens its [detail page](#investments-brokerage); its **View Transactions** opens the [Investments](investments.md) page filtered to that account.

> [!IMPORTANT]
> **For Microsoft Money users:** In Microsoft Money, investment accounts contain both securities and cash in a single account. In Monize, these are split into two linked ledgers. When importing, the QIF parser handles this automatically -- the "Investment" export maps to the brokerage ledger and the "Regular" export maps to the cash ledger.

---

## Multi-Currency Accounts

Each account has a designated currency. If you have accounts in different currencies:

- Transactions in that account are recorded in the account's currency (a transaction can be entered in another currency and converted; see [Transactions](transactions.md#foreign-currency-transactions))
- The Dashboard and reports convert balances to your home currency using the latest exchange rates
- Cross-currency transfers record both amounts and the effective exchange rate

For more details, see [Currency Management](currency-management.md).
