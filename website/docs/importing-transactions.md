# Importing Transactions

This guide covers importing transactions from bank-exported CSV files, OFX/QFX files, and Quicken QIF files. For complete migration guides, see [Importing from Quicken](importing-from-quicken.md) [Importing from Microsoft Money](importing-from-microsoft-money.md) and [Importing from KMyMoney](importing-from-kmymoney.md).

---

## Overview

Monize can import transactions from files downloaded from your bank or financial institution, or exported from other personal finance software. This is useful for:

- Regularly importing new transactions from your bank
- Importing historical transactions from a bank statement download
- Consolidating accounts from multiple institutions
- Moving your history across from Quicken or Microsoft Money

The import process uses a step-by-step wizard that guides you through file upload, column mapping (for CSV), account selection, category, security and transfer-account mapping, and a review before anything is written. A row of numbered circles at the top shows where you are; only the steps your file needs are shown.

> [!TIP]
> Want your bank's transactions to arrive on their own? **Settings > Bank Sync** connects a bank account through Open Banking and imports its booked transactions daily or on demand, with the same payee matching and rules described here.

---

## Supported Formats

| Format | Extension | Description |
|--------|-----------|-------------|
| **CSV** | `.csv` | Comma-separated values. Flexible format -- requires column mapping. Banking or investment (brokerage) transactions. |
| **OFX** | `.ofx`, `.xml` | Open Financial Exchange. Standardized format used by most banks. Some banks save the newer XML form of OFX with an `.xml` extension; Monize reads the start of an `.xml` file and imports it as OFX when it is one. |
| **QFX** | `.qfx` | Quicken Financial Exchange. Identical to OFX with a Quicken-specific wrapper. |
| **QIF** | `.qif` | Quicken Interchange Format. Supports both Microsoft Money and Quicken exports. See [Importing Quicken QIF Files](#importing-quicken-qif-files) and [Importing from Microsoft Money](importing-from-microsoft-money.md). |
| **QMTF** | `.qmtf` | Quicken for Mac's transfer file. It is QIF under another extension and imports the same way. |
| **Microsoft Money** | `.mny` | A whole Microsoft Money file, imported directly. It has its own wizard -- see [Importing from Microsoft Money](importing-from-microsoft-money.md). |
| **KMyMoney** | `.kmy`, `.xml` | A whole KMyMoney file, imported directly. It has its own wizard -- see [Importing from KMyMoney](importing-from-kmymoney.md). |

You can select several files of the same type at once for a bulk import. Files of different types cannot be mixed in one import, and a `.mny`, `.kmy` or KMyMoney `.xml` file is always imported on its own. An `.xml` file is told apart by its contents, not its name: a KMyMoney file goes to the KMyMoney import, an OFX statement is imported like an `.ofx` file (several can be selected together), and any other XML file is refused with a message saying so.

---

## Getting Started

Navigate to **Tools > Import Transactions** to open the import wizard. A **Before you import** notice at the top links to the Quicken, Microsoft Money and KMyMoney guides.

![Import wizard: upload your files](images/import-upload-step.png)

Click the upload area to pick your files, or drag them from your computer and drop them onto it. A file the wizard cannot read is refused with its name, before anything is uploaded.

You can also start an import from a specific account: on the **Accounts** page, open the account for editing and click **Import** at the bottom of the form. The import page then shows "Importing to: *account name*" and uses that account as the destination. For a single QIF, OFX or CSV file the account selection step is skipped entirely, unless an OFX statement has something for you to confirm (see [Choosing the Account of Each Statement](#choosing-the-account-of-each-statement)).

### Sharing Files from Another App

When Monize is installed as an app (see [Installing as a Progressive Web App](getting-started.md#installing-as-a-progressive-web-app)), you can share a bank download to it from your phone's or computer's share sheet. Choose **Import as a statement** on the **Shared with Monize** screen and the wizard opens with the files already loaded, exactly as if you had picked them here. Nothing is imported until you click the import button on the review step.

---

## Importing CSV Files

CSV is the most flexible import format. Because CSV files have no standard column layout, you must tell Monize which columns contain the date, amount, payee, and other fields.

### Step 1: Upload CSV Files

1. Click the upload area or drag your CSV file(s) onto it
2. Monize reads the file and extracts the column headers and sample rows
3. You can select multiple CSV files for bulk import; they are all read with the mapping you set up for the first one

> **File Format:** Monize auto-detects the delimiter (comma, semicolon, or tab) and the date format. You can override both in the next step.

### Step 2: CSV Column Mapping

This step is unique to CSV imports. You configure how Monize interprets your CSV columns.

![CSV Column Mapping: the options bar, data preview and column mapping](images/import-csv-column-mapping.png)

#### Options Bar

At the top of the mapping step, an options bar lets you configure:

| Option | Description |
|--------|-------------|
| **First row is header** | Checkbox. When checked, the first row is treated as column headers and excluded from import. |
| **Delimiter** | Dropdown: Comma (,), Semicolon (;), or Tab. Changing the delimiter re-parses the file. |
| **Date Format** | Dropdown with common formats plus a **Custom...** option. Auto-detected from every row of the file. |

#### Date Format Options

| Format | Example | Notes |
|--------|---------|-------|
| MM/DD/YYYY | 03/15/2026 | US format (default if ambiguous) |
| DD/MM/YYYY | 15/03/2026 | International format |
| YYYY-MM-DD | 2026-03-15 | ISO format |
| YYYY-DD-MM | 2026-15-03 | Alternate ISO |
| DD-MMM-YYYY | 15-Mar-2026 | Month as a word, day first; also reads 15 Mar 2026, 15.Mär.2026, 15 mars 2026 |
| MMM DD, YYYY | Mar 15, 2026 | Month as a word, month first; also reads March 15 2026 |
| Custom... | DD.MM.YYYY | Enter any pattern using YYYY/YY, MMM (the month as a word), MM, DD tokens with any separator (-, /, ., comma, space) |

Monize auto-detects the date format by reading every row of the date column and choosing the format that reads the most of them, so a day-first statement is recognized even when its first rows fall on the 1st to the 12th. If dates appear wrong, select the correct format from the dropdown or enter a custom pattern.

A month written as a word is read in any of the languages Monize is available in, in full, abbreviated or as its first three or more letters (Jan, Sept, janv., Mär). A name that could mean two different months (French "jui", for juin or juillet) is not guessed: the row is reported as an unreadable date.

A row whose date cannot be read under the chosen format is never imported on a guessed date: a day above 12 under the wrong day/month order, a date that does not exist (30 February), or a row with no date at all. The review step counts these rows and names each by its row in the file, and the completed import lists them among the skipped rows.

#### Data Preview

A table shows the first 5 rows of your CSV file with column headers. Use this to verify the delimiter and header settings are correct, and to identify which columns contain which data.

#### Auto-Column Matching

Monize automatically suggests column mappings based on your CSV headers. It recognizes common header names such as "Date", "Transaction Date" or "Posting Date"; "Amount"; "Debit"/"Withdrawal" and "Credit"/"Deposit"; "Payee", "Description" or "Merchant"; "Category" and "Subcategory"; "Memo" or "Notes"; "Reference", "Check Number" or "Transaction ID"; "Tags" or "Labels"; and "Status" or "Cleared". You can review and adjust the suggested mappings before proceeding.

#### Column Mapping

Map your CSV columns to transaction fields using dropdowns. Each dropdown lists the columns found in your file, or **Not mapped**.

| Field | Required | Description |
|-------|----------|-------------|
| **File contains** | -- | **Banking transactions** or **Investment transactions** (see [Importing Investment CSV Files](#importing-investment-csv-files)) |
| **Date** | Yes | The transaction date column |
| **Amount type** | Yes | **Single amount column** or **Separate debit/credit** |
| **Amount** | Yes (if single) | A single column containing the transaction amount |
| **Sign** | -- | How the amount's sign is read (see below) |
| **Debit** | Yes (if separate) | The withdrawal/debit column |
| **Credit** | Yes (if separate) | The deposit/credit column |
| **Payee** | No | The payee or description column |
| **Category** | No | A category column (if your bank provides one) |
| **Subcategory** | No | A subcategory column for two-level category hierarchy |
| **Memo** | No | Additional notes or description |
| **Reference Number** | No | Cheque number or reference ID |
| **Tags** | No | One or more tags per row. Several tags in one cell are split on the separator the file uses (`|`, `;` or `,`); dashes and slashes stay part of the tag name |
| **Reconciliation Status** | No | Values like "cleared", "reconciled", "posted", "void", `*` or `X` are mapped automatically. Unknown values import as unreconciled |

#### Amount Type: Single vs Split

Select the amount type based on how your CSV represents transaction amounts:

**Single amount column** -- One column with positive values for deposits and negative values for withdrawals (or vice versa). This is the most common format. The **Sign** option offers:
- **As-is (positive = deposit)** -- the default
- **Reverse (positive = withdrawal)** -- use this for credit card statements where charges appear as positive numbers
- **Use transaction type column** -- see below

**Separate debit/credit** -- Two columns: one for withdrawals (debit) and one for deposits (credit). Common in some bank exports.

**Use transaction type column** -- Use a dedicated column in the CSV to determine transaction direction instead of relying on amount sign. When selected:
- Choose which column contains the type indicator; the values found in it are listed underneath
- Enter comma-separated keywords for each type:
  - **Income keywords:** e.g., "Income", "Deposit" (treated as positive amounts)
  - **Expense keywords:** e.g., "Expense", "Debit" (treated as negative amounts)
  - **Transfer-out keywords:** e.g., "Transfer-Out" (money leaving account)
  - **Transfer-in keywords:** e.g., "Transfer-In" (money entering account)
- Optionally choose a **Transfer account column** naming the account each transfer goes to or comes from. It defaults to the Category column.
- Keyword matching is case-insensitive

![The transaction type column settings](images/import-csv-type-column.png)

> **Amount Parsing:** Monize handles currency symbols ($, £, €, ¥, ₹ and others) and currency codes or abbreviations before or after the number (`CHF 12.34`, `12.34 kr`, `Fr. 12.34`), thousands separators (including spaces and apostrophes, `1'234.56`), European decimal commas (`18,36` is 18.36 and `1.234,56` is 1234.56), parenthesized negatives (`($50.00)` is `-$50.00`), a minus sign before or after the number (`-12.34`, `12.34-`, including the typographic minus `−12.34`), and `DR` / `CR` markers (`12.34 DR` is -12.34, `12.34 CR` is 12.34). A single separator followed by exactly three digits, such as `1,234`, is read as a thousands separator. An empty amount, or one that is only a dash, is read as zero. A row whose amount cannot be read any of these ways (`N/A`, `12.34 pending`) is not imported: the review step lists it by row and the text the file gave, and the import result counts it among the skipped rows, so it is never imported as 0.00.

#### Transfer Detection Rules

See [Transfer Detection](#transfer-detection) below for details on configuring rules that automatically identify transfer transactions in your CSV data.

#### Saved Mappings

See [Saved Column Mappings](#saved-column-mappings) below for details on saving and reusing your column mapping configuration.

### Step 3: Select Destination Account

Choose which Monize account the transactions should be imported into.

![Select Destination Account](images/import-select-account.png)

- Select from the **Import into account** dropdown. Monize pre-selects the account whose name best matches the file name, or else an account of the type the file suggests. An OFX or QFX file is not matched by name: see [Choosing the Account of Each Statement](#choosing-the-account-of-each-statement)
- Or click **+ Create new account** to create a new account inline: enter the **Account name**, **Account type** and **Currency**, then click **Create**. The new account is selected as the destination straight away

![Creating an account during import](images/import-create-account.png)

> **Auto-Matching:** If you navigated to the import page from a specific account, that account is pre-selected and, for a single file, this step is skipped.

When you import several files at once, the step lists every file with its transaction count and a destination dropdown (with **+ Create new** under it). Files matched to an account by name are shown in green; files Monize could only guess for are shown in amber, so you know which ones to check.

![Select Destination Accounts for a bulk import](images/import-select-account-bulk.png)

### Step 4: Map Categories

If your CSV file has a category column, Monize extracts the unique category values and asks you to map them to existing Monize categories or create new ones.

![Map Categories](images/import-map-categories.png)

A summary line counts the categories that need attention, those matched to categories, and those matched to loans. Categories are then displayed in groups:
1. **Needs attention** (amber border) -- Categories that could not be auto-matched
2. **Auto-matched to loan accounts** (shown expanded) -- Categories whose name matches a loan or mortgage account; their transactions are imported as payments to that account
3. **Auto-matched to categories** (collapsed) -- Categories that matched existing Monize categories. Click **Show *n* auto-matched to categories** to check or change them

For each category, you can:
- **Map to existing** -- Select an existing Monize category
- **Or create new** -- Enter a new category name. A **Parent category** dropdown then appears: leave it at **No parent (top-level)**, pick an existing category, or choose **+ Create new parent...** and name it
- **Skip** -- Leave the dropdown at **Skip (no category)**; transactions import without a category
- **This is a loan payment** -- Tick it to send the category's transactions to a loan as payments. Pick the loan under **Select existing loan**, or create one with **Or create new loan**, its **Loan type** (Loan or Mortgage), **Institution** and **Initial loan amount** (the original principal)

> **No Category Column?** If you did not map a category column, this step is skipped. Payee default categories are still applied automatically during import (see [Payee Matching During Import](#payee-matching-during-import)).

### Step 5: Map Transfer Accounts

If transfer detection rules matched any transactions (see [Transfer Detection](#transfer-detection)), you map the account names they produced to Monize accounts. Each name already matching an account is filled in (green); for any other, pick one under **Map to existing**, or type a name under **Or create new** and choose its **Account type** and **Currency**.

![Map Transfer Accounts](images/import-map-accounts.png)

### Step 6: Review and Import

The review step shows a summary of the import:
- File name, transaction count and target account (for a bulk import, each file with its count and target, and the total)
- Categories: total, mapped, new to create, and those mapped to loan accounts or new loans
- Transfer accounts and securities: total, mapped, and new to create
- For a CSV file, the rows whose date cannot be read under the chosen date format, by row number and date text. When the file writes its dates day-first and you imported it as MM/DD/YYYY, these are the rows dated after the 12th; go back to the column mapping step and choose the right format before importing

![Review Import](images/import-review-step.png)

Click **Import Transactions** to execute the import. Each file is imported inside a database transaction -- if the import fails, none of its changes are kept. A single row that cannot be imported is counted as an error and the rest of the file still imports.

### Possible Duplicates

Before anything is written, Monize compares the file with the transactions already in the destination account. A row with exactly the same amount as an existing transaction, dated up to 10 days before or after it -- 14 days for money coming in on a credit card, such as a refund -- is a **possible duplicate**: typically a bill you entered by hand, or posted from its schedule, before the statement arrived. Each existing transaction is matched with at most one row, the closest date first, so a payment that repeats every week can be paired with the neighbouring week's entry: check the dates, because a row left on **Keep mine** is not imported. Payees are not compared, because the bank's text rarely matches the payee you typed. Transfers and loan payments in the file, and rows already imported from an earlier download of the same OFX file, are not compared: they have their own checks.

When there are possible duplicates, a **Possible duplicates** step lists them immediately before the import. Each row of the file is shown beside the transaction it looks like (date, amount, payee, category, status and memo), and you choose what to do with it:

| Choice | What happens |
|--------|--------------|
| **Keep mine** (the default) | Your transaction stays as it is, and the row is not imported |
| **Merge** | Your transaction keeps its payee, category, splits, tags and memo, and takes the row's date, check number and **Cleared** status (and the bank's ID of an OFX row, so the next download recognizes it). A transfer or a split keeps its date, and so is not recognized by the next download |
| **Delete mine and import** | Your transaction is deleted and the row is imported in its place |
| **Import anyway** | Both are kept |

A **Reconciled** transaction can only be kept or imported beside, and a transfer or a split cannot be deleted from here. Click **Import** to import the file with your choices, or **Back** to return to the review. If the account changed in the meantime (someone entered a closer match, say), nothing is imported and you are asked to check again.

### Scheduled Bills and Deposits

The same step also lists the rows that look like a [scheduled bill or deposit](bills-and-deposits.md) still due in the account. Each row is shown beside the scheduled transaction, and you choose which of the two is written:

| Choice | What happens |
|--------|--------------|
| **Post the scheduled transaction** | The scheduled transaction is posted on the bank's date and for the bank's amount, with its own payee, category, split lines, tags and memo, and is marked **Cleared**. The row is not imported separately, and the bill moves on to its next due date |
| **Not the same** | The row is imported as it is, and the scheduled transaction stays due |

![A row of the file beside the scheduled transaction it looks like](images/import-scheduled-match.png)

A row and a scheduled transaction are compared by amount, date and payee:

- **Exact match** -- the amount and the date are the same, and the row's payee is the scheduled payee or one of its [aliases](categories-and-payees.md#payee-aliases). It starts as **Post the scheduled transaction**.
- **Possible match** -- the amount is within 10%, the date is up to 7 days away (less for a schedule that repeats every week or two), and the payee is the same or similar. When the amount and the date are both exact, any payee will do. A row the file marks as a transfer to one of your accounts matches only a scheduled transaction that pays that account. It starts as **Not the same**, so nothing is posted unless you say so.

Adding the bank's name for a payee as an alias is what turns a possible match into an exact one next month.

**When the amount is different** on a split bill, the split lines that will be posted are listed under the choice, and the difference goes on the largest category line (or the largest line that can take it without turning from money out into money in). Pick another line under **Put the Difference On** if it belongs elsewhere. A loan payment shows the principal and interest worked out for that payment.

**Occurrences are posted in order.** A file with two months of rent matches both, but the second can only be posted together with the first. A row that looks like a later occurrence while an earlier one is still open is listed under **Not offered yet**, with the date of the earlier one: go back, post or skip that one in Bills & Deposits, and start the import again if you want the match.

**When you import several files at once**, a scheduled transaction is matched in the first file that has a row for it. In a later file, or when another file goes to the account a scheduled transfer pays into, Monize advises importing the files one at a time instead, because what the first file writes changes what the next one finds.

Bills in another currency are matched only when they are not split and their amount is not estimated. Scheduled investment trades, and loan payments an import rule already settles, are not listed. Posting from an import can be undone like any other posting from Bills & Deposits.

When no row looks like an existing transaction or a scheduled one, the import runs straight away. Investment files and the multi-account QIF, Microsoft Money and KMyMoney imports are not compared.

### Step 7: Import Complete

After a successful import, you see:

| Metric | Description |
|--------|-------------|
| **Imported** | Transactions successfully imported |
| **Scheduled transactions posted** | Rows that posted a [scheduled bill or deposit](#scheduled-bills-and-deposits) instead of being imported. Shown when there are any |
| **Skipped** | Rows not imported: an OFX row imported before ("already imported"), the other side of a transfer that is already recorded ("transfer already recorded"), a possible duplicate you kept your transaction for ("kept your existing transaction instead", see [Possible Duplicates](#possible-duplicates)), a CSV row, QIF record or OFX transaction whose date could not be read ("date could not be read", or "no date"; Monize never makes up a date), or an investment CSV row missing what its action needs ("missing security", "missing quantity", "missing amount", "sell without price or proceeds", "split without ratio"). The skipped rows are listed with their date (for a CSV row, its row number too; for an unreadable date, the date text instead), amount and payee |
| **Errors** | Transactions that failed (with error details) |
| **Categories created** | New categories added |
| **Accounts created** | New accounts added |
| **Payees created** | New payees added |
| **Securities created** | New securities added |

For a bulk import, an **Overall Summary** is followed by **Per-File Results**: each file in green, or in red with its first three error messages.

If the import created a loan or mortgage account without scheduled payments, a **Set Up Recurring Payments** box lists it with a **Set Up Payments** button, so the loan's progress can be tracked from then on.

Click **View Transactions** (or **View Investments** after an investment import) to see the accounts you just imported into, or **Import More Files** to start again.

![Import Complete](images/import-complete-step.png)

---

## Importing Investment CSV Files

A brokerage's activity export can be imported as investment transactions. When the file's headers include an action, a security and a quantity column, the mapping step switches **File contains** to **Investment transactions** by itself; you can change it either way.

![CSV Column Mapping for a brokerage export](images/import-csv-investment-mapping.png)

In investment mode the column mapping asks for:

| Field | Required | Description |
|-------|----------|-------------|
| **Action** | Yes | What each row is: buy, sell, dividend and so on |
| **Security (Symbol or Name)** | Yes | The ticker or the security's name |
| **Quantity** | No | Number of shares |
| **Price** | No | Price per share |
| **Commission** | No | Commission and fees: one fee line on the transaction |
| **Taxes** | No | Taxes on the row, such as a withholding tax on a dividend: one tax line on the transaction |
| **Amount** | No | The total of the row. On a dividend, interest or capital gain it is what was paid into the account, so the amount before fees and taxes is the amount plus both |

Rows are classified by an exact (case-insensitive) match of the action column against keyword lists for **Buy**, **Sell**, **Dividend**, **Interest**, **Capital gain**, **Reinvest**, **Stock split**, **Shares transferred in**, **Shares transferred out**, **Add shares**, **Remove shares**, **Cash deposit** and **Cash withdrawal**. The step lists the action values found in the file and any it does not recognize; click **Customize action keywords** to add your broker's wording to a list. A value that matches nothing is imported as a cash deposit or withdrawal on the account's linked cash account, by the sign of its amount.

Choose the investment account as the destination; the wizard then continues with [Map Securities](importing-from-quicken.md#step-4-map-securities). The review step adds an **Investment Transactions** box counting each action and warning about rows that will import as cash, purchases without a price, and rows that cannot be imported at all (for example a sell with no price or proceeds), so you can go back and adjust the mapping. If you import anyway, the completed import lists each of those rows among the skipped rows, by row number, date and what it was missing. Transfer detection rules do not apply in investment mode.

---

## Importing OFX/QFX Files

### What is OFX/QFX?

OFX (Open Financial Exchange) and QFX (Quicken Financial Exchange) are standardized file formats that banks use to provide transaction downloads. Unlike CSV, these formats have a defined structure -- no column mapping is needed.

Most banks offer OFX or QFX downloads from their online banking portals, typically under a "Download transactions" or "Export" option.

### How OFX/QFX Import Differs from CSV

| Aspect | CSV | OFX/QFX |
|--------|-----|---------|
| Column mapping | Required | Not needed (fixed format) |
| Date format | User-selected or auto-detected | Automatic (embedded in file) |
| Payee | From mapped column | From NAME field in file |
| Memo | From mapped column | From MEMO field (if different from NAME) |
| Category | From mapped column (optional) | Not provided -- mapped during import or via payee defaults |
| Cleared status | From mapped column (optional) | All transactions marked as cleared (posted) |
| Transfer detection | Via user-defined rules | Automatic for XFER transaction types |
| Amount handling | User configures sign and column | Automatic (signed amounts in file) |
| Reference number | From mapped column (optional) | From CHECKNUM field |
| Re-importing the same rows | Imported again | Skipped (see below) |

### OFX Import Steps

The OFX/QFX import follows the same wizard but skips the column mapping step:

1. **Upload** -- Select your `.ofx` or `.qfx` file(s)
2. **Select Account** -- Choose the destination account of each statement in the file
3. **Map Categories** -- Map any categories found (OFX files rarely include categories)
4. **Map Transfer Accounts** -- Map accounts for transfer transactions
5. **Review and Import** -- Confirm and execute
6. **Complete** -- View results

### Choosing the Account of Each Statement

One OFX file can hold statements for several bank accounts, for example a chequing account and a credit card. Monize lists each statement on its own, with the account type, the bank, the end of the bank account number and the currency the file gives, and imports each one into the account you choose for it. If one statement fails to import, the others still do.

![Choosing the account of each statement in an OFX file](images/import-ofx-statements.png)

**Remembered accounts.** Leave **Remember this account for statements from ...** ticked, and the next import of a statement from the same bank account has your choice already selected, with a note saying why. The first time, no account is selected: Monize does not guess from the file name. The choice is remembered once the import succeeds, even if every row was already in the account.

- Choose another account to change what is remembered, or click **Forget** to remove it
- When the file does not clearly identify the bank account, for example a card number with hidden digits and no bank name, the choice is not remembered, and the step says so
- If the remembered account is closed, no longer available to you or in another currency than the statement, it is not selected, and the step says why
- If you started the import from an account, that account is used, and the step shows a warning when earlier statements from the same bank account went somewhere else
- Monize does not store the bank account number. It keeps a one-way fingerprint of it, and up to four of its last digits to show you which account it means. Remembered accounts are not part of a backup

**Currency.** A statement in another currency than the account is not imported until you choose an account in that currency, or confirm that the currency in the file is wrong. When the file gives no currency, Monize says so and leaves the check to you.

**Two bank accounts in one Monize account.** Monize asks you to confirm when statements of two different bank accounts would go to the same Monize account.

Statements without transactions are left out, and the step says how many. So are investment statements, unless they hold cash rows such as deposits and withdrawals: those are listed as a statement of their own, without the trades.

### Re-Importing Overlapping Downloads

Every OFX row carries the bank's own transaction ID. Monize remembers it, so when you import a download that overlaps one you imported before, the rows already in the account are skipped and listed under **Skipped rows** as "already imported". You can therefore download a generous date range each time without creating duplicates. A row you have since edited to a different date or amount is no longer recognized and imports again.

#### Supported OFX Statement Types

| Statement Type | Description |
|----------------|-------------|
| BANKMSGSRSV1 | Chequing and savings accounts |
| CREDITCARDMSGSRSV1 | Credit card accounts |

> **Note:** Trades in investment statements (INVSTMTMSGSRSV1) are not supported in OFX format. Use QIF or a brokerage CSV export for investment account imports.

#### OFX Transaction Types

Monize recognizes the following OFX transaction types:

| OFX Type | Handling |
|----------|----------|
| DEBIT | Standard withdrawal |
| CREDIT | Standard deposit |
| CHECK | Cheque transaction |
| DEP | Deposit |
| ATM | ATM withdrawal/deposit |
| POS | Point-of-sale transaction |
| XFER | Transfer (see [OFX Transfer Detection](#ofx-transfer-detection)) |
| INT | Interest |
| DIV | Dividend |
| FEE | Fee |
| SRVCHG | Service charge |
| PAYMENT | Payment |
| OTHER | Other transaction |

---

## Importing Quicken QIF Files

Monize supports QIF files exported from Quicken, including both individual account exports and Quicken's full-file export (which contains all accounts, categories, and tags in a single QIF file), as well as Quicken for Mac's `.qmtf` files. Both layouts are auto-detected.

> [!IMPORTANT]
> **Future-Dated Transactions**
>
> Monize does not currently support importing future-dated transactions. If your Quicken QIF file contains scheduled or future transactions, you must remove them from the QIF file before importing. See the full guide for details.

Key Quicken QIF features supported:
- **Colon-separated category hierarchy** (e.g., `Food:Groceries`) -- parent/child categories created automatically
- **Full-file export** -- all accounts, category definitions (`!Type:Cat`), and tag definitions (`!Type:Tag`) in a single file
- **Single-account export** -- one file per account, with bulk import support
- **Date padding** -- Quicken's space-padded dates (e.g., `2/ 4/19`) handled automatically
- **Tags** -- extracted from the `/` separator in category fields
- **Tax settings on categories** -- in a full-file export, a category's `T` (tax-related) line ticks **Include on Tax Reports**, and its `R` line, a TXF tax schedule number, sets the category's tax form and form line (for example `R461` is the W-2 line for federal income tax withheld). Monize resolves `R` against the US TXF numbers (256-685) that Quicken and Microsoft Money both write and against Microsoft Money's Canadian tax line numbers (701-795); the two ranges do not overlap, so a number needs no locale. A number it does not know, or a value that is not a number, is never guessed: the category goes on a neutral line ("Line *n*") of a form called "Microsoft Money tax lines", and the import summary says how many categories that happened to. Rename the line later under [Taxes](taxes.md). The treatment is set from the category type (taxable income for Income, a deduction for Expense, tax paid for the tax-withheld lines of W-2, 1099-G and 1099-R). A category that already has these settings keeps them: the import only fills what is blank, and sets a form and its line together
- **Cleared status** -- Quicken's `*`/`c` (cleared) and `X`/`R` (reconciled) flags

#### Amounts Monize Cannot Read

Monize never imports an amount it cannot read as 0.00, and it never guesses. This applies to the `T` and `U` amount of a QIF record, to its split amounts, price, commission and quantity, and to the `TRNAMT` of an OFX transaction. In a CSV file the same holds for the amount column and, in an investment import, for the quantity, price and commission an action needs: text such as "N/A", "1,2.3" or "1.2.3" is reported, and a blank commission still means 0. An unreadable price is not reported when the row amount gives the price. The review step names the column of each such cell (amount, quantity, price or commission). A blank cell is read as unknown, never as an unreadable one, and an unreadable quantity or price on a dividend, interest or capital gain row is also read as unknown, so that row still imports. A record with such an amount is not imported. The review step lists it, and the import result counts it among the skipped rows. A QIF record is named by the line where it starts. An OFX transaction is named by its place in the file.

A QIF or OFX amount has fewer allowed forms than a CSV amount. It may have a sign before the number, a currency symbol (`$`, `₹`, `₽`) or a short currency word of up to four letters (`zł`, `kr`, `Kč`, `CAD`) before or after the number, and thousands or decimal separators (`1,234.56`, `1.234,56`, `-1 000,00 zł`). It may not have a minus sign after the number, parentheses, or a DR/CR marker (`12.34-`, `(12.34)`, `12.34 DR`). Monize reports such an amount, as it does `abc`, `12abc34` or `1,2,3.4.5`.

A blank `T` on an investment record, such as a stock split, is read as 0.00. On a bank, cash or credit card record, a blank `T` is reported. If a record has both `T` and `U`, Monize reports it only when neither one can be read.

For the complete step-by-step guide including exporting from Quicken, import order, and troubleshooting, see **[Importing from Quicken](importing-from-quicken.md)**.

---

## CSV vs OFX/QFX Comparison

| Feature | CSV | OFX/QFX |
|---------|-----|---------|
| **Ease of setup** | Requires column mapping | No mapping needed |
| **Flexibility** | Works with any CSV layout | Fixed format |
| **Date format** | Must be specified | Automatic |
| **Amount sign** | Configurable (normal, reverse, or type column) | Automatic |
| **Categories** | Can map from file column | Not in file -- use payee defaults or rules |
| **Transfer detection** | Rule-based (user configures) | Automatic for XFER type |
| **Investment transactions** | Yes, with an action column | No |
| **Saved presets** | Yes (saved column mappings) | Not needed |
| **Cleared status** | Optional status column | Always cleared |
| **Overlapping downloads** | Imported again | Rows already imported are skipped |
| **Best for** | Banks with non-standard exports, brokerages, custom data | Standard bank downloads |

---

## Transfer Detection

### CSV Transfer Rules

Since CSV files have no standard way to indicate transfers, Monize lets you define rules that identify transfer transactions based on patterns in the payee or category fields. Click **Add Rule** under **Transfer Detection Rules** on the column mapping step to add one.

![CSV Transfer Detection Rules](images/import-csv-transfer-rules.png)

Each rule reads "*Field* contains *Pattern* as transfer from/to *Account*":

| Part | Description |
|------|-------------|
| **Field** | Which column to match: Payee or Category |
| **Pattern** | Text to search for (case-insensitive, "contains" matching) |
| **Account** | The Monize account the transfer goes to or comes from |

Click **Remove** to delete a rule.

#### Example Rules

| Field | Pattern | Target Account | Matches |
|-------|---------|----------------|---------|
| Payee | Transfer to Savings | Savings | "Transfer to Savings - Jan" |
| Payee | INTERAC e-Transfer | Chequing | "INTERAC e-Transfer JOHN DOE" |
| Category | Transfer | Savings | Any transaction where category contains "Transfer" |

When a rule matches, the transaction is:
1. Marked as a transfer
2. Linked to the target account
3. Category is cleared (transfers do not have categories)

Rules are evaluated in order. The first matching rule wins.

> **Tip:** Transfer rules are saved along with your column mapping preset, so you only need to configure them once per bank format.

### OFX Transfer Detection

OFX files include a transaction type field. Transactions with type `XFER` are automatically treated as transfers. The payee name (NAME field) is used as the transfer account name, which you map during the import wizard.

---

## Saved Column Mappings

If you regularly import CSV files from the same bank, you can save your column mapping configuration as a named preset to avoid re-mapping each time.

![Saved Mappings](images/import-csv-saved-mappings.png)

#### Saving a Mapping

1. Configure your column mapping, date format, delimiter, and transfer rules
2. Click **Save Current** in the Saved Mappings section
3. Enter a descriptive name (e.g., "TD Chequing CSV", "Visa Statement")
4. Click **Save** (or press Enter)

If a mapping with the same name already exists, it is overwritten (a "Will overwrite" warning appears).

#### Loading a Mapping

1. Select a saved mapping from the **Load a saved mapping...** dropdown
2. All settings are restored: column assignments, delimiter, date format, header toggle, and transfer rules

#### Deleting a Mapping

Click the **x** button next to any saved mapping name to delete it.

> **Saved mappings include transfer rules.** When you save a column mapping preset, the transfer detection rules are saved with it.

---

## Payee Matching During Import

During import, Monize automatically resolves payee names using the following process:

1. **Exact match** -- If a payee with the same name already exists, the transaction is assigned to it
2. **Alias match** -- If a payee alias pattern matches the imported name (see [Payee Aliases](categories-and-payees.md#payee-aliases)), the transaction is assigned to the canonical payee
3. **Create new** -- If no match is found, a new payee is created

When a payee is matched (by name or alias), its **default category** is applied to the transaction -- unless the transaction already has a category from the import file.

> **Payee name cleanup:** In a CSV import, all-caps payee names are converted to Proper Case (e.g., "STARBUCKS" becomes "Starbucks"). OFX and QIF payees are kept as the file spells them.

This matching process is identical for CSV, OFX/QFX, and QIF imports. To make the most of it, set up payee aliases before your first import (see [Payee Aliases](categories-and-payees.md#payee-aliases)).

### Rules

After a transaction is imported, your rules set to run on import (**Tools > Rules**) are applied to it: they can set its category, payee or description, add or remove tags, or send it to the AI review queue. A rule never changes an amount. The rule sees the payee text as it was in the file, before alias matching. Transfers created by the import are not passed through rules. See [Rules](rules.md) for writing and testing them.

---

## Tips and Best Practices

### Before Your First Import

1. **Create your accounts** in Monize first, so they are available as import destinations (or create them inline during the import)
2. **Set up payee aliases** for common payees that appear with varying names in bank files (e.g., "STARBUCKS #1234" vs "STARBUCKS #5678")
3. **Set default categories** on payees, or write rules, to automate categorization during import

### For Regular CSV Imports

1. **Save a column mapping** the first time you import from a bank -- it saves time on future imports
2. **Set up transfer rules** if your bank includes inter-account transfers in the CSV
3. **Use the "Reverse (positive = withdrawal)" sign** for credit card statements where charges are positive numbers
4. **Prefer OFX/QFX if your bank offers it** -- overlapping downloads are then de-duplicated for you

### General Tips

- Import all files for the same period at once for better transfer matching
- After import, review uncategorized transactions (**Reports > Uncategorized Transactions**)
- Use the **Recalculate** button on the Net Worth report after large imports to update balance snapshots

---

## Troubleshooting

### Dates Appear Wrong

**Cause:** The date format was auto-detected incorrectly.

**Solution:** For CSV, change the **Date Format** in the options bar, or enter a custom pattern. Monize defaults to MM/DD/YYYY when every date in the file is ambiguous (both parts are 12 or less). When the file mixes orders, the format that reads the most rows is chosen and the review step lists the others as unreadable, a sign that some rows would import on swapped dates. OFX dates are unambiguous. A QIF record or OFX transaction whose date is not a real day (such as 02/30/2026) or is empty is not imported; the review step and the skipped rows list it by line (QIF) or position (OFX), so correct the date in the file and import it again. For a QIF full-file export, change the **Date Format** on the review step; a single-account QIF file's date format is detected from the file itself.

### Amounts Have Wrong Sign

**Cause:** Your bank exports withdrawals as positive numbers (common for credit card statements).

**Solution:** In the CSV column mapping step, change the Sign option to "Reverse (positive = withdrawal)".

### Columns Not Parsed Correctly

**Cause:** The delimiter was auto-detected incorrectly (e.g., a semicolon-delimited file detected as comma).

**Solution:** Change the delimiter in the options bar and the file will be re-parsed.

### Duplicate Transactions After Import

**Cause:** Importing the same file twice, or overlapping date ranges between imports.

**Solution:** OFX/QFX imports skip rows they already imported, and every CSV, QIF and OFX import lists the rows that look like transactions already in the account before it writes anything (see [Possible Duplicates](#possible-duplicates)). A duplicate dated more than 10 days apart (14 for money coming in on a credit card), or differing by any amount, is not caught: use the **Duplicate Transaction Finder** report to identify and remove those.

### Transfer Not Created

**Cause (CSV):** No transfer rule matched the transaction, or the rule pattern did not match.

**Solution:** Check your transfer rules. Matching is case-insensitive "contains" -- the pattern must appear somewhere in the payee or category text.

**Cause (OFX):** The transaction type was not XFER.

**Solution:** Manually edit the transaction and convert it to a transfer.

### OFX File Not Recognized

**Cause:** The file may use an unsupported OFX statement type (e.g., investment statements).

**Solution:** Try exporting as CSV from your bank instead, or use QIF format for investment accounts.

### "All files must be the same type"

**Cause:** A bulk import mixed QIF, OFX and CSV files.

**Solution:** Import each type separately.

### Import Times Out

**Cause:** Very large files (near the 10 MB limit) or files with thousands of transactions.

**Solution:** Importing a CSV, OFX or single-account QIF file has a 5-minute limit. Check whether the transactions are in the account before you try again, then split the file into smaller date ranges. A full-file QIF, Microsoft Money or KMyMoney import has no such limit: it runs on the server and the page shows its progress.
