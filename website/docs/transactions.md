# Transactions

Transactions are the core of your financial data in Monize. This page covers creating, searching, filtering, and managing transactions.

---

## Overview

The Transactions page (the register) shows your transactions across all accounts, or the accounts you filter to. From top to bottom it has the search box with the filters you applied, a chart summarizing what is in view, and the list itself, which you can also read as a month calendar.

![The Transactions page](images/transactions-page.png)

---

## Creating a Transaction

1. Navigate to **Transactions**
2. Click **+ New Transaction**
3. Fill in the **New Transaction** form:

![The New Transaction form](images/transaction-form.png)

The three buttons at the top of the form choose what you are entering: a **Transaction**, a **Split** across several categories (see [Split Transactions](#split-transactions)), or a **Transfer** between accounts (see [Transfers Between Accounts](#transfers-between-accounts)).

4. Click **Create Transaction**. The arrow beside it offers **Create Transaction & New**, which saves and starts another, keeping the account and date.

### Entering Transactions in the MS Money Style

In the [MS Money UI style](settings-and-security.md#theme-and-colour-theme), on a computer, transactions are entered the way Microsoft Money entered them. The **Transaction Form** button beside **Top Line Only** and **All Details** chooses how, and your browser remembers the choice.

**Inline** (Transaction Form off, the default). Clicking a transaction, or its Edit button, turns its row into an entry line in the register: **Number**, **Date**, **Payee**, **Payment** and **Deposit** under their own columns (and **Account**, in a register of several accounts), then **Category**, **Tags** and **Memo**, then **Enter**, **Split**, **Cancel** and **More**. **+ New Transaction** opens an empty line where a transaction dated today sorts: at the top of a register sorted newest first, at the bottom of one sorted oldest first.

- Type the amount under **Payment** for money going out, or under **Deposit** for money coming in.
- The **Category** list ends with your accounts, as **Transfer : *account***. Choosing one makes the line a transfer: out of the line's account for a payment, into it for a deposit. Only accounts in the same currency are listed; a transfer between currencies needs the full form.
- **Enter** in any field saves, as the **Enter** button does; **Escape** closes the line, and **Cancel** discards it. **Escape** with the date's calendar or a list open closes only that. Closing the line, opening another transaction, turning **Transaction Form** on or moving to another page of the register while the line has unsaved changes asks whether to save or discard them.
- **More** opens the full form for the entry. A new entry carries everything you typed, split lines and tags included.
- **Split** is not offered on a joint account, as in the full form.

A transaction the line cannot hold opens in the full form instead: a transfer between accounts in different currencies, one leg of a split transfer or of a transfer with someone else's account, a transaction made by an investment transaction, a shared expense, a transaction on a joint account, and one entered in another currency.

![A transaction opened as MS Money's entry line in the register](images/ui-style-money-entry-inline.png)

**Transaction Form** (on). Transactions are entered in Microsoft Money's form: **Withdrawal**, **Deposit** and **Transfer** tabs, then **Amount**, **Date**, **Pay to** (**From** for a deposit), **Category** with **Split** beside it, **Memo**, **Account**, **Reference Number**, **Tags**, **Status**, attachments and warranties, and **Enter**. On a wide window the form sits beside the register and stays in view as you scroll, and clicking a transaction opens it there, with that transaction marked in the register and the form headed **Edit Transaction** for as long as it shows it; **New transaction** in the Common tasks pane, or the **+** button, starts another. A new entry you have not filled in is replaced without asking; one you have started, or a transaction whose amount you have changed, asks whether to save or discard it. On a narrower window the form opens in a dialog.

![Microsoft Money's transaction form beside the register](images/ui-style-money-entry-form.png)

In either mode, **Split** opens the split lines in a window of their own: **OK** keeps them, **Cancel** puts back what was there before. A split transaction shows **Split (*n* lines)** where its category would be; click it to open the lines again. While a guided tour runs, both modes use the standard form, which the tour walks.

### Transaction Fields

| Field | Required | Description |
|-------|----------|-------------|
| **Account** | Yes | Which account this transaction belongs to. Each account is marked with its institution's logo (or its account type's icon), your favourites are listed first, and with a long list you can type to search it |
| **Date** | Yes | The date of the transaction |
| **Payee** | No | Who the transaction was with |
| **Category** | No | The expense or income category |
| **Amount** | Yes | The transaction amount (negative for expenses, positive for income). The **+/-** button flips the sign, the calculator button works out a figure for you, and the currency button beside it lets you enter the amount [in another currency](#foreign-currency-transactions) |
| **Reference Number** | No | Cheque number, confirmation number, or another reference. Keep a shop's order number here: [Email Receipts](email-receipts.md) uses it to match shipping emails to the purchase for [delivery tracking](deliveries.md). The **?** beside the field says so |
| **Description** | No | Additional notes; links in it become clickable. One line to start; it grows to show every line of a longer note |
| **Tags** | No | One or more [tags](tags.md) for flexible labelling; the tags you used most recently are listed first. If you use key:value tags, [each key has its own field](tags.md#a-field-for-each-key) above it. **Status** sits beside it |
| **Status** | No | Unreconciled, Cleared, Reconciled, or Void |
| **Attachments** | No | Receipts, invoices, and other files (see [Attachments](#attachments)) |

On a phone, the form keeps **Status**, **Attachments** and **Warranties** under a **More** line. Tap anywhere on the line to show them, and again to put them away. When you open a saved transaction, only the parts it does not use are under **More**: a status of Unreconciled, no attachments, no warranties, or no linked [shared expense](shared-expenses.md#linking-your-own-transactions). Anything it does use stays in view above the line.

![The New Transaction form on a phone, with the More line closed above the buttons](images/transaction-form-phone.png)

The Payee and Category lists show each payee's logo and each category's icon, and the one you pick keeps its mark in the field. Every account list in Monize, and the account, payee and category filters, are marked the same way.

Picking a payee fills in its default category, if you have not chosen one yet. A payee without a default category fills in the category of its most recent transaction instead (transfers, split and void transactions are passed over); this applies to new transactions only, and you can change the category before saving. When the Amount is an expense or income, its sign follows the category you choose, unless that category has automatic sign turned off.

### Date Field Keyboard Shortcuts

The date field supports keyboard shortcuts for quick date entry:

| Key | Action |
|-----|--------|
| **T** | Jump to today |
| **Y** | Jump to first day of the year |
| **R** | Jump to last day of the year |
| **M** | Jump to first day of the month |
| **H** | Jump to last day of the month |
| **+** or **=** | Next day |
| **-** | Previous day |
| **Page Up** | Next month |
| **Page Down** | Previous month |

> [!TIP]
> On desktop, hover over the info icon next to the date label to see these shortcuts.

The calendar popover also has a **year picker**, so you can jump to a distant year in one step instead of paging month by month.

### Quick Payee Creation

If the payee does not exist, type its name and choose to create it, directly from the transaction form without leaving the page. A category can be created the same way, including a subcategory written as `Parent: Child`.

### Quick Fill from Recent Transactions

The transaction form includes a **history button** (clock icon) next to the Payee field. Clicking it opens a popover listing recent transactions, and selecting one quick-fills the form with the payee, category, amount, description, and tags from that transaction. You can then adjust any field before saving.

![The quick-fill popover listing recent transactions](images/transaction-quick-fill.png)

The history button appears on the **new transaction** form only -- it is hidden when editing an existing transaction. It is also available in [split mode](#split-transactions): selecting a recent split entry copies its payee and rebuilds the split rows from the source transaction.

#### Two Modes

The popover behaves differently depending on whether a payee is selected:

| Context | What the popover shows |
|---------|------------------------|
| **No payee selected** | **Recent transactions**: a deduplicated list with one row per unique payee/category combination. Useful when you have not decided what you are entering yet. |
| **Payee selected (or typed)** | **Recent for** that payee: its most recent transactions, in date order with no deduplication. Useful for repeating a familiar purchase exactly. |

For payee-scoped results, free-text payee names are matched exactly. If you have not selected an existing payee from the dropdown but have typed a name that matches a previous free-text entry, the popover scopes to that name.

#### What Is Included

- **Splits are included.** A split parent appears as a single row labelled "Split: Category A, Category B" (truncated with a count if more than two categories). Selecting it rebuilds the full split breakdown in the form.
- **Transfers are excluded.** Transfers between accounts are managed through their own form mode and do not appear in the quick-fill list.

#### Configuring the Limit

The number of entries shown in the popover is configurable from **3** to **20** (default **5**). Adjust it under **Settings -> Preferences -> Transactions -> Recent transactions in quick-fill**. See [Settings and Security](settings-and-security.md#preferences) for details.

> [!TIP]
> When you are creating a transaction for a payee you visit often, type or pick the payee first, then open the history -- you will see only that payee's prior entries in date order, which is faster than scrolling the global list.

### Foreign-Currency Transactions

When you were charged in a currency other than the account's, click the currency button beside the Amount field and pick the **Entry currency**. Type the amount exactly as it appears on your statement: Monize fetches the exchange rate for the transaction's date and shows the converted total in the account's currency, with the rate it used. If the account has a foreign currency conversion fee set, the fee is included and named. Where no rate is found, enter the converted amount yourself. You can also change the converted total to match what your bank charged; it needs the same sign as the original amount, so a purchase is negative in both currencies.

The register can show such a transaction in the account's currency or the original one.

### Attachments

Every transaction can carry files -- receipts, invoices, statements. In the form's **Attachments** section:

- **Add attachment** picks a file: an image or a PDF, up to 10 MB, and up to 10 files per transaction
- **Scan document** takes a photo with your phone's camera (or picks one on a desktop), finds the page in it, and lets you straighten it, drag its corners, and choose a colour, greyscale, or black-and-white finish before attaching it. The original photo is kept beside the clean copy
- On a new transaction the files are uploaded when you save it

Click an attachment to preview it inside Monize, in a window as tall as your screen. **Fit to screen** shows the whole page or image, **Fit width** fills the width of the window and scrolls down, which suits a long till receipt, and **Actual size** shows a PDF at its printed size and an image at its own pixel size.

For small print, use **+** and **-** or pick a level from 50% to 400%. You can also hold Ctrl (Cmd on a Mac) and turn the mouse wheel to zoom where the pointer is. After clicking the page, the **+** and **-** keys zoom and **0** returns to **Fit to screen**. **Download** is at the bottom.

![A hotel bill paid in euros, with its invoice attached](images/transaction-attachments.png)

The register has an **Attachments** column with the count. When the window is too narrow for that column, a paperclip in your theme's colour appears beside the payee instead, with a number when there is more than one file. Click the paperclip in either place to look at the files without opening the transaction: a single file opens straight away, and several are listed for you to pick from. On an account someone else shares with you, or while you act for another person, the paperclip only marks the row. The **Attachments** filter (**Any**, **Yes**, **No**) finds the transactions still missing a receipt. Beside the attachments, **Add warranty** records a [warranty](warranties.md) for the purchase.

---

## Quick Add

Quick Add is a one-line way to record a transaction. You type a sentence such as `84.37 loblaws groceries`, Monize reads it into the fields of a transaction, and you save it as shown or change any part of it first. Nothing leaves your Monize server while it reads the line.

A short guided tour, started from **Settings > Guided Tours**, has you try Quick Add on a line of your own and shows where to choose what the **+** button opens on a phone.

### Opening Quick Add

- On a wide screen, click **Quick Add** beside **+ New Transaction** on the Transactions page.
- On a phone, tap the **+** button while the Transactions page is showing. See [Mobile Navigation](settings-and-security.md#mobile-navigation) to make the **+** open the New Transaction form instead.
- From any page, open the command palette and type a line that has an amount in it. A **Quick add** row appears, such as "Quick add: $84.37 Loblaws". Choose it and Monize goes to the Transactions page with Quick Add open on your line.

Quick Add guesses the account from the payee: if most of your recent transactions with that payee were on one account (say, `43.55 lcbo` when you usually pay the LCBO with your Visa), Quick Add suggests that account even when you are viewing the Transactions page filtered to another one. The filtered account is then listed first when you click the chip, followed by the payee's other recent accounts. A payee you have not used yet, or a line with no payee, starts with the filtered account, or with the account you last entered a transaction in when the page is not filtered to one.

### What to Type

Type the amount and as much of the rest as you like, in any order that reads naturally:

| You type | Quick Add reads |
|----------|-----------------|
| `84.37 loblaws groceries` | A payment of 84.37 to Loblaws, in the Groceries category |
| `500 chequing to savings` | A transfer of 500 from Chequing to Savings |
| `refund 20 amazon` | A deposit of 20 from Amazon |
| `12.50 bakery yesterday` | A payment of 12.50 dated yesterday |
| `45 shell friday` | A payment of 45 dated the most recent Friday |

A date can be a word such as **yesterday** or **today**, a weekday (the most recent one, counting today), or a day and month such as `3 nov`. Anything you type that is not an amount, a date, an account or a payee is kept as the description.

Quick Add works in the language you chose for Monize, and English words are always understood as well. On a phone you can tap the microphone on your keyboard and dictate the line; Quick Add reads whatever the keyboard types.

### Reading the Chips

Under **Read As**, each part of the entry is shown as a chip: the type (**Payment**, **Deposit** or **Transfer**), the amount, the date, the account (and the destination account for a transfer), the payee, the category, and the description when there is one. The look of a chip tells you how sure Monize is:

| Chip | Look | Meaning |
|------|------|---------|
| **Typed** | Solid | You typed it, or you set it yourself. |
| **Guessed** | Outlined, with an amber dot | Monize worked it out from your history, such as a category or an account from the payee's recent transactions. |
| **Assumed** | Dashed grey border | You did not type it, so Monize used a default, such as today's date or the account you used last. |
| **Needs you** | Amber border with a badge: **Missing**, **2 matches** (or however many) or **New** | Monize cannot choose for you. Pick one before you save. |

Click any chip to change it. The control that opens is the one the New Transaction form uses for that field, and the other matches are listed first. A chip you change becomes **Typed** and **the change sticks**: Monize keeps it as you carry on typing and does not guess it again.

The line under the chips shows the account's balance now and what it will be after saving. When the entry is dated in the future it says the balance moves on that date.

### Keyboard

| Key | Action |
|-----|--------|
| **Enter** | Save, when the entry is complete |
| **Shift+Enter** | Save and clear the line for the next entry (the same as **Save & New**) |
| **Tab** | Move through the chips |
| **Esc** | Close Quick Add |

### What Quick Add Cannot Save

Quick Add handles payments, deposits and transfers. It tells you why when it cannot save an entry, and **Full Form** opens the New Transaction form with everything it read already filled in, so you finish rather than start again. That covers:

- a split across several categories,
- an amount in a currency other than the account's,
- a transfer between accounts that hold different currencies,
- a transfer to another owner's account,
- an account name that matches more than one account (the account is left for you to choose),
- an entry with no amount, or an amount of zero.

If the entry is only partly read, **Full Form** also carries your typed line over as the description, so your words are not lost.

### Payees and Learning from Your History

If you type a payee Monize has not seen, its chip is marked **New** and the payee is created when you save, the same as in [Quick Payee Creation](#quick-payee-creation). Quick Add learns from what you have already entered: the category and the account come from that payee's recent transactions, so typing `84.37 loblaws` is enough once you have paid Loblaws before. A payee's [abbreviation](categories-and-payees.md#payee-abbreviations) works too: with `hd` set on Home Depot, `84.37 hd` is enough.

It works the other way round too. If you type a category but no payee, such as `44.55 groceries`, Quick Add suggests the payee you most recently used for that category, marked as a guess. If that is not the one, click the payee chip: the payees you have recently used for Groceries are listed first.

## Transaction List

![The transaction list](images/transactions-list.png)

The transaction list displays your transactions in a table with the following columns:

| Column | Description |
|--------|-------------|
| **Date** | Transaction date. The **Hide the year** button in its header drops the year so more of the payee fits |
| **Account** | Account name (not shown when you are looking at a single account) |
| **Payee** | Who the transaction was with, with the payee's logo |
| **Category** | Assigned category, the other account of a transfer (`→ Savings` for money going to it, `Savings →` for money coming from it; in the Pebble style on anything wider than a phone, `Transfer To: Savings` and `Transfer From: Savings`), or the categories of a split |
| **Description** | Transaction notes |
| **Ref #** | Reference or cheque number |
| **Tags** | The transaction's [tags](tags.md) |
| **Attachments** | How many files are attached; click the paperclip to [preview them](#attachments). On a narrower window the paperclip is beside the payee |
| **Amount** | Transaction amount (red for expenses, green for income) |
| **Balance** | Running balance, shown while the list is sorted by date and narrowed to one account or by a filter. With a filter on it is headed **Filtered total** and adds up only the transactions listed; it is left out when they are in several currencies, or when the list has no room for it beside the filter panel. A line above the list says which it is. |
| **Status** | Reconciliation status; click to change it |
| **Actions** | Icons for **Edit** (a pencil), **Copy** (two pages) and **Delete** (a bin); point at one for its name |

Click a row to open it in the edit form. Click a payee, category, account, date, or tag in a row to filter the list by it. On a phone, each transaction is a card, and a long press opens its actions; on a computer, right-click a row for the same actions.

![The transaction list on a phone, one card for each transaction](images/transactions-phone-list.png)

A transaction you have linked to a [shared expense](shared-expenses.md#linking-your-own-transactions) carries a **Shared** mark beside its payee (a link icon on a phone), which opens the entry. The edit form's **Shared Expense** section links or unlinks it, and **Split With People** in the row's **Copy** menu (on a phone, in the long-press actions) creates an entry from it.

In the Folio and Pebble [UI styles](settings-and-security.md#theme-and-colour-theme) the list is grouped by day. On a phone, the figure beside each day is the balance at the end of that day while the running balance is shown, and the day's net amount otherwise. When a day's later transactions are on another page, its heading names that page instead, because the day's end-of-day balance is shown there; on a wider screen Pebble shows the day's net amount beside the day and the balance on each row.

On a wide screen, Pebble shows the selected transaction in a side panel: its date, category, account, status, delivery status (see [Delivery tracking](deliveries.md)), balance, description and tags, then the lines of a split transaction with each line's category, memo, tags and amount, its attachments (click one to preview it) and its warranties (click one to open it). On a split transaction, the tags on the transaction itself are captioned **Transaction tags**, and each line's own tags show under that line, so a tag the transaction carried before it was split is not mistaken for the lines' tags. In the list, a paperclip marks a transaction with attachments and a shield one with warranties, each with how many; hiding the **Attachments** column hides both. Click the paperclip to preview the files. Where the row has room, a transaction's tags show to the right of its category; click one to filter the list by that tag. A tag that does not fit is left off the row but still listed in the side panel, and hiding the **Tags** column hides them.

### Sorting

Click a column header to sort by it, and again to reverse the order. The running balance is only shown while the list is sorted by date. On a phone, sorting is a row of chips.

### Choosing Columns

The **Columns** button above the list shows or hides columns; you can also right-click a column header (or long-press it on a phone) to hide it. Your choice is remembered in this browser. Default columns for every browser are set under **Settings -> Preferences -> Default Views**. The MS Money UI style draws Microsoft Money's fixed columns, so it has no **Columns** button and shows every column; the columns you hid come back hidden when you switch to another style.

On a narrower window some columns are left out so that the amount, balance and status stay in view. **Description** is shown whenever the transactions on the page leave it room for a useful amount of text, and takes whatever width the other columns do not need; hiding a column you do not use, or a more compact density, gives it more room.

![The Columns menu](images/transactions-columns-menu.png)

### Display Density

The density button above the list (labelled with the current density) adjusts how much fits on screen:

- **Normal** -- Default spacing with generous padding
- **Compact** -- Reduced padding, fits more transactions on screen
- **Dense** -- Minimal padding for maximum data density, with single-letter statuses

At Normal density a split transaction lists its largest lines under its **Split** label. At Compact and Dense the row keeps to one line, so hover over the **Split** label (or tap it, or move to it with the keyboard) to see every line of the split: its category or transfer account, its amount and its memo.

### Pagination

Transactions are paginated at 50 per page. Use the controls above and below the list to go to the first, previous, next, or last page, or type a page number. On a phone, swipe left or right to turn the page.

### Exporting

**Export** saves the transactions that match your filters as a CSV file.

### Upcoming Bills and Deposits in the List

When the list shows a single account and the date range runs past today, the upcoming payments and deposits from [Bills & Deposits](bills-and-deposits.md) appear among the transactions on their dates, so you can see what is still to come without leaving the account. They are not transactions yet, and they look different: each is in italics on a light purple background with a **Scheduled** badge beside the payee. One that was due and has not been posted or skipped yet also carries an **Overdue** badge.

- The **Balance** column continues through them: a scheduled payment lowers the balance on its row and every row after it, the same projected balance the [Balance History](#balance-history) chart draws. Transactions dated today or earlier keep their actual balance. An overdue payment counts from tomorrow, so its own row shows no balance.
- Scheduled rows cannot be selected for bulk changes and are not included in the export.
- They appear only in date order and with no other filter than the account and the dates: a category, payee, tag, search, amount or status filter shows only real transactions.

Click a scheduled row (or its **Edit** pencil) to change it without going to Bills & Deposits. You are asked what to change:

- **Change this occurrence only** changes just that date's payment, the same as editing one occurrence on Bills & Deposits.
- **Change the entire schedule** opens the schedule itself. If some occurrences were already changed individually, you are asked whether to keep those changes, as on Bills & Deposits.
- On the schedule's next payment you can also **Post now** or **Skip this occurrence**.

---

## Calendar View

The **Table** and **Calendar** buttons at the left of the bar above the list switch the register to a month calendar; in table view the count of transactions shown sits just right of them. Each day shows its transactions, and your filters still apply. In calendar view the month sits in the middle of the toolbar and the **Layers** buttons at its right.

![The Transactions page in calendar view](images/transactions-calendar.png)

- **Previous month** and **Next month** move through the months; click the month heading to jump to any month by typing it (for example `Mar 1998` or `2026-03`). On a phone, swipe left and right
- The calendar opens on the current month when the list's current page reaches it, and otherwise on the month on that page nearest today (for an account with no recent transactions, the latest month it has any), and switching back to **Table** after moving to another month turns the list to the page where that month's first transaction is, without changing your date filter, so going back and forth keeps you on the same period
- The **Layers** buttons show or hide each day's **Transactions** and its end-of-day **Balances**; days after today show the projected balance, marked as such
- Scheduled transactions from [Bills & Deposits](bills-and-deposits.md) appear on their due days, marked **Scheduled** (or **Overdue**)
- Click a day to see everything on it, add a **New transaction on this day**, or **Add a note**: day notes are sticky notes that can cover one day or a span of days

---

## Searching and Filtering

The search box and the **Filters** button sit above the chart. **Filters** opens a panel beside the list (from the bottom of the screen on a phone or tablet), where every filter is one line that shows what it is set to. Click a line to change it, and click it again to fold it; the list and the chart update as you choose, and the number under the panel's title is how many transactions match. In a long list, what you already chose comes first. Click **Filters** again, or the **x** in the panel, to close it.

![The filter panel open beside the transactions, with two filters applied](images/transaction-filters.png)

Each filter you apply becomes a chip beside the **Filters** button, and the button shows how many there are. The chips stay when the panel is closed, and when you scroll far enough to lose them, the **Filters** button and its number stay in the header:

- Click a chip to change that filter. Point at one that ends in a number, such as **Groceries +3**, to read all it stands for
- Click the **x** on a chip to remove that filter and keep the rest
- **Clear all** removes every filter and the search; **Undo** puts them back. On Bills & Deposits and Investments, **Undo** also puts back a single filter you removed
- Your browser's **Back** button undoes the last filter you applied

### Switch Between Favourite Accounts

Your [favourite accounts](accounts.md#favourite-accounts) are a row of buttons above the search box, each with the account's icon, in the order you arranged them. Click one to see only that account; it is filled with your colour theme's accent while the list shows it. Click another to switch to it, or click the same one again to go back to all accounts. Your other filters stay on as you switch. On a phone, swipe the row sideways to reach the rest.

Every open favourite stays in the row whatever filters are on. One that your **Accounts** filter leaves out has a dashed outline, and you can still click it. An investment account kept as a [cash and brokerage pair](accounts.md#investment-account-pairs) shows as its cash account, such as **RRSP - Cash**. Without any favourites there is no row.

![The row of favourite accounts above the search box, with one of them selected](images/transactions-favourites.png)

### Type a Filter

Start typing in the search box and Monize offers the filters that match: a payee, category, account, institution, account type, tag, status, date period, a year such as **2026**, a foreign currency, or an amount such as **100**. Pick one with the mouse or the arrow keys and **Enter**, and it becomes a chip. The first line, **Rows containing**, keeps what you typed as a text search instead, which is also what happens if you just keep typing.

![Typing in the search box, with the matching filters listed below it](images/transactions-type-a-filter.png)

### Available Filters

| Filter | Description |
|--------|-------------|
| **Accounts** | Tick one or more accounts, or [choose them by what they have in common](#accounts-by-institution-type-or-tax-treatment). Your [favourite accounts](accounts.md#favourite-accounts) are listed first under **Favourites**, in the order you arranged them, then the rest alphabetically under **Other accounts** |
| **Date** | Quick periods that set the date range for you (Today, Yesterday, This week, Last week, Last 30 days, Month to date, Last month, Last 365 days, Year to date, Last year), or a **Start date** and **End date** of your own. Click the period you picked again to go back to **Any**. A period you picked by name moves with the calendar: **Month to date** saved in June shows July in July |
| **Amount** | **At least** and **At most**, typed without a minus sign, and **Any**, **Money out**, or **Money in**. 40 to 50 with **Any** finds a payment of 42.50 and a refund of 42.50. Typing a minus sign picks **Money out** |
| **Category** | One or more categories |
| **Payee** | One or more payees, or [every payee but a few](#every-payee-but-a-few) |
| **Tags** | One or more [tags](tags.md), each a button with the tag's icon. A transaction, or a line of a split, that carries several of the chosen tags counts once in the totals |
| **Tag key** | A [key:value tag](tags.md#filtering-transactions-by-tag-key) and a **Condition**: has a value, has no value, value contains, or value does not contain |
| **Status** | One or more reconciliation statuses (Unreconciled, Cleared, Reconciled, Void). Click a status to choose it, and again to take it off |
| **Attachments** | **Yes** or **No** to find transactions with or without attachments |
| **Foreign currency** | Transactions paid in a currency other than the account's own, by one or more of those currencies. Only the currencies you have such transactions in are listed |

If the end of a date or amount range comes before its start, the panel says so and **Swap** turns it round.

When nothing matches, the Monthly Totals chart is left out and the list says which filter to remove to see transactions again, and how many each would bring back. If removing any one of them still leaves nothing, it says that instead. On a phone the filter panel shows the same above its **Show** button.

#### Accounts by Institution, Type or Tax Treatment

The top of **Accounts** narrows the list of accounts: **All**, **Active** or **Closed**, and by **Institution**, **Account type** and **Tax treatment**. Those three start folded, each showing what it is set to; click one to open it. Click as many institutions and account types as you want, and click one again to take it off; for tax treatment choose **Any**, **Tax-advantaged** or **Taxable**, each with how many accounts it leaves. Once you narrow it, choose what is included:

- **Every match** -- All the accounts that match, such as every credit card at one bank. An account you open later joins by itself if it matches
- **Ones I tick** -- Only the accounts you tick. The choices above just shorten the list

#### Every payee but a few

To see every payee except a few, open **Payee** in the filter panel, click **Select all** with the search box empty, then untick the payees you want to hide. In this mode the list also offers inactive payees, so you can hide them too; otherwise their transactions show. The filter then reads **All except** and the payee's name, or the number you unticked. Tick a payee to show it again, or remove the chip to start over. Transactions with no payee still show; untick every payee and the filter reads **Only transactions with no payee**. Bulk edits made with **Select all matching** leave the hidden payees out too.

With a search typed, **Select all** and **Clear** affect only the payees that match it. The filter can name up to 315 payees, ticked or hidden: for more ticked, clear the search, use **Select all** and untick the ones you don't want.

Choosing **Transfers** in the category filter, or searching `is:transfer`, lists every transfer, including a split's transfer line: the split shows only that line and its amount, as a split filtered by category shows only its matching lines. A bulk edit through either view reaches such a split, but changing the category there leaves the split's category lines as they are; filter by their category to change them.

While a category, transfer or tag filter, or a search, shows only some lines of a split, the **Amount** filter compares the amounts of the lines shown, and the totals, the export and a bulk change read those lines: a split of −60 and −40 searched for a word in the −60 line's memo is listed under a range of 50 to 70, and not under one of 95 to 105.

### Search Syntax

Several words find the transactions that contain all of them, anywhere in the payee, description, reference, category, tags, or transfer account. A word that reads as an amount in your number format also matches that exact amount, and one that reads as a date in your date format (ISO `YYYY-MM-DD` is always accepted) matches that date. A line under the box shows how Monize read your search, and the **?** button lists the syntax; choose an example to put it in the box.

![A search with the line showing how it was read](images/transactions-search.png)

| Type | To find |
|------|---------|
| `costco gas` | Transactions containing both words |
| `"costco gas"` | That exact phrase |
| `-refund` | Leave out anything matching refund |
| `payee:costco` | Payee contains costco |
| `payee:="Costco"` | Payee is exactly Costco |
| `group:"fixed costs"` | Category group contains fixed costs (quote a name that has spaces) |
| `-group:*` | Category in no group, including transactions with no category |
| `group:="Home"\|"Travel"` | Category group is exactly Home or Travel |
| `#10` | Cheque or reference number 10 exactly |
| `ref:10*` | Reference starts with 10 |
| `amount:>100` | Amount over 100 |
| `amount:50..100` | Amount from 50 to 100 |
| `date:2026-03` | Any day in March 2026 |
| `is:split` | Split transactions (also `is:transfer`, `is:uncategorized`, `is:provisional`) |
| `has:attachment` | Has an attachment (also `has:warranty`, `has:ref`, `has:memo`, `has:tag`) |

`is:provisional` finds the transfers a file import added to the other account with an estimated amount, worked out at the exchange rate of the transfer's date, until that account's own file is imported or the amount is corrected. `-is:provisional` finds every other transaction.

`group:` matches a transaction when its category, or the category of one of its split lines, belongs to a matching [category group](categories-and-payees.md#category-groups). A category with no group of its own counts as being in its parent's group. Like the other text fields, `group:fixed` finds names containing the text, `group:="Fixed costs"` an exact name, and `group:fix*` a name that starts with it; `-group:fixed` leaves those out.

To match any of several values, quote each one and join them with `|`, with no spaces: `group:="Home"|"Travel"` finds transactions in either group, and `payee:"costco"|"walmart"` payees containing either word. This works on the text fields (`payee`, `memo`, `cat`, `group`, `tag`, `account`, `ref`) and counts as one term. A `*` is not allowed inside such a list. An unquoted `|` is ordinary text, so `memo:a|b` still finds the text `a|b`.

The fields are `payee`, `memo` (the description), `cat`, `group`, `tag`, `account`, `ref`, `amount`, `date`, `status`, `is`, and `has`.

### Payee and Category Info Widget

When you filter the list to a single **account**, **payee**, or **category**, an **info panel** appears beside the chart summarizing it:

- **Account** -- the current balance, type, account number, currency, credit limit or interest rate, and the next scheduled payment; for loans and mortgages, the current payment, estimated payoff, and remaining interest. A caret beside the name switches to another account (each marked with its institution's logo, in a menu tall enough on a desktop to show every account without scrolling), an icon opens the account's [detail page](accounts.md#account-detail-pages), and the check-mark icon to the right of the pencil opens [reconciliation](accounts.md#account-reconciliation) for the account (it is not shown for a closed or joint account, or a brokerage account with no cash of its own)
- **Payee** -- total spent, income, the number of transactions, the average amount, the last transaction, the default category, the next bill, the top categories, and a detected recurring pattern
- **Category** -- the total, this month's budget, the monthly average, subcategories, top payees, and the next scheduled transaction

![The register filtered to one account, with its info panel and balance history](images/transactions-account-view.png)

Each panel can be edited from its pencil icon, and collapsed so the chart uses the full width.

The caret's menu also lists your [saved account filters](reports.md#saved-account-filters); click one to show the accounts it covers. **Filter** shortens the menu by institution, type, tax treatment or status. You can then click one account, click **Show these ... accounts** to see every match together, or save the matches with **Save as account filter**.

A collapsed account panel becomes a slim bar above the chart, with the account's name, the caret that switches accounts, and the institution on the left, and its current balance on the right; the chevron at its end opens the panel again. On a desktop the bar also keeps the details, edit and reconcile icons. The account panel stays on screen when you hide the chart: on a desktop it shows as the same bar, and on a phone it stays open until you collapse it with its own chevron.

![The account panel collapsed into a bar above the balance history](images/transactions-account-bar.png)

On a desktop, as soon as the account name scrolls out of view, the same bar slides down across the full width of the top of the page so the account and its balance stay in sight, and slides away again when you scroll back up. Its chevron opens the panel and takes you back up to it, and the **+** at its right end starts a new transaction.

![The account bar floating at the top of the register while scrolled down](images/transactions-floating-bar.png)

On a phone or tablet, once you scroll the page title away, the header bar reads **Transactions – *account name*** while the list is narrowed to one account. The chevron beside it opens the same account menu as the panel's caret, with your saved account filters first, then your favourites and your other accounts. If the line does not fit, the header shows just the account name.

![The header bar on a phone showing the account, with its account menu open](images/transactions-phone-header.png)

### Saved Filters

The **Saved** button beside **Filters** (only a bookmark icon on a phone) keeps sets of filters you use often under a name:

![The saved filters menu, with two saved filters and the box to save the ones that are on](images/transactions-saved-filters.png)

- To save, set the filters you want, click **Save these filters** at the bottom of the filter panel, type a name and choose **Save**. The search is saved with them. You can also save from the **Saved** menu, without opening the panel
- Click a saved filter to put it on. It replaces the filters that are on, and its name takes the place of **Saved** on the button, followed by **changed** once you change a filter
- To change one, put it on, change the filters, then choose **Save these filters** and **Update** with its name on it. To keep both, type a new name and choose **Save as new** instead
- The pencil beside a filter renames it, or deletes it after asking you to confirm

A period such as **Last month** is saved by its name, so it always means the month before the current one. Dates you typed yourself stay as they are.

A saved **Show Accounts** choice (Active or Closed) applies while the saved filter is on. The choice you normally use is not changed.

A saved filter never stops you from deleting an account, institution, payee, category or tag it names. The filter keeps looking for it and finds nothing; remove its chip, then **Update** the saved filter. Merging a payee into another moves the saved filters that name it to the payee you kept.

Saved filters are kept with your account and not in the browser, so they are the same on all your devices and are part of your [backups](backup-and-restore.md). [Bills & Deposits](bills-and-deposits.md#filtering) and each of the two registers on [Investments](investments.md#transactions) have their own. Neither button is shown while you act for another person.

The **Accounts** section of the filter panel also lists your [saved account filters](reports.md#saved-account-filters), the ones every report and widget offers. Click one to use its accounts here; your other filters stay on. To keep the accounts chosen there as one, click **Save these filters** and choose **Accounts only**.

### Filter Persistence

The filters you leave on are remembered in this browser, so they persist between sessions. They are [kept separately for each user](settings-and-security.md#sharing-a-browser) of the browser. When navigating from a report, the dashboard, or another page, the link's filters are applied via URL parameters and override the remembered ones temporarily. When you came from a report, a **Back to report** button beside **Quick Add** returns you to it with its settings as you left them; see [Reports](reports.md).

---

## Transaction Charts

Above the list, a chart summarizes the transactions currently in view. Which chart you get depends on your filters, and **Hide chart** folds it to a thin strip (you can start with it folded under **Settings -> Preferences -> Default Views**).

### Account Balances

With more than one account in view and no filter but the accounts and the dates, a bar chart shows the current balance of each account, with the average and total. The **Auto**, **Linear**, and **Log** buttons set the scale, and clicking a bar filters the list to that account. The chart can be downloaded as a PNG. Accounts with a zero balance are left out to keep the chart readable, except the ones you pick in the **Accounts** filter, by ticking them or by institution, type or tax treatment: those are always drawn, so a credit card paid in full shows at $0 rather than disappearing (on the **Log** scale, where zero has no bar, the $0 is written on the axis).

### Monthly Totals

When you filter by anything else, such as a payee, category, tag, amount, status, or search, a bar chart of the income and expense totals of the matching transactions. It rolls up to an **adaptive Month / Quarter / Year granularity** (auto-selected by the span in view, with a manual toggle) and **gap-fills empty periods**, so bars are spaced by real elapsed time rather than one equal-width bar per active period. Click a bar to narrow the list to that period. Averages are computed over elapsed periods.

![The register filtered to one payee, with the payee panel and monthly totals](images/transactions-payee-view.png)

### Balance History

With a single account in view, a running-balance chart for it. When no start-date filter is set, it spans the account's **entire history**; the axis switches between month and year labels as the span grows, and an all-zero (e.g. closed) account shows a banner instead. For **liability accounts** (credit cards, loans, mortgages, lines of credit) a negative balance is normal, so the chart uses a neutral **Min Balance** label instead of flagging the low point as a warning.

When the date range runs past today, the line after the **Projected** divider is the account's forecast: it applies the transactions already entered with a future date and the upcoming payments and deposits from [Bills & Deposits](bills-and-deposits.md), the same projection the account's detail page draws. If a scheduled payment cannot be priced (for example, a missing exchange rate), the line stops at today and a note above the chart names the schedule and what is missing. Projections reach at most two years ahead.

When you filter by a [tag key](tags.md#filtering-transactions-by-tag-key), a **Spending by** chart breaks the spending down by the key's values.

---

## Split Transactions

A split transaction distributes a single payment across multiple categories. For example, a supermarket purchase might be split between "Groceries" and "Household Supplies."

### Creating a Split

1. In the transaction form, click **Split**
2. Enter the **Total Amount**; its **+/-** button flips the sign, as on a regular transaction
3. In **Split Details**, give each row a type (**Category**, **Transfer** to another account, or **Brokerage** for an investment transaction), its category or account, an amount, an optional memo, and optional [tags](tags.md)
4. Click **Add Split** for more rows; a split needs at least two
5. The split amounts must total the transaction amount. The footer shows what remains; **Distribute Evenly** and **Distribute Proportionally** spread the remainder for you, and a row's button adds the remainder to that row. If you save while an amount is still unassigned, Monize asks what to do with it: go back to the split rows (the default), change the transaction amount to what the rows add up to, or spread the unassigned amount across the rows in proportion to their amounts. A split is never saved with part of its amount unassigned. **Cancel** leaves everything as you entered it. Changing the transaction amount is not offered while the amount is entered in another currency (change it in that currency instead) or while the rows add up to zero; spreading is not offered while a row is a brokerage transaction or a transfer to an account in another currency, since those rows' amounts are tied to the trade or to what arrives. The dialog says which applies
6. Click **Create Transaction**

Category pickers in the transaction form and split editor show the full available category hierarchy, wrapping long labels when needed. Split memo fields grow with their contents, including saved multiline notes.

![The split editor](images/split-transaction.png)

Removing the second-to-last row turns the transaction back into a regular one. Split transactions show their categories in the category column of the transaction list. Click on the transaction to see the full breakdown.

### Brokerage Rows

A **Brokerage** row records an investment transaction beside the split's other rows. Use it when one payment covers more than one thing: a monthly debit order from your bank account that buys several funds, or a paycheque with a share purchase taken out of it. It is offered on every account that can be split, once you have a brokerage account, except on a brokerage account itself and on a cryptocurrency account.

1. Set the row's type to **Brokerage**
2. Choose the **Brokerage Account** the shares go into. In an investment account's cash ledger its own brokerage account is already chosen. Rows of one split can go to different brokerage accounts
3. Choose the action (a buy, a sale, a dividend or another distribution, a reinvestment, or an **Other Expense**) and the security
4. Enter the figures from whichever side you know:
   - Enter the row's **Amount** and the **Price**, and Monize works out the shares, after fees and at the exchange rate. Changing the price then changes the shares and leaves the amount as it is
   - Enter the **Quantity** and the **Price**, and Monize works out the amount

The transaction appears in the brokerage account as any other, and the payment stays one transaction in the account that made it. For a security priced in another currency the row also shows the exchange rate for the transaction's date.

A row's **Fees and Taxes** work as on an investment transaction (see [Fees and Taxes](investments.md#fees-and-taxes)): one line per fee or tax, each with an optional expense category. A dividend, interest, capital gain or return of capital row asks for its **Gross amount**, all but a return of capital offer an optional **Income Category**, and the row's amount is the gross less its fees and taxes: a dividend of $10.00 with $1.50 withheld is a row of $8.50. A buy's row is its shares at their price plus its fees and taxes, and an **Other Expense** row is the sum of its fees and taxes. Editing the split keeps each row's fees and taxes, with their categories, as they were unless you change them.

A **Transfer** row whose account is in another currency shows two amounts, one above the other: the **Transfer Amount** in the transaction's currency and the **Amount Received** in the other account's currency. As on a [cross-currency transfer](#cross-currency-transfers), the amount received is filled in from the exchange rate for the transaction's date, less the account's foreign-transaction fee, and you can change it to what your bank actually credited. Once you type it yourself it is left alone when the row's amount changes.

![A split with a transfer row to an account in another currency](images/split-transaction-cross-currency.png)

---

## Transfers Between Accounts

Transfers move money between your accounts (e.g., from chequing to savings).

### Creating a Transfer

1. In the transaction form, click **Transfer**
2. Choose the **From Account** and the **To Account**
3. Enter the **Transfer Amount** (always positive)
4. Optionally choose a **Payee** and a **Category** (see the note below)
5. Click **Create Transfer**

![The transfer form](images/transaction-transfer-form.png)

Monize creates two linked transactions -- one in each account. The source account shows a withdrawal and the destination shows a deposit. Editing or deleting either side changes both.

An imported transfer can have a different date in each account, when the money took a few days to arrive. Each side keeps its own date until you change it; a new date applies to both sides.

You can also turn an existing transaction into a transfer, or a transfer back into a transaction, by switching its mode in the edit form and clicking **Convert to Transfer** (or **Convert to Transaction**).

> [!NOTE]
> A transfer is never counted as income or an expense. Assigning it a category is optional and does not change that -- but a categorised transfer does appear in the monthly category breakdown, which is handy for tracking things like recurring investment contributions.

Accounts other people share with you as [joint accounts](shared-access.md#transfers-between-two-peoples-accounts) can be a transfer's destination too.

### Going to the Other Side of a Transfer

Click the other account's name in a transfer's **Category** (`→ Savings`, or `Transfer To: Savings` in the Pebble style) to go to the linked transaction. Or right-click the transaction (long-press it on a phone) and choose **Go to linked transaction**, which works in every UI style.

Monize opens the other account's register on the page that holds the linked transaction, scrolls to it and highlights it for a few seconds. It works from either side, also when the two sides have different dates. Your other filters are cleared so that none of them hides the transaction; use your browser's **Back** button to return to them. On a split, the menu has one entry for each transfer line, with its amount when there is more than one.

If the other side is in an account you do not have access to, there is no link.

### Cross-Currency Transfers

If the source and destination accounts are in different currencies, the form asks for the **Amount Received** in the destination's currency as well, filled in from the current exchange rate. Both amounts are recorded, so the effective rate is the one your bank actually used. See [Currency Management](currency-management.md) for details.

---

## Editing and Deleting Transactions

### Editing

Click on any transaction in the list to open it in the **Edit Transaction** form. Modify any field and click **Update Transaction**.

> [!NOTE]
> Monize **warns you before you edit or delete a reconciled transaction**, so a carefully balanced statement does not drift by accident. You can still proceed after confirming, unless **Lock reconciled transactions** is turned on in [Settings -> Preferences](settings-and-security.md#preferences).

### Voiding

Set a transaction's status to **Void** to cancel it while keeping the record. A void transaction keeps its amount but no longer moves the account balance, and it is shown struck through. Voiding one side of a transfer voids both. To bring it back, edit the transaction and choose another status.

### Deleting

Click the **Delete** bin on the row to permanently remove a transaction. The account balance is adjusted accordingly. You can undo a deletion right away (see [Undo and Redo](#undo-and-redo)), except for one side of a transfer and a split with a transfer or investment line: undo cannot restore the other account's side, so edit the side that is still there or enter the transaction again. Deleting a whole transfer from either side cannot be undone either.

The message that confirms the delete links to [Deleted Transactions](#deleted-transactions), the record Monize keeps of every transaction you delete.

> [!CAUTION]
> If the transaction is part of a linked transfer, deleting it also deletes the linked transaction in the other account.

---

## Bulk Update

Bulk Update allows you to modify multiple transactions at once, such as changing the category, payee, or status for a batch of transactions.

### Entering Bulk Update Mode

1. Filter the Transactions page to the rows you want to change, if you need to
2. Click the **Bulk Update** button in the bar above the list
3. Checkboxes will appear next to each transaction in the list

### Selecting Transactions

- Click the checkbox next to individual transactions to select them
- Use the **select all** checkbox in the table header to select all transactions on the current page
- If all transactions on the page are selected, a banner will offer to **Select all N matching transactions** across all pages (useful when filters are applied)

### Applying Changes

1. After selecting transactions, click **Bulk Update** in the selection banner
2. In the **Bulk Update Transactions** dialog, toggle on the fields you want to change:
   - **Payee** -- Change the payee for all selected transactions
   - **Category** -- Assign a new category; on split transactions the new category is applied to their split lines
   - **Description** -- Replace the description (leave it empty to clear it)
   - **Status** -- Set the status to Pending (unreconciled), Cleared, or Void
   - **Tags** -- Replace the tags (leave it empty to clear them)
3. Only the fields you toggle on are updated; other fields are left unchanged
4. Click **Update N Transactions** to save the changes

![The Bulk Update Transactions dialog](images/transactions-bulk-update.png)

Transfers have their linked counterpart updated as well.

Tags on a split transaction go where the register shows it. While a category, tag or Income vs Expenses filter, or a search, lists a split by some of its lines, the tags you set replace the tags of those lines, and the split transaction itself keeps its own: filter by Groceries, select a split whose Groceries line is listed, and set a tag, and only the Groceries line carries it. With no such filter, the tags go on the whole split transaction, and the **Bulk Update** dialog says so when you switch on **Tags**.

The number on the **Update N Transactions** button, and in the bulk delete confirmation, is the number of transactions the change will actually reach, so it can be smaller than the number the banner shows as selected. A bulk change never touches transactions another member of a joint account entered. Under the **Uncategorized** or **Transfer** category filter, selecting all matching transactions changes whole transactions only, so it leaves out a split transaction that the register lists because one of its lines is uncategorized or is a transfer. Pick such a split by hand instead: changing its category then changes only its uncategorized lines (and, with an amount range, only those in range), never a line that already has a category.

### Bulk actions from Income vs Expenses

When you open an income or expense bar, **Select all matching** keeps the side of the bar and your current register filters across pages. Clear a transaction’s checkbox to leave it out.

Changing the category or the tags affects only the lines that contributed to the report. Deletion and changes to status, payee or description affect the whole transaction. For a split with hidden lines, the confirmation shows its full amount and which lines contributed. For example, an income line of +5 and an expense line of −8 appear as +5 in the income register. Deleting that split removes the whole −3 transaction. Choose **Exclude transaction** to keep it, or **Cancel** to keep the entire selection unchanged.

### Exiting Bulk Update Mode

- Click **Cancel Bulk** in the bar above the list to exit without making changes
- Completing a bulk update automatically exits bulk mode
- Clicking **Clear selection** in the selection banner also exits bulk mode

---

## Bulk Delete

You can delete multiple transactions at once using the same selection mechanism as Bulk Update.

### How to Bulk Delete

1. Enter bulk mode using the **Bulk Update** button in the bar above the list
2. Select transactions using checkboxes (individual, page-level, or all matching)
3. Click **Delete** in the selection banner
4. Confirm the deletion in the dialog

### Deletion Modes

| Mode | Description |
|------|-------------|
| **By selection** | Deletes the specific transactions you selected by checkbox |
| **By filter** | Deletes all transactions matching the current filter criteria (when "select all matching" is used) |

### Important Notes

- Deletion is **permanent**
- Linked transfer counterparts are automatically deleted along with the selected transaction
- Account balances are recalculated after deletion
- A confirmation dialog shows the count of transactions to be deleted before proceeding
- The message that confirms the delete links to [Deleted Transactions](#deleted-transactions)

---

## Transaction Status

Each transaction has a reconciliation status:

| Status | Shown as | Description |
|--------|----------|-------------|
| **Unreconciled** | Pending (○ when dense) | New transaction, not yet verified against a statement |
| **Cleared** | Cleared (C) | Verified to match a bank statement entry |
| **Reconciled** | Reconciled (R) | Confirmed by a completed reconciliation |
| **Void** | VOID (V) | Cancelled; the record is kept but no longer moves the balance |

The status flow is typically: **Unreconciled** -> **Cleared** -> **Reconciled**

Click the status in the list to cycle it, or set it in the transaction form or during the account reconciliation process. A void transaction can only be changed in the form. See [Account Reconciliation](accounts.md#account-reconciliation) for details. A transaction in a closed account keeps its status: reopen the account to change it.

---

## Copying Transactions

The **Copy** icon (two pages) on each transaction row opens a menu:

### Duplicate

Opens a copy of the transaction with the same account, payee, amount, category, tags, and description in the **Duplicate Transaction** form, so you can adjust any fields (such as the date) before saving.

### Split With People

Opens the page that creates a [shared expense](shared-expenses.md#linking-your-own-transactions) from the transaction, or links it to one already recorded. It is offered on your own payments and deposits that are not yet linked; transfers, void and investment transactions cannot be linked.

### Schedule as Recurring

Converts a transaction into a recurring scheduled transaction. The scheduled transaction form opens pre-filled with the transaction's details. Set the frequency, next due date, and other scheduling options, then click **Create**.

The original transaction is not modified in either case. For more on scheduled transactions, see [Bills and Deposits](bills-and-deposits.md).

---

## Undo and Redo

Monize tracks your recent actions and lets you undo and redo them using keyboard shortcuts:

| Shortcut | Action |
|----------|--------|
| **Ctrl+Z** (or **Cmd+Z** on Mac) | Undo the last action |
| **Ctrl+Shift+Z** (or **Cmd+Shift+Z** on Mac) | Redo the last undone action |
| **Ctrl+Y** (or **Cmd+Y** on Mac) | Redo (alternative shortcut) |

Undo and redo work across all data pages -- transactions, accounts, categories, payees, tags, securities, budgets, scheduled transactions, and custom reports. A toast notification confirms each undo or redo operation. The **Action History** button (the clock icon in the header) lists your recent actions, with **Undo** and **Redo** buttons.

Undo is refused after you edit a transfer, change its status (void, cleared or reconciled) or delete it. Undo always acts on the newest action, so the actions before that change stay out of reach: they cannot be undone either. To change a transfer back, edit it, or enter it again if you deleted it.

> [!NOTE]
> These shortcuts are disabled when focus is inside a text input field, so they do not interfere with normal text editing.

---

## Deleted Transactions

Monize keeps a record of every transaction you delete. Open it from **Deleted Transactions** at the bottom of the **Action History** panel (the clock icon in the header), or from the link in the message that confirms a delete. The page is read-only: it shows what was deleted, and you cannot restore a transaction from it. A short guided tour of this page can be started from **Settings > Guided Tours**.

Each row shows the transaction date, account, payee, category and amount (in the transaction's own currency), when it was deleted, who deleted it and how. A split transaction shows **Split** in the category column. Use the filters to narrow the list by account, by the dates it was deleted, or by payee, category or description. The category search matches the category of the row itself, not the categories of the lines of a split.

| Column | Meaning |
|--------|---------|
| **Deleted By** | **Me**, **A delegate** (someone you gave access to), **Another user** (for example the other side of a transfer between two owners), or **Unknown** |
| **Via** | Where the delete came from: the app, the API, MCP, the AI assistant, an import, a bank sync or **System** (a background job). **Unknown** means the source was not recorded |
| **Status** | **Restored** when you brought the transaction back with Undo |

### What is recorded

- Deleting a transaction, a transfer (both sides), a split transaction or several transactions at once.
- A delete that an import, a bank sync, the AI assistant or a delegate made.
- Undoing the creation of a transaction.

An edit can replace a transaction with a new one. Those rows show as **Replaced by an edit** and are hidden by default. Turn on **Show rows replaced by edits** to see them.

### What is not recorded

- The **Delete Data** reset in your settings: you asked for the data to be gone, so no copy is kept.
- A backup restore: the transactions come back from the backup.

> [!NOTE]
> Restoring a deleted transaction from this page is not available. To bring back a recent delete, use **Undo** in the Action History panel. The record then shows as **Restored**.
