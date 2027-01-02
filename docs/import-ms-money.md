# Importing from Microsoft Money

Monize reads Microsoft Money `.mny` files directly. Not a QIF export of one --
the file itself, with its accounts, transactions, transfers, splits, securities,
price history, exchange rates and scheduled bills intact.

There is nothing to install. Money does not need to be on the machine, and the
file never leaves your Monize server.

## Before you start

**Import into an empty profile.** Version 1 does not merge: it creates what the
file describes, and if an account of the same name already exists it adds
transactions to it rather than working out which ones you already have. On a
profile that already has data you will get duplicates.

If you have been trying Monize out and want to start over from Money, the review
step offers **Start fresh**, which runs the same Delete My Data operation as
Settings → Danger Zone before the import begins. It asks you to type a
confirmation word and re-enter your password, and it cannot be undone.

**Work from a copy.** Monize never writes to the file, but a spare copy of three
decades of finances costs nothing.

**Money 97, 98 and 99 files import directly**, with no conversion step,
recurring bills included. So do Money 2000 and 2001 recurring bills, which those
versions keep the same way: the pending next occurrence becomes the bill's next
due date, not a transaction. A scheduled payment Money recorded with no account to
pay from (Money 99 can leave a scheduled loan payment that way) cannot become a
bill and is listed as skipped. An investment account's "Other income" and "Other expenses" arrive as investment
transactions of their own, Other Income and Other Expense; an other expense is
one fee line of its whole amount, which keeps its Expense category. Employee
stock option grants, vesting and expiry are imported too, as records that move
no cash and no shares. A CD, which Money 99 buys by amount, arrives as units worth 1 each.
Money 99 keeps only the latest exchange rate for each currency, so a trade of a
security quoted in another currency, made before that rate's date, is converted
at the market exchange rate for its date instead, and listed so you can check
it. Money 2002 and later can record a rate on the trade itself. When the security
is quoted in the file's base currency that rate is used first, so the price,
commission and total are the ones Money shows. A trade no rate can be found for imports in the account's currency and is
listed for you to correct.

`.mbf` backup archives are also unsupported. Restore the backup in Money first
and import the resulting `.mny`.

## Importing

1. Go to **Import** and choose your `.mny` file. Monize reads it on the server
   and shows a preview -- nothing is written yet.

2. **If the file asks for a password**, type it. Every Money file is encrypted,
   but most are encrypted with a blank password and open without asking; the
   prompt only appears when a real password is set. The password is used once to
   read the file and is never stored. A wrong password says so specifically, so
   you can tell "this needs a password" apart from "that one was wrong".

3. **Review what will be imported.** This step is worth the minute it takes:

   - Every account, with its type, currency, transaction count and the **final
     balance computed from the Money file itself**. Compare a few against Money.
     That same number is what the report reconciles against afterwards.
   - Untick any account you do not want. Closed accounts are included by
     default and stay closed; they still hold history worth keeping.
   - Override an account's currency if Money had it wrong.
   - Counts for payees, categories, tags, securities, prices, rates and bills,
     each shown against the total in the file, so "40 of 500 payees" is visible
     before rather than after.
   - **Scheduled bills** appear as a checkbox list. Money keeps one row per
     occurrence, so a long history holds thousands of them for a handful of real
     bills; Monize detects the live series and pre-ticks those. An unticked bill
     is simply not created.
   - **Notes about this file** collects anything ambiguous -- securities sharing
     a symbol, an action code Money did not document, a repeat interval with no
     exact equivalent. Worth reading; none of it stops the import.

4. **Start the import.** It runs on the server, so you can leave the page and
   come back. A large file takes a few minutes; the progress list shows which
   phase is running.

5. **Check the verification report.** Every account is listed with the balance
   computed from your Money file, the balance it ended up with in Monize, and
   the difference. Investment accounts additionally compare share counts against
   Money's own open tax lots. A green run says every account reconciles; anything
   that does not is listed with the delta so you can look at it directly. The
   report downloads as JSON if you want to keep it.

## Options

| Option | Default | What it does |
|---|---|---|
| Only import payees that are used | on | Money keeps payees long after their last transaction. Leaving this on skips the unused ones |
| Only import categories that are used | on | Money seeds a full category tree whether you use it or not |
| Import closed accounts | on | Closed accounts keep their history and are created closed |
| Import price history | on | Money's own record of what each security was worth, day by day |
| Import exchange rates | on | Historical rates, used only for dates Monize has no rate for |
| Start fresh | off | Removes your existing Monize data before importing. Typed confirmation and password required |

## What is imported

- **Accounts** of every type, with opening balances, currencies, and closed and
  favourite flags. A Money investment account becomes Monize's linked cash and
  brokerage pair, matching how Money itself stores them. Money's watch accounts
  ("Investments to Watch", "Anlagefavoriten" in German Money 2000) are created
  excluded from net worth, and start unticked when they hold nothing, since they track
  quotes rather than money you hold.
- **Transactions**, including splits, reference numbers, memos, and the
  cleared/reconciled status of each. Voided transactions are imported as voided
  rather than dropped.
- **Transfers**, using Money's own record of which two rows are the two sides.
  Nothing is matched by guesswork.
- **Loan and mortgage payments**, with the principal leg wired to the loan
  account as a transfer split. Where the payments make it unambiguous, the loan's
  funding account, payment amount and interest category are filled in too.
  Money's **Pmt Num** arrives in the loan register's Ref. num. column.
- **Securities and investment transactions**: buys, sells, dividends,
  reinvestments and share transfers between accounts. Each trade
  puts exactly one row in exactly one cash register, wherever Money put it: the
  account's own cash side for a trade paid out of it, the paying account for one
  funded from elsewhere, and no row at all for a trade that was one line of a
  larger transaction -- there the purchase appears as an investment line inside
  that transaction's splits.
- **Stock splits**, as the split history on each security's page: its date and
  its ratio. Money's share counts already include them, so no share count
  changes.
- **Fees and categories on investment transactions**
  (`docs/specs/investment-charges.md` section 7.4). A trade's commission becomes
  its one uncategorized fee line. A dividend's, interest payment's or capital
  gain's category becomes the income category of the investment transaction,
  when it is an Income category; the cash row the trade writes carries no
  category. A redemption's interest category (Interest, Tax-Exempt Interest, or
  whatever its interest line in a split payout holds) becomes the income
  category of its accrued interest. Money files every sale, cover and option
  close under Capital Gains by itself; that is not a category you lost, since
  Monize works the gain out from the cost, so those rows are listed apart with
  nothing to correct (`defaultGainCategoryNotHeld`). Any other category on a
  trade has nowhere to go: the row imports without it, with every
  amount unchanged, and the review and the report list it
  (`investmentCategoryNotHeld`). So does an income category that turns out to
  be an Expense category in Monize after the import merges it into one you
  already had. A distribution Money records without an amount stores the gross
  less its commission, the net that arrived.
- **Price history and exchange rates**, both additive -- importing twice, or
  importing on top of prices a quote provider already fetched, converges rather
  than duplicating. Exchange rates are shared by everyone on your Monize server,
  so a rate from your file only fills a date Monize has no rate for; it never
  replaces one already stored, and the import reports how many it added.
- **Scheduled bills** you ticked, created active and set not to post
  automatically, so nothing lands in your accounts without you.
- **Classifications**, as tags. Money's two user-named classifications
  ("Classification 1" and "2", which you may have called *Properties* or
  *Projects*) become Monize tags named `Classification:Item`, for example
  `Properties:20 Spring Apartment`, so they group under the classification in
  the tag picker and reports. Every transaction, split leg and scheduled bill
  that carried the item in Money carries the tag in Monize. Only items a
  transaction actually uses are created; the review step shows how many of the
  file's items that is.
- **Category settings** (plan: `docs/specs/category-tax-groups.md`
  section 10). Each category brings the fields of Money's category dialog:
  - **Group.** Money's category group (`CAT.lConcept`) becomes a Monize
    category group, one per group in use, named in your language. A group with
    the same name that you already have is reused.
  - **Mark as.** Necessary, Discretionary, Regular income and Irregular income
    become the Need, Want, Regular income and Irregular income marks.
  - **Abbreviation**, and Money's **Comment**, which fills the description when
    the category has none.
  - **Tax.** Include on Tax Reports, the tax treatment (Taxable income,
    Deductible expense, or Tax paid for withholding lines such as W-2 and the
    tax groups), and the tax form, line and form copy from the category's tax
    line. A US or Canadian file (Money's US or US+Canada edition) gets named
    forms and lines, written from the public IRS and CRA forms, not Microsoft's
    wording. A tax line stays when Include on Tax Reports is off, as in Money.
  - **Other editions.** A file from another edition (the German one, for
    example) carries tax line numbers Monize cannot read safely, because the
    same number means something else per edition. Those lines import neutrally
    as "Line 574" and so on on one form, "Microsoft Money tax lines", for you to
    rename; the review lists them (`neutralTaxLine`).
  - **Existing categories only fill blanks.** When a category already exists
    (a second import, or one you made with the same name), the import sets a
    field only where yours is empty. It never overwrites a group, mark,
    abbreviation, description or tax setting you have, and it sets the form
    and line together or not at all.
  - **Categories arrive only if used.** Group, mark and tax settings come with
    a category only when the category is imported, and by default (Only import
    categories that are used, `referencedOnlyCategories`) a category nothing
    references is not. Turn that option off to bring the whole tree with its
    settings.
  - **Warnings** the review lists: `categoryMarkDropped` (a mark that does not
    fit the category's type, or an unknown code), `unknownCategoryGroup` (a
    group id outside Money's list), `duplicateCategoryAbbreviation` (the lowest
    handle keeps it), `categoryAbbreviationTooLong` (over 20 characters),
    `categoryTaxLineLimit` (more than 20 tax lines on one category; the first 20
    are kept) and `neutralTaxLine`. Every `TXSRC` link of a category is
    imported as one of its tax lines (issue #3016); `duplicateCategoryTaxLine`,
    raised when only the first was kept, is no longer raised.

## What is not imported (v1)

- **Budgets.** Money's budget tables have no clean equivalent in Monize's.
- **Savings goals.** No equivalent entity.
- **Attachments** embedded in the file.
- **Categories deeper than two levels** are flattened into `Parent:Child` names;
  Monize's category tree is two levels deep.

## Known limitations

**No merge, no de-duplication.** Version 1 targets a fresh profile. Monize
refuses to import a file whose exact bytes it already imported into your account,
and names the earlier import; to import it again, start over and choose to replace
your existing data. A different export of the same Money file (saved again, so its
bytes differ) is not recognised as the same file, and importing it creates the
transactions a second time.

**A failure after the data was saved says so.** If an import fails after its
records were written (a final check, for example), the wizard tells you the records
are in your account and does not offer to try again: importing the same file again
would duplicate them.

**Securities quoted in another currency than their account.** Money records a
trade in the account's currency. Monize stores the trade's price and total in the
security's own currency, converted with the exchange rate your file holds for that
date, and keeps the cash movement in the account's currency. If your file has no
rate for that pair within 45 days before the trade, the trade is imported
unconverted and the report lists it, so you can add the rate and correct the price.

**Foreign-currency cost basis.** Money stores a foreign holding's cost basis
converted to your base currency at the historical rate, not in the security's own
currency. Monize imports what the file says; a holding bought in a currency other
than your base one can therefore show a cost basis that differs from what you
paid in the original currency. The verification report flags these, and the share
counts themselves are unaffected.

**Some Money codes are still unconfirmed.** Money's `act` 5 and 14 (a
reinvestment variant and a cash corporate action) have never appeared in any file
available to this project, and `act` 6, 7, 10, 24, 26 and 30 (Other Income, Other
Expense, Reinvest Interest, short- and long-term capital-gain distributions paid to
cash, and Redeem CD/Bond) are known only by name, so their handling is inferred. Any transaction
mapped through one of these codes carries a note in the report rather than being
silently accepted.

**Securities sharing a symbol.** Money allows two funds with the same ticker.
Monize's symbols are unique per user, so the second gets a suffix (`VOO-2`) and a
note in the report -- never collapsed into the first. A security with no symbol
gets a generated placeholder and is excluded from automatic price updates. A
security you already have is reused only when it is in the same currency. If yours
is in another currency, the file's security is imported beside it with a suffix and
price updates off, yours is left as it was, and the report names both.

**A Money 97-99 investment account with no cash account.** Such an account
records an opening value rather than opening cash: it is the shares' estimated
value, and the same shares arrive as their own rows, so importing it as cash
would count them twice. The cash side opens at zero and the report names the
amount left out (`investmentOpeningValueNotImported`).

## If something goes wrong

Nothing is written unless the whole import succeeds, so a failure leaves your
data as it was and the uploaded file is kept for one more attempt.

| What you see | What it means |
|---|---|
| "That file was written by a version of Microsoft Money that Monize cannot read" | Open it in the free Money Plus Sunset edition, save it, and import the result |
| "That file is not a Microsoft Money file" | Wrong file, or the upload was corrupted |
| "That Money file looks incomplete" | The upload was cut short -- try again |
| "Its contents could not be read" | The file decrypted but its internals are damaged. Open it in Money and save a fresh copy |
| "The import stopped responding" | The server restarted mid-import. Your file is still here: press Try again |
| "The uploaded Money file is no longer available" | Uploaded files are kept 24 hours. Upload it again |
| "An import is already running" | Wait for it to finish -- possibly in another tab |

Two self-hosting failures look like the app is broken and are configuration:

- **The upload is refused as too large (413).** The frontend streams the
  upload to the backend through its own route handler
  (`frontend/src/app/api/v1/import/mny/parse/route.ts`), which refuses a body
  over `MNY_IMPORT_LIMIT_MB` (plus 8MB of multipart framing). The variable must
  be set on the **frontend** as well as the backend. The general `/api` proxy
  refuses any body over 10MB, and the import route is kept out of it for that
  reason (`LARGE_UPLOAD_ROUTES`, `frontend/src/lib/proxy-body-limit.ts`).
- **The server is killed partway through every attempt.** It is running out of
  memory. A Money file is held in memory while it is read, so the backend needs
  roughly twice the file size available. The frontend streams the upload and
  holds no copy of it. See `helm/README.md` for the sizing rules.

## Accuracy, and how to check it

The verification report is the point. Balances are computed from the Money file
by the same rule Monize computes its own, and share counts are compared against
Money's open tax lots -- so a discrepancy shows up as a number rather than as a
suspicion. If an account does not reconcile, the report names it and says by how
much.

For a deeper look, `npm run mny:inspect -- yourfile.mny` prints what the reader
and mappers make of a file -- accounts, balances, holdings, bill candidates, and
every warning -- without importing anything.

## For developers

- `docs/ms-money-data-model.md` -- the `.mny` format reference: tables, codes,
  and the traps that produce plausible-looking wrong answers. Category groups,
  marks and tax lines (`CAT.lConcept`, `lType`, `TXSRC`, `DHD.lcid`) are under
  "Category groups, marks and tax settings".
- `docs/specs/mny-import.md` -- design, architecture decisions and the
  task history.
- `backend/src/import/mny/README.md` -- how the pipeline is layered and what it
  refuses to guess at.

## A Money activity label is not always its raw `TRN.act` code

Money Plus stores some "Redeem CD/Bond" rows as `act = 2` (SELL) with positive `TRN_INV.amtInt`, while older redemptions use `act = 30`. The importer normalizes SELL plus accrued interest to REDEEM, and reads `TRN.amt` by its cash side: proceeds when the cash is a principal-plus-interest split, whose parent is the gross payout, and the gross payout itself when the cash is one plain row; do not gate accrued-interest import on raw `act = 30` alone.
