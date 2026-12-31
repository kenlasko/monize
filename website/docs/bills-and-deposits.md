# Bills and Deposits

The Bills & Deposits feature lets you schedule recurring transactions so you never miss a payment or forget about regular income.

---

## Overview

Bills & Deposits manages your recurring financial obligations and expected income. It shows a cash flow forecast built from your schedules, lets you [try changes before you make them](#what-if-planner), lists every scheduled transaction (or shows them on a month calendar), and can post transactions automatically on their due dates.

![The Bills & Deposits page](images/bills-deposits-page.png)

**Overdue and Due Soon**, at the top, lists what is overdue, due today, or due within the week, with the date, the amount, and the account it is paid from. **Post** on a row records it (see [Posting a Transaction](#posting-a-transaction)); one marked **Posts automatically** needs nothing from you. The list shows every such schedule whatever the filters below it say, and it is not drawn when nothing is due.

The summary counts your **Active Bills** and **Active Deposits**, the **Monthly Net** of all your active schedules converted to your home currency, and how many are **Due Now** (overdue or due today).

If the page cannot load your schedules, it says so and offers **Try Again**. Your schedules are not affected.

---

## Creating a Scheduled Transaction

1. Navigate to **Bills & Deposits** from the top navigation bar
2. Click **+ New Schedule**
3. Choose what you are scheduling with the buttons at the top: a **Transaction**, a **Split** across several categories, a **Transfer** between accounts, or an **Investment** transaction
4. Fill in the form:

![The New Scheduled Transaction form](images/scheduled-transaction-form.png)

5. Click **Create**

### Fields

| Field | Required | Description |
|-------|----------|-------------|
| **Name** | Yes | What the schedule is called, for example Rent, Netflix, or Salary |
| **Account** | Yes | Which account this transaction uses |
| **Next Due Date** | Yes | When the next occurrence is due; later occurrences follow from it |
| **Payee** | No | Who the transaction is with |
| **Category** | No | Expense or income category |
| **Amount** | Yes | Transaction amount (negative for a bill, positive for a deposit). Leave it at zero for a reminder of a bill whose amount varies, or turn on **Estimate**. The currency button beside it lets you enter the amount in the currency the biller charges |
| **Estimate** | No | Work each occurrence's amount out from your payment history instead of typing it (see [Estimated Amounts](#estimated-amounts)). The **Amount** is then greyed out and shows the next occurrence's estimate |
| **Reference Number** | No | Cheque number, confirmation number, or another reference; each posted transaction carries it unless you change it when posting |
| **Frequency** | Yes | How often the transaction recurs (default Monthly; see [Frequency Options](#frequency-options)) |
| **Remind Days Before** | No | How many days before the due date the schedule counts as coming up, for reminders and the dashboard's Due soon list (default 3) |
| **Description** | No | Additional notes |
| **End Condition** | No | Stop the schedule **End by date** (an **End Date**) or after a **Number of occurrences** |
| **Active** | No | Turn off to pause the schedule without deleting it |
| **Auto-post on due date** | No | Whether to create the transaction automatically on the due date (see [Auto-Posting](#auto-posting)) |
| **Tags** | No | One or more [tags](tags.md) applied when the transaction is posted |
| **Payment Website** | No | The website where you pay the bill, beside **Tags**. Type a full address or just the domain (`billpay.example.com`); Monize adds `https://` when you leave it out. The **Post Transaction** dialog links to it |

### Estimated Amounts

For a bill whose amount changes from month to month, such as heating or electricity, turn on **Estimate** beside the **Amount**. Monize then works out each occurrence's amount from the last 24 months of payments to the schedule's **Payee** in its **Category**, in any of your accounts:

- The starting point is the average of your payments over the last 12 months, so one unusually large or small payment does not swing the estimate. When your payments show a seasonal pattern or a steady trend (below), the starting point is the average of your three most recent payments instead, shaped by that pattern.
- When two years of payments show the same pattern by month, both years, each month is shaped by that pattern: a bill that costs more in winter is forecast to cost more in winter. A bill that costs the same every month, or one whose price simply changed, is not treated as seasonal.
- When every month went up (or down) by about the same share from one year to the next, the estimate carries that trend forward.
- A payment in another currency is converted at the current exchange rate. Refunds from the biller are left out.
- A bill entered in the currency the biller charges (the currency button beside the **Amount**) is estimated in that currency: a payment you recorded in it counts at the amount you were charged, and the form shows what the estimate comes to in the account's currency at the current exchange rate. When you post an occurrence, its estimate is converted at the rate for the posting date.

![A schedule with Estimate on](images/scheduled-transaction-estimate.png)

The estimate follows new payments as you record them. Under the **Amount**, the form says which payments set the estimate (those of the last 12 months, or your three most recent) and when the latest was, or what is missing when there is not enough to estimate from: no payments yet, or no exchange rate for a payment's currency or for the bill's currency into the account's. An estimated schedule needs a **Payee** and a **Category**, is available for a single-category transaction in any currency (not a split or an investment) or for a transfer (see [Estimated Transfers](#estimated-transfers)), and is not posted automatically, so **Auto-post on due date** is turned off. Once you enter an occurrence's own amount in **Edit Occurrence**, you can turn on auto-posting for that one occurrence (see [Modifying an Occurrence](#modifying-an-occurrence)).

You still decide every occurrence: the bills list labels the amount **Estimated**, **Edit Occurrence** shows each upcoming occurrence's estimate and lets you change any of them, and the **Post Transaction** dialog opens on the estimate for you to correct before posting. An occurrence you change keeps your amount; one you leave alone keeps following the estimate.

#### Estimated Transfers

A transfer, such as the monthly payment of a credit card from your chequing account, has an **Estimate** toggle beside its **Transfer Amount** too. Its starting point is the same estimate, worked out from the last 24 months of transfers from the schedule's account to the **To Account** (no payee or category needed). When the account you pay into owes more than that, the payment is raised to match, and never lowered:

- For a credit card with a **Settlement Date** and a **Due Date** in its account settings, and a monthly schedule, the payment for the statement that last closed is raised to what that statement still owes, and the payment after it to what the card has charged since plus the spending still expected before the open cycle closes: the estimate's share of the days the cycle has left. A large charge early in the cycle is therefore added to a normal month rather than standing in for it, and the figure settles on the actual balance as the cycle runs out. Between the statement's close and its due date, the closed statement's payment is still pending, so the next one counts only the spending since.
- Reconciling the card with the statement's date equal to its **Settlement Date** closes that statement straight away, even on the settlement day itself. The statement is then what you reconciled: a charge you enter afterwards counts toward the next payment, whatever its date.
- For any other account, or a card without both statement days, the next payment is raised to what the account owes today, until you post it or change that occurrence. A payment into a loan or a mortgage is an installment, so it is never raised to the whole balance.

For example, with a statement closing on the 5th, payment due on the 26th and an estimate of $2,000: on November 2 with $2,100 owed, the November 26 payment is $2,100. On November 19 with $4,800 owed and the $2,700 November statement not yet paid, November 26 is $2,700 and December 26 is $2,100. Once the $2,700 posts, December 26 follows the card's balance.

The note under the **Transfer Amount**, and the **Estimated** label's tooltip in the bills list, say when a payment was raised to cover what the account owes, or what it has charged this cycle plus the spending still expected.

### Split Scheduled Transactions

Like regular transactions, scheduled transactions support splits across multiple categories. Choose **Split** at the top of the form (or click **Split Transaction**) to add multiple category/amount rows; the rows must add up to the **Total Amount**. If you save, or post an occurrence with **Post Transaction**, while part of the amount is still unassigned, Monize asks what to do with it, as it does for [a split transaction](transactions.md#split-transactions): go back to the rows (the default), change the amount to what the rows add up to, or spread the unassigned amount across the rows in proportion to their amounts. A split is never saved with part of its amount unassigned. **Cancel Split** returns to a single category.

A **Transfer** row whose account is in another currency is converted at the exchange rate for the date the occurrence is posted. To record what your bank actually credited instead, enter the **Amount Received** when you post the occurrence or in **Edit Occurrence** (see [Posting a Transaction](#posting-a-transaction)); the schedule itself keeps one amount per row.

A **Brokerage** row schedules an investment transaction as part of the payment, as on [a split transaction](transactions.md#brokerage-rows): a debit order that buys the same amount of several funds every month is one schedule with a **Brokerage** row per fund. When you post an occurrence, or change it with **Edit Occurrence**, each of these rows keeps its amount: enter the month's price and Monize works out the shares. A schedule that posts automatically posts the shares and prices saved in it, so post it yourself, or change the occurrence first, when the price moves.

### Transfer Scheduling

You can schedule recurring transfers between accounts (e.g., a monthly transfer from chequing to savings). Choose **Transfer**, then the **From Account**, the **To Account**, and the **Transfer Amount**. You may optionally also assign a **Category**: the transfer is still not counted as income or expense, but it will appear in the monthly category breakdown (useful for tracking recurring investment contributions).

### Investment Scheduling

Choose **Investment** to schedule a recurring investment transaction, such as a monthly purchase of an ETF or a dividend reinvestment. Pick the **Investment Account**, the **Action** (Buy, Sell, Dividend, Reinvest Dividend, and so on), the **Security**, and the **Quantity (Shares)**, **Price per Share**, and **Commission**. The **Funding Account** defaults to the investment account's own cash; pick another account to model a contribution followed by a purchase. When the occurrence is posted, you can adjust the quantity, price, or total to what was actually traded.

The **Funding Account** -- not the brokerage named in **Investment Account** -- is the account this schedule's cash actually settles in: the one the Cash Flow Forecast projects a balance change on, and the one Bills & Deposits warns about if it would go below zero. The brokerage holds the resulting shares, but its own cash balance never moves for a buy funded from elsewhere.

---

## Frequency Options

| Frequency | Description |
|-----------|-------------|
| **One Time** | A single future transaction (useful for reminders) |
| **Daily** | Every day |
| **Weekly** | Once per week |
| **Every 2 Weeks** | Every two weeks |
| **Every 4 Weeks** | Every four weeks (useful for pay cycles that do not align to calendar months) |
| **Twice a Month** | Twice per month |
| **Monthly** | Once per month on the same date |
| **Every 2 Months** | Every two months |
| **Quarterly** | Every three months |
| **Every 4 Months** | Every four months |
| **Twice a Year** | Every six months |
| **Yearly** | Once per year |
| **Every 2 Years** | Every other year |
| **Custom** | A pattern you define, such as every Monday, Wednesday and Friday (see [Custom Schedules](#custom-schedules)) |

A monthly schedule on the 31st falls on the last day of shorter months.

### Custom Schedules

Choose **Custom** as the **Frequency** when none of the fixed options fits, for example a bill due every Monday, Wednesday and Friday, or on the 1st and 15th and the last day of each month. A **Repeats** panel appears with three units:

| Unit | What you pick | Example |
|------|---------------|---------|
| **Weekly** | Days of the week (Mon to Sun) | Every week on Mon, Wed and Fri |
| **Monthly** | Days of the month (1 to 31, or **Last day**) | Every 2 months on the 1st, 15th and last day |
| **Yearly** | **Dates of the year**: choose a **Month** and **Day**, then click **Add date** | Every year on 1 March and 15 September |

Use **Repeat every** to space the pattern out: every 1 to 12 weeks, months or years. Below the panel, a summary (for example "Every week on Mon, Wed and Fri") shows what you set, and **First occurrence** under **Next Due Date** shows when it first falls due.

- A day past the end of a short month falls on that month's last day, so day 31 lands on 30 April and 28 February.
- If two days land on the same date, the transaction posts once.
- 29 February falls on 28 February in years without one.

Every occurrence of a custom schedule can be edited, skipped, moved or posted like any other bill (see [Overriding Individual Occurrences](#overriding-individual-occurrences)). If you change the pattern and some occurrences you edited no longer fall on it, Monize warns you before you save and deletes those edited occurrences when you do.

> [!NOTE]
> Custom is not available for loan or mortgage payment schedules, or for payroll schedules with deduction limits. Choose a fixed frequency for those.

---

## Bills List

Below the forecast, the list shows all scheduled transactions with:

| Column | Description |
|--------|-------------|
| **Name / Payee** | What the schedule is called and who it is with |
| **Account** | The account involved |
| **Category** | The category, the transfer's destination, or a **Split** badge |
| **Amount** | The amount of the next occurrence |
| **Schedule** | The next due date with an **Overdue**, **Due Today**, or **Due Soon** (within a week) badge, the frequency, and how many occurrences are left |
| **Last Paid** | The day the schedule last posted a transaction, or a dash if it never has |
| **Auto-Post** | **On** when the schedule posts itself. **Next on** marks a bill you post by hand whose next occurrence is set to post itself, and **Next off** an auto-posting bill whose next occurrence is left for you to post; the help icon beside either says which date it is |
| **Actions** | **Post Transaction**, **Skip Occurrence**, **Edit Occurrence**, **Edit Schedule**, and **Delete** |

On a narrower screen the list leaves out **Last Paid**, then **Auto-Post**, **Category**, and **Account**, so the name, the amount, and the due date always fit, and the actions move behind one **...** button on each row.

![The list of scheduled transactions](images/bills-list.png)

Hover over, tab to, or tap a **Split** badge to see the lines the next occurrence will post, one per row, each with its category (or the account a transfer line goes to), its amount and its memo. When you have changed the next occurrence in **Edit Occurrence**, these are that occurrence's own lines, and if you changed it to a single category the tooltip says so. For a loan or mortgage payment, Monize works out the principal and interest of that payment when you first open the tooltip, shows them with the payment they add up to, and names what is missing when it cannot (for example an interest rate for that date). An investment line in another currency says it is converted at the posting date's rate, since its amount is only known when it posts.

The list opens with the soonest next occurrence first. Click any column heading to sort by that column, and click it again to reverse the order; on a phone, the **Sort by** chips above the list do the same. **Amount** compares every schedule in your default currency, so a bill in another currency sorts by what it is worth to you, and a schedule whose amount cannot be worked out (no exchange rate for its currency) sorts last. A schedule that has never been paid sorts last under **Last Paid**, whichever way you sort. Monize remembers your sort in this browser, and **Export** writes the rows in the order shown.

**Delete** removes the schedule's own split lines, changed occurrences and payroll deduction rules with it. If a loan account uses the schedule as its payment schedule, deleting it unlinks it from the loan. **Undo** (**Ctrl+Z**, or **Action History** in the header) brings the schedule back with all of these, unless an account, security or currency it used has been deleted since.

A **modified** badge counts the upcoming occurrences you have changed (see [Overriding Individual Occurrences](#overriding-individual-occurrences)), and paused schedules are marked inactive.

### Filtering

The search box and the **Filters** button sit above the list, and work as they do on the [Transactions](transactions.md#searching-and-filtering) page. **Filters** opens a panel beside the list (from the bottom of the screen on a phone or tablet) with four filters: **Schedule type** (all, bills, deposits, or transfers, each with its count), **Accounts**, **Category** and **Payee**. Each filter you set becomes a chip beside the button: click the chip to change it, or its **x** to remove it. **Clear all** removes everything, and **Undo** puts it back.

![Bills & Deposits with the filter panel open and two filters applied](images/bills-filters.png)

Under **Accounts** you can tick accounts or choose them by what they have in common: open or closed, institution, account type and tax treatment. With **Every match**, a schedule on an account you open later is included if the account matches; with **Ones I tick**, only the accounts you tick are. An investment account covers both its bills and its scheduled investments, which are also found under the account that pays for them, and a scheduled transfer is found under both of its accounts. Closed accounts are listed too. Only the accounts, categories and payees your schedules use are listed. Your [saved account filters](reports.md#saved-account-filters) are listed there too, and **Save as account filter** keeps the accounts you chose for every report and widget.

Under **Category** you see the categories your schedules use. Ticking a parent category includes everything under it, also a category you start using later.

The search box looks for what you type in the schedules' names. As you type, it also offers the filters that match, such as a payee or a category; pick one and it becomes a chip. When nothing matches, the list says which filter to remove, and how many schedules each would bring back.

The filters stay on in this browser until you change them, and are [kept separately for each user](settings-and-security.md#sharing-a-browser). Switching to another person's finances, or back to your own, clears them. To keep a set you use often, [save it](transactions.md#saved-filters) with **Save these filters** at the bottom of the panel, and bring it back from the **Saved** button beside **Filters**.

### The Bar Above the List

The bar directly above the column headers starts with the **Table** and **Calendar** buttons and, just right of them, how many schedules the filters leave (**Showing 5 of 12 bills and deposits**, not shown on a phone). At its right-hand end, **Export** downloads the list as it is filtered to a CSV file, with each schedule's next occurrence amount and due date and the day it was last paid, and the density button sets how much fits on screen.

### Calendar View

The **Table** and **Calendar** buttons switch between the list and a month calendar of every occurrence; in calendar view they sit at the left of the toolbar, with the month in the middle. Move between months with the arrows, click the month to jump to any month by typing it (for example `Mar 1998` or `2026-03`), or return to the current one with **Today**. Click an occurrence to edit its schedule.

![Bills & Deposits in calendar view](images/bills-calendar.png)

---

## Posting a Transaction

To record an occurrence yourself, click **Post** beside it under **Overdue and Due Soon**, or **Post Transaction** on its row in the list. On a phone or a narrow window, the **...** button on a schedule opens its actions. The **Post Transaction** dialog lets you change the **Transaction Date**, the **Amount**, the **Category**, the **Description**, and the **Reference Number** for this posting only, or split it with **Split this transaction**. It shows what the posting does to the account's balance, and warns you when posting on that date would take an account below zero or over its credit limit. When the schedule has a **Payment Website**, the dialog shows it as a link (**Payment website**) that opens the site in a new tab, so you can pay the bill before you post it.

When a split's **Transfer** row sends money to an account in another currency, the row shows two amounts, as it does on a [split transaction](transactions.md#split-transactions): the **Transfer Amount** in the bill's currency and the **Amount Received** in the other account's currency. The amount received is filled in from the exchange rate for the transaction date, less the account's foreign-transaction fee; change it to what your bank actually credited and that is what the other account receives. Leave it empty and the transfer is converted at the exchange rate for the date.

![The Post Transaction dialog](images/bills-post-transaction.png)

Click **Post Transaction** to create the transaction and advance the schedule to its next due date. Clicking an item in the dashboard's [Upcoming Bills](dashboard.md#upcoming-bills) widget opens the same dialog.

Importing a bank file posts bills too: a CSV, QIF or OFX row that looks like a bill still due is shown beside it, and you choose whether to post the bill in the row's place. See [Scheduled Bills and Deposits](importing-transactions.md#scheduled-bills-and-deposits).

Posted one by mistake? **Undo** it (**Ctrl+Z**, or **Action History** in the header, where it is listed as **Posted scheduled transaction**). Undo removes the transaction and puts the schedule back on the occurrence you posted, with any change you had made to that occurrence; a one-time bill comes back to the list. On a schedule that posts automatically, an occurrence that is already due would only be posted again within the hour, so undoing it removes the transaction and leaves that occurrence skipped instead. When a later occurrence of the same schedule has been posted since, undo that one first; when the next occurrence has been skipped since, delete the posted transaction instead. A posting cannot be redone: post the occurrence again instead.

---

## Auto-Posting

When **Auto-post on due date** is turned on for a scheduled transaction, Monize automatically creates the transaction on its due date without any manual intervention.

### How It Works

1. Every hour, Monize checks for active scheduled transactions whose next occurrence is due today or overdue in your timezone and set to post automatically, by the schedule or by that occurrence's own **Auto-post on due date** in **Edit Occurrence**
2. Each due occurrence is created in the designated account, with any changes you made to that occurrence
3. The next due date is calculated based on the frequency
4. When the end date or the number of occurrences is reached, the schedule ends

A posting that fails (for example, for want of an exchange rate) raises a notification so you can post it by hand.

### When to Use Auto-Posting

- **Fixed-amount bills** (e.g., rent, subscription services) -- The amount is the same each time
- **Regular transfers** (e.g., monthly savings contribution) -- Predictable, consistent amounts

### When NOT to Use Auto-Posting

- **Variable-amount bills** (e.g., utilities, credit card payments) -- Use reminders instead and enter the actual amount manually, or turn on [Estimate](#estimated-amounts) so the forecast follows your history (an estimated bill is auto-posted only for an occurrence whose amount you entered and set to auto-post)
- **Bills your bank's import already brings in** -- the imported row and the auto-posted one would both be recorded

---

## Overriding Individual Occurrences

You can modify or skip individual occurrences of a scheduled transaction without changing the overall schedule.

### Modifying an Occurrence

1. In the bills list, click **Edit Occurrence** on the scheduled transaction
2. In **Select Occurrence Date**, choose which upcoming occurrence to change (occurrences you already changed are marked **Modified**)
3. In the **Edit Occurrence** dialog, change the **Occurrence Date**, **Amount**, **Category**, or **Description** for this occurrence only
4. To split just this occurrence across multiple categories, turn on **Split this occurrence** and add category/amount rows (independent of whether the underlying schedule is split)
5. Turn **Auto-post on due date** on to have Monize post just this occurrence automatically on its date, or off to post it yourself when the schedule otherwise posts automatically. For an [estimated](#estimated-amounts) bill the switch stays off until you enter this occurrence's own amount. When the next occurrence's choice differs from the bill's, the list's **Auto-Post** column shows **Next on** or **Next off**, and the dashboard's upcoming bills and the Upcoming Bills report mark that occurrence **Manual** or not by its own choice
6. Click **Save Override** (or **Update Override** for one you changed before)

![The Edit Occurrence dialog](images/bills-edit-occurrence.png)

A split's **Transfer** row to an account in another currency shows an **Amount Received** here too, filled in from the current exchange rate as a guide. Type it yourself when you already know what that occurrence will credit: an amount you typed is saved, used when the occurrence is posted, by you or automatically, and counted in the receiving account's balance forecast. An amount you left as it was filled in is not saved, so the transfer is still converted at the exchange rate for the day it posts. If you later move the bill or the row to an account in a different currency, the saved amount no longer applies and the transfer is converted at the exchange rate again.

The override only affects that single occurrence. All other future occurrences follow the original schedule. **Reset to Default** removes the override.

When you later change something on the schedule that an edited occurrence sets for itself, such as the amount, Monize asks when you save. It lists those occurrences, and you choose to keep them as edited or reset them to the new schedule. **Cancel** takes you back to the form with nothing saved and nothing lost. If you move the due date, change how often the schedule repeats, or end it sooner, it also names any edited occurrence that no longer falls on the schedule.

### Skipping an Occurrence

If a recurring bill does not apply for a particular period (e.g., a holiday causes a payment to be skipped):

1. Click **Skip Occurrence** on the scheduled transaction
2. Confirm in the **Skip Occurrence** dialog
3. The schedule advances to its next due date

---

## Cash Flow Forecast

The **Cash Flow Forecast** above the list projects your account balances from today's balances, the transactions already dated in the future, and every scheduled occurrence.

![The Cash Flow Forecast chart](images/cash-flow-forecast.png)

- Choose how far ahead to look: **7D**, **30D**, **90D**, **6M**, or **1Y**
- **Accounts to forecast** picks the accounts. With none picked, one line shows the total of your chequing, savings and cash accounts, the money your bills are paid from; with two or more, each account gets its own line beside a **Total of Accounts** line. You can also choose them by **Filter** or by a [saved account filter](reports.md#saved-account-filters)
- If an account goes below zero in the period, a note above the chart says which one, when, and how far it falls, even when your other accounts cover the total. Click the account's name to see its own forecast. The note stays when the chart is hidden
- Hover over the chart to see the balance on a day and the transactions that move it; an [estimated](#estimated-amounts) occurrence is marked **(estimated)**
- Below the chart: the **Starting** balance (what the accounts hold now, before anything due today), the **Ending** balance and the lowest point of the period (**Min Balance**, or **Lowest** when it is below zero)
- **Hide chart** (the arrow at the top right) folds the forecast to a thin strip; click the strip to bring it back. This browser remembers the choice

An occurrence that fell due and was neither posted nor skipped counts on the first day of the forecast. If an exchange rate is missing for one of the currencies involved, the forecast says so rather than showing a total that leaves it out. Likewise, if an estimated bill's amount cannot be worked out yet, the forecast names the bill and why, until you enter that occurrence's amount or record a payment.

A split that has a transfer line (for example a mortgage payment with interest on a category line and the principal as a transfer to the loan) moves money into the receiving account too. The forecast of that account counts the line as money arriving, and the **Total of Accounts** line moves only by the category lines. For a loan or mortgage, each payment after the next one credits the loan with the principal Monize works out for that payment from the balance the earlier payments leave, the same figure the payment will post, so the loan's forecast runs the whole period and stops once the loan is paid off. The forecast cannot state some credits in advance, and then says so instead of drawing a line: a transfer or a split line into an account in another currency (the amount that lands is set when the payment posts, so adding an exchange rate does not help), and a loan payment whose principal cannot be worked out, which the forecast names with what is missing (for example an interest rate for that date in the loan's rate history). If the loan payments could not be loaded, the forecast says so and offers **Try again**. The account's own balance forecast names the loan account when the principal of a payment is not stated.

This helps you:
- Anticipate when account balances will be low
- Plan for upcoming large expenses
- Ensure sufficient funds for automatic payments

The same forecast is available as a [dashboard widget](dashboard.md#cash-flow-forecast).

---

## What If? Planner

Would you still be fine if the rent went up in March? If you skipped a payment, moved a bill to after payday, or took on a car loan? The **What If?** bar under the forecast lets you try changes like these and see the result before you decide. Nothing in your real bills and deposits changes until you apply it.

![The What If planner open under the forecast](images/what-if-planner.png)

Click the bar to open the planner, then:

- **Change a Bill** picks a bill, deposit or transfer you already have and changes **One Payment**, **Several Payments** (for a number of payments or months) or everything **From Then On**. You can try a new amount, a new date and, from then on, a new frequency. Tick the box to skip the payments, or to stop the bill
- **Add Something New** tries a bill, deposit or transfer you do not have yet, once or repeating, with an end or without one

The forecast shows the result while you type: a second line, **With your changes**, over the forecast **As scheduled now**. Hover to see both balances and the difference. Below the chart, the starting, ending and lowest balances show what they become and what they were before your changes.

Under the chart the planner points out problems: an account that would go below zero, on which day and how far, or that would fall further below than it does today. It also says when your changes solve a shortfall. All your chequing, savings and cash accounts are checked, whichever ones the chart shows.

Each change in the plan has a switch, so you can compare the forecast with and without it, and buttons to edit or remove it. **Clear Plan** removes them all. Removing asks first.

Click the bar again to close the planner. The forecast goes back to normal, and your plan is kept in this browser until you clear it or switch to an account shared with you. It is still there after you sign out and in again, [kept separately for each user](settings-and-security.md#sharing-a-browser) of the browser, and it is not on your other devices.

If you have a loan or mortgage that is not paid off, the bar also links to its account page. To see what extra payments would save you in time and interest, use the [Overpayment Simulator](reports.md#loan-detail-page-tools) there: the What If? planner shows what a payment does to your cash, not to the debt. Loans that somebody else shared with you are not listed.

### Applying a Plan

When you are happy with a change, click **Review and Apply**. Every change that is switched on is listed. Untick the ones you do not want yet and click **Apply**. The ticked changes are saved together: if one of them cannot be saved, none is. Applying changes your scheduled bills and deposits only. It never posts a transaction.

![The Review and Apply dialog](images/what-if-apply.png)

- **A new amount for a split, a scheduled investment, or a loan or mortgage payment** is finished in its own editor, because only you can say how the lines should change. **Open Bill** or **Open Payment** opens it with the new total filled in. A lasting new amount for a bill in a foreign currency works the same way
- **A new date or frequency that starts after the next payment** cannot be saved yet. The dialog says so, and the change stays in your plan until that payment is the next one
- **A new date that has passed while the change sat in your plan** cannot be saved. Edit the change to pick today or a later date
- **Skipping a payment that is not the next one** sets it to zero, and it asks to be skipped when it comes due
- **Payments you edited yourself** keep their own amount when the bill's amount changes. If a new date or frequency leaves an edited payment off the schedule, the dialog says it will be removed
- **If a bill changed since you opened the page**, for example on another device, nothing is saved and the page loads the current version. Your plan is still there to check and apply again

If you are looking at bills somebody shared with you, you can try changes, but only the owner can apply them.

> [!NOTE]
> The planner cannot show a changed payment on the forecast of the loan or mortgage it pays, because what a payment takes off the debt is worked out when it is saved. Show the account the payment comes from instead.

---

## Loan Payment Scheduling

For loan and mortgage accounts, scheduled transactions track the regular payments.

### Setting Up Loan Payments

The easiest way is to let Monize create the schedule: fill in the payment details when you [create the loan or mortgage](accounts.md#loan-and-mortgage-setup), or use **Set Up Recurring Payments** on an existing one. The schedule it creates splits each payment into a principal transfer to the loan account and an interest line booked to the loan's interest category, priced from the balance and the rate in effect on each due date. The calendar, the Upcoming Bills widget, and **Edit Occurrence** each show that occurrence's own payment and split.

To set one up by hand, create a **Split** schedule from your bank account with a **Transfer** line to the loan account for the principal and a **Category** line for the interest.

> [!TIP]
> If your bank's import brings in the payment, turn on [payment matching](accounts.md#payment-matching) on the loan instead of auto-posting: the imported row then settles the scheduled payment rather than being recorded twice.

> [!NOTE]
> When importing from Microsoft Money, loan payment categories are automatically detected and mapped to the corresponding loan accounts. See [Importing from Microsoft Money](importing-from-microsoft-money.md) for details.

---

## Schedule as Recurring

You can create a scheduled transaction from any existing transaction without re-entering its details.

1. On the [Transactions](transactions.md) page, find the transaction you want to schedule
2. Click the **Copy** dropdown on the transaction row and select **Schedule as Recurring**
3. The scheduled transaction form opens pre-filled with the transaction's account, payee, amount, category, and tags
4. Set the frequency, next due date, and other scheduling options
5. Click **Create**

The original transaction is not modified -- a new scheduled transaction is created based on its details.

A credit card's detail page can also schedule a monthly payment with **Make a Payment**, and a bank account's detail page offers **Create bill** for recurring charges it finds in your transactions. See [Account Detail Pages](accounts.md#account-detail-pages).

---

## Email Reminders

Monize reminds you of scheduled transactions as they come due, in the notification bell and, when you turn them on under [Notifications](settings-and-security.md#notifications), by email or push. A schedule's **Remind Days Before** sets how early. Reminder emails are colour-coded to help you quickly distinguish between expenses and income at a glance.
