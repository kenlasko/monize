# Microsoft Money Data Model

Reference for the `.mny` file format. A `.mny` file is a Jet 4 database in a
Money-specific variant ("MSISAM"), so the tables below are ordinary Access
tables once the file is decrypted.

None of this is official documentation. It is reverse-engineered, and the parts
that were never observed say so.

> **Provenance.** The original of this document is
> `poc/import-from-dotmny:migration/ms-money-data-model.md` -- a path in that
> branch's tree, not in this one -- from PR #192 by
> **marksimpson**, derived from analysis of a real 30-year Money file. That
> analysis is the foundation of Monize's `.mny` importer and the single most
> valuable thing the proof of concept produced.
>
> This version carries corrections found while building the native importer.
> Where the two disagree, the disagreement is called out inline with a
> **Correction** note and the evidence for it, because the original is still in
> circulation and someone reading both should be able to see which claim won and
> why. Design rationale lives in `docs/specs/mny-import.md`; the code that
> implements all of this is `backend/src/import/mny/`, whose `README.md` lists
> the traps in the order you will hit them.

## Dates

`mdb-reader` decodes Jet datetimes natively, from an absolute epoch. Dates
arrive as JavaScript `Date` objects and need no parsing.

> **Correction.** The original describes dates as `MM/DD/YY HH:MM:SS` strings
> with a null sentinel of day `00` and a 70-year pivot for the two-digit year.
> That is what `mdb-export` prints, not what the file holds -- the pivot logic
> is an artefact of the CSV round-trip, and reproducing it would misdate every
> pre-1970 transaction.
>
> The real "no date" sentinel is **year 10000** (`+010000-02-28`). It is common:
> 1,320 of the 2,292 date values in `money2002.mny` are it. Jet's own zero date
> (1899-12-30) also appears. Monize normalises anything outside 1900–2199 to
> null (`model/mny-values.ts`, `toDate`).

## Key tables

| Table | Purpose |
|-------|---------|
| `DHD` | File defaults -- one row, holds the base currency |
| `ACCT` | Accounts (bank, investment, loan, etc.) |
| `PAY` | Payees |
| `CAT` | Categories (hierarchical) |
| `CRNC` | Currencies |
| `CRNC_EXCHG` | Exchange rate history |
| `SEC` | Securities (stocks, funds, and currency pseudo-securities) |
| `SEC_SPLIT` | Stock splits |
| `SP` | Security price history |
| `TRN` | All transactions, cash and investment alike |
| `TRN_INV` | Investment detail for a `TRN` row (quantity, price, commission) |
| `TRN_SPLIT` | Split transaction children |
| `TRN_XFER` | Transfer pairs |
| `LOT` | Tax lots -- Money's authoritative record of share ownership |
| `BILL` | Scheduled transaction instances |

Not every table exists in every Money version. `BILL` is absent from Money 2000
and 2001 entirely, which is what crash-looped the proof of concept. Those
versions keep a scheduled series as Money 97-99 do: a `TRN` recurrence template
(`frq != -1`) whose `htrnSrc` names one pending instance, a `frq = -1` row dated
at the next due date that is not in Money's register or its balance. The
instance's `grftt` is not the Money Plus layout (0x9800 on a German Money 2000
file, against 0x8800 on its template), so it is identified by the link. Monize reads every
table through `getTableOrNull` and every column through a spec with a declared
default, so an absent table yields zero rows and an absent column yields the
default -- both reported rather than thrown (`tables/table-reader.ts`).

## Table relationships

```
TRN (htrn) ──1:0..1──> TRN_INV (htrn)
TRN (htrn) ──1:0..*──> TRN_SPLIT (htrn)         child TRN row
TRN (htrn) ──1:0..*──> TRN_XFER (htrnFrom)      from side
TRN (htrn) ──1:0..*──> TRN_XFER (htrnLink)      to side
TRN (hacct) ──────────> ACCT (hacct)
TRN (hsec)  ──────────> SEC (hsec)
TRN (lHpay | hpay) ───> PAY (hpay)              column renamed in Money Plus
TRN (hcat)  ──────────> CAT (hcat)
TRN (hbillHead) ──────> BILL (hbillHead)        series this instance belongs to
LOT (htrnBuy)  ───────> TRN (htrn)
LOT (htrnSell) ───────> TRN (htrn)
LOT (hacct) ──────────> ACCT (hacct)
LOT (hsec)  ──────────> SEC (hsec)
CAT (hcatParent) ─────> CAT (hcat)              self-referencing
BILL (lHtrn) ─────────> TRN (htrn)              template transaction
SP (hsec)  ───────────> SEC (hsec)
SP (hss)   ───────────> SEC_SPLIT (hss)         the only route to a split's security
CRNC_EXCHG (hcrncFrom) > CRNC (hcrnc)
CRNC_EXCHG (hcrncTo)  ─> CRNC (hcrnc)
DHD (hcrncDef) ───────> CRNC (hcrnc)            the file's base currency
ACCT (hacctRel) ──────> ACCT (hacct)            investment/cash pairs
```

Not every investment-related `TRN` row has a `TRN_INV` row. Cash dividends and
interest (`act` 3 and 4) and cash corporate actions (`act` 14) exist only in
`TRN`. **Drive an investment importer from `TRN`, never from `TRN_INV`** --
iterating `TRN_INV` drops every dividend, which is exactly what the proof of
concept did.

### `TRN.hpay` is `TRN.lHpay` in Money Plus

A file has exactly one of the two columns. Reading only `hpay` drops every payee
on a Money 2001 or 2002 file; reading only `lHpay` drops them on a Money Plus
file. Monize's reader takes a list of column aliases, newest first.

## DHD (file defaults)

| Field | Description |
|-------|-------------|
| `hcrncDef` | FK to `CRNC` -- **the file's base currency** |
| `hcrncCur` | Display currency. Null in every file examined |
| `lcid` | Windows locale id. It also chooses the tax-line catalogue (see TXSRC): 1033 US, 4105 US and Canada, anything else none |

> **Addition.** The original has no `DHD` section. The base currency has to come
> from here: hardcoding a fallback is what left the proof of concept importing a
> British file as NZD.

## PAY (payees)

| Field | Description |
|-------|-------------|
| `hpay` | Primary key |
| `szFull` | Payee name |
| `fHidden` | Hidden flag |
| `szAls` | Abbreviation (the payee dialog's short name); imported as one of the payee's abbreviations |

Money keeps degenerate rows -- `#`, `*`, names that are empty once trimmed --
which are internal placeholders and never real payees.

## CAT (categories, and classification items)

| Field | Description |
|-------|-------------|
| `hcat` | Primary key |
| `hct` | Which tree the row belongs to: `CT.hct`. 0 is the category tree; see CT below |
| `szFull` | Category name |
| `hcatParent` | FK to parent category (null for the two roots, and for a classification's top-level items) |
| `nLevel` | Depth (0 = root, and 0 for a classification's top-level items) |
| `lType` | Income/expense classification, and the category's Mark as -- see below |
| `lConcept` | Category group id -- see "Category groups, marks and tax settings" below |
| `fTax` | Include on Tax Reports. Its tax line, if any, lives in `TXSRC` and survives with it off |
| `szAls` | Abbreviation (the dialog's short name) |
| `mComment` | Comment |

Sort by `nLevel` ascending when inserting, so parents exist before children.

Every tree descends from one of two roots: `INCOME` (`hcat` 130) and `EXPENSE`
(`hcat` 131), the only rows with `nLevel` 0 and a null `hcatParent`. The handles
hold in every file measured whatever its language (`INGRESOS`/`GASTOS` in
Spanish Money 99, `EINNAHMEN`/`AUSGABEN` in German Money 2000).

Money's own investment income categories have fixed handles too, in every file
measured: 132 Investment Income, and under it 133 Dividends, 134 Interest, 135
Capital Gains and 136 Tax-Exempt Interest. A user can still file interest under
one of their own (`Zins`, 256, in the German file). Money files an ordinary
sale, short cover or option close under 135 itself, and its own export says so
where the edit form shows none (issue #3353, `sample-moneyplus-regression.mny`);
a CD redemption has 134 on the trade and again on the interest leg of its split.

> **Addition.** `lType` is missing from the original: `{2, 3}` income, `{0, 1}`
> expense, `-1` for the two roots themselves. Cross-tabbed against root ancestry
> over 349 categories in three Money vintages, there is no crossover, but a
> German Money 2000 file (issue #2975) has two exceptions among Money's own
> seeded categories: `Zins` under `EINNAHMEN` with `-1`, and `Versicherung`
> (insurance) under `AUSGABEN` with `3`. The roots are named in the file's
> language. So the root a category hangs from decides its side, and which root
> is income is decided by a vote of the typed categories under each, with the
> localised root names (`INCOME`, `INGRESOS`, `EINNAHMEN`), then the handles
> 130 and 131, for a root the vote leaves open. Two roots put on the same side
> are settled by their handles (`incomeByRoot` in
> `backend/src/import/mny/map/map-reference.ts`).

> **Addition.** `hct` is missing from the original too, and it is what keeps a
> classification's items out of the category tree. Only `hct = 0` rows are
> categories; filter on it before anything else (`isClassificationItem`). The
> two-roots rule above holds for `hct = 0` only: a classification's top-level
> item is also `nLevel` 0 with a null parent (`hcat` 552, "20 Spring Apartment",
> `hct` 1, `lType` -1 in the maintainer's file).

### Category groups, marks and tax settings

Measured on four files: the maintainer's Money Plus file (`DHD.lcid` 4105,
330 `CAT` rows, 72 `TXSRC` rows), Money's own `sample.mny` (1033) and the German
Money 2000 files from issue #2975 (3079, 137 `CAT` rows, 41 `TXSRC` rows). The
plan that records the measurements is `docs/specs/category-tax-groups.md`
section 10; the code is `backend/src/import/mny/model/money-category-groups.ts`,
`money-tax-lines.ts` and `map/map-category-attributes.ts`.

**`CAT.lConcept` is the category group id**, from a fixed built-in list. Expense
groups are 0-37; income groups are 32768 and up; -1 and -2 mean no group. Every
value in all files measured falls in the list, and the ids are the same in the
German file: only the names are translated.

**The group names are not in the file.** They are a string table in Money's
`obres.dll`: a run of records, each a u32 little-endian length (the four header
bytes included) and latin-1 text `Name*a*b*c`, starting at "Medical/Dental
Expenses". Record *i* is expense id *i* for 0-37 (blank at 5, 16 and 23). Income
id 32768+*k* is record 38+*k* for *k* of 0-2 and record 39+*k* for *k* of 4 and
above, because one record (Mid-Term or Long-Term Cap Gains) has no id of its
own. The middle number `b` is the group's default Mark as, in `lType` codes.
Records past Tax-Exempt Income are not used: no measured file has an id for
them, and the index arithmetic is only evidence up to the last id seen (32782).
Money's own `money2002.mny` is the only file that uses 32771, so that name is
the best reading rather than a measured one.

**`CAT.lType` is Mark as.** 0 Necessary, 1 Discretionary, 2 Regular income,
3 Irregular income, -1 the two roots. No measured file has a mark that
conflicts with its income or expense root, apart from the German exceptions
described above.

**`TXSRC` carries a category's tax line.**

| Field | Description |
|-------|-------------|
| `srct` | Source type. 1 is a category's tax line; 3 rows name neither a category nor an account and are ignored (nine of them in `money2008.mny` and `money2001.mny`) |
| `lHsrc` | For `srct` 1, the category's `hcat` |
| `txn` | The tax-line refnum, edition specific |
| `txcpy` | The form copy; 1 is the default copy |

All 72 and 41 rows in the maintainer's and the German files resolve to a
category. A category with more than one `TXSRC` row keeps the lowest `htxsrc`.
A line can exist with `fTax` off: 7 categories in the maintainer's file and all
41 in the German file are linked and unticked, and Monize keeps the line and
treatment rather than dropping them.

**`DHD.lcid` chooses the catalogue, because `txn` means different things per
edition.** US Money uses TXF refnums 256-685 (`tax.tbl`, 428 refs); Canadian
lines are 701-795 (`taxCDN.tbl`, 89 refs). The German edition reuses numbers
from the US range with other meanings: 574 is capital income in German but
Form 4835 "CCC loans" in US; 607 is salary in German but "Med savings contrib"
in US. So the importer reads a refnum only through the catalogue for the file's
locale:

| `lcid` | Catalogue |
|--------|-----------|
| 1033 (en-US) | US |
| 4105 (en-CA) | US and CA: Money Plus ships both and the maintainer's file uses both |
| any other (3079 de-AT, 3082 es, 2057 en-GB, ...) | none; the lines import neutral (CT-8) |

The German file's `fTax` is false on every row although 41 lines are linked,
which is why the importer treats the line, not the flag, as the evidence that a
category has a tax meaning.

The catalogues are static TypeScript tables of refnum, form, line number, line
name and sign (`money-tax-lines.ts`), generated once from the Money Plus
install's `WebCache/tax.tbl` and `taxCDN.tbl`. Only refnum, form and line number
are Money's facts: the line names are Monize's own wording, written from the
public IRS and CRA forms (decision Q4 of the plan), not Microsoft's text.
A US form takes its `tax.tbl` header name; Canadian headers name T1 sections,
so every Canadian line goes on one form, "T1 General". The table carries
1998's three-digit T1 line numbers (`1998:T1:104`); Monize writes the current
five-digit number (`10400`) and keeps Money's own in `external_ref`. A file with no catalogue gets one form, "Microsoft Money tax lines", and
a "Line <txn>" per distinct refnum (`external_ref` `MNY:<lcid>:<txn>`).

## CT (category types: the category tree plus each classification)

| Field | Description |
|-------|-------------|
| `hct` | Primary key; `CAT.hct` points here. 0 is the ordinary category tree ("Category") |
| `szFull` | The name the user gave the classification, e.g. "Properties" |
| `ctid` | Classification slot; 1 and 2 are Money's "Classification 1" and "Classification 2" |

Money offers two user-named classifications, a second and third way to label a
transaction beside its category. Each is one `CT` row, and its items live in
`CAT` with that `hct`, nesting through `hcatParent` like categories. Every file
seen has the `hct = 0` row; a file whose user never created a classification has
nothing else (all five fixtures), and the maintainer's file has one, `hct` 1
"Properties" with a single item.

A transaction names its item in `TRN.lHcls1` (classification 1) and `lHcls2`
(classification 2), `-1` for none; `lHclsKak` is always `-1` in every file seen
and is not read. Split children carry their own slots, and in the maintainer's
file a classified split parent's legs carry the same item as the parent (67 rows
across top-level postings, split legs and recurrence templates, none on an
investment row). Monize has no second axis of categorisation, so the importer
writes each item as a tag named `<classification>:<item path>`
(`map/map-classifications.ts`), which the `key:value` tag convention groups
under the classification.

## CRNC (currencies)

| Field | Description |
|-------|-------------|
| `hcrnc` | Primary key |
| `szIsoCode` | ISO 4217 code (`GBP`, `USD`, ...) |
| `szName` | Currency name |
| `szSymbol` | Quote symbol, always shaped `/GBPUS` |
| `fHidden` | Hidden flag. **Absent before Money Plus** |

## CRNC_EXCHG (exchange rates)

| Field | Description |
|-------|-------------|
| `hcrncFrom` | FK to `CRNC` -- source currency |
| `hcrncTo` | FK to `CRNC` -- target currency |
| `dt` | Rate date |
| `rate` | Exchange rate |
| `fHist` | Historical flag |

## ACCT (accounts)

| Field | Description |
|-------|-------------|
| `hacct` | Primary key |
| `szFull` | Account name |
| `at` | Account type (below) |
| `hcrnc` | FK to `CRNC` |
| `amtOpen` | Opening balance |
| `amtLimit` | Credit limit |
| `dtOpen` / `dtClose` | Opened / closed dates |
| `fClosed` | Closed flag |
| `fFavorite` | Favourite flag |
| `fWatch` | Watch-account flag ("Investments to Watch") -- imported as excluded from net worth. False on every row of a German Money 2000 file, whose watch account (`Anlagefavoriten`) is then recognised as the file's first account (the lowest `hacct`, which every watch account measured holds, since Money creates it with the file), and only when that account is an open investment account with no companion and nothing in it (`backend/src/import/mny/tables/watch-accounts.ts`). Money 97-99 has no `fWatch` column, and no account of theirs is recognised |
| `hacctRel` | Linked account, meaningful for `at = 5` |
| `mComment` | Free-text comment |

**Tax-deferred and retirement settings: present, never set, not imported.**
Every edition measured (Money 99, the German Money 2000 file from #2975, Money
2001, 2002 and 2008, and the CD-redemption sample) has two candidate columns on
`ACCT`, `fTaxRel` and `fRetirement` (Money 2001 onwards also has `fTaxExport`,
true on most rows, which is the tax-export inclusion, not a tax status). Both
are false on every row of every committed fixture, including the investment
accounts, so which of them is Money's "tax-deferred" account setting cannot be
told from the files. The import leaves Monize's `accounts.is_tax_advantaged`
(issue #3002, `docs/specs/category-tax-groups.md` CT-7) at false, and the
reader flags the account in the account form after the import. Ticking the
setting on a test account in Money and reading which column changes would
settle the mapping.

### Account types (`at`)

| at | Meaning | Monize type |
|----|---------|-------------|
| 0 | Bank (chequing/savings) | CHEQUING |
| 1 | Credit card | CREDIT_CARD |
| 2 | Cash | CASH |
| 3 | Asset | ASSET |
| 4 | Loan | LOAN |
| 5 | Investment | INVESTMENT (paired) |
| 6 | Mortgage | MORTGAGE |

Only `at` 0 and 5 appear in the committed fixtures; the rest are carried from
the original and are marked unconfirmed in `model/mny-model.ts`. An `at` value
outside this table is skipped with a counted warning, never guessed at.

### Investment account pairs

An investment account (`at = 5`) points at its cash sleeve through `hacctRel`.
This maps exactly onto Monize's linked INVESTMENT_CASH + INVESTMENT_BROKERAGE
pair. Not every investment account has one.

> **Correction.** A `z ` prefix on an account name is *not* a Money closure
> signal -- it is one user's personal naming convention, and treating it as one
> closes accounts that are open. Only `fClosed` marks an account closed.

## TRN (all transactions)

| Field | Description |
|-------|-------------|
| `htrn` | Primary key |
| `hacct` | Account FK |
| `hacctLink` | Linked account, for some transfers |
| `hsec` | Security FK -- **its presence is what makes a row an investment row** |
| `dt` | Transaction date |
| `amt` | Cash amount, signed (negative = cash leaving the account) |
| `act` | Action type (below) |
| `hcat` | Category FK |
| `lHpay` / `hpay` | Payee FK |
| `mMemo` | Memo |
| `szId` | Reference, behind a one-digit kind marker (below) |
| `cs` | Cleared status: 0 unreconciled, 1 cleared, 2 reconciled |
| `frq` | `-1` for a real posting; anything else is a scheduler artefact |
| `grftt` | Bit flags (below) |
| `hbillHead` | Bill series this row was posted for. **Absent in Money 2001** |
| `dRateToBase` | Exchange rate recorded on this row: base currency for one unit of the account's (below). **Absent before Money 2002** |
| `amtBase` | `amt` in the base currency at that rate. Not imported: on one row of the regression file it is another row's figure |

An investment row is identified by carrying a security, not by its action code:
`act = 0` is BUY and is indistinguishable from a plain payment by `act` alone.

> **Correction.** The original gives `szId` as the reference number outright. It
> is the reference behind a leading digit naming its kind, and importing the
> string whole puts `1Debit` and `0           2` in the register.
>
> - `1` prefixes free text -- Debit, ATM, Telebank, PC Banking, EComm. 2,209
>   rows in the maintainer's file, not one of them numeric.
> - `0` prefixes a number right-aligned in twelve characters, so the value is
>   always thirteen characters long. 1,060 rows, every one numeric.
>
> A `0` number in a loan or mortgage account is Money's **payment number**: 657
> of the 1,060 sit in debt accounts counting up the payment schedule, all 461 in
> Money Plus's own `sample.mny` are the Home Loan payment numbers, and the bank
> side of the transfer carries none of them in any of 642 cases.
>
> Both shapes are matched strictly and anything else is passed through, so a
> cheque number typed as `1042` stays `1042` rather than becoming the text `042`
> behind a kind digit (`model/mny-model.ts`, `decodeReference`).

> **Correction to the correction.** Those numbers were dropped for four phases,
> on the added premise that Money's loan register has no column to show one in.
> It does -- it is called **Pmt Num** -- so the Ref. num. field was empty on
> every row of every loan and mortgage account until issue #1174, reported by a
> user reading that column. Every measurement above was right; only the sentence
> inferred from them was wrong, which is what a per-loan payment counter looks
> like either way. `decodeReference` no longer takes `grftt` at all: the account
> a row sits in does not change what `szId` decodes to.

Neither reading of `szId` was ever checkable against the corpus -- no committed
fixture carries a single non-null value of it. Both the packed shapes and the
debt-account rule came from files that cannot be committed, and a claim about
what Money *displays* cannot be measured from the file at all. Where the code
has to assume something about Money's UI, say so in the comment and expect a
user to be the one who settles it.

### `TRN.dRateToBase`: the trade's own exchange rate

`TRN.amt`, `TRN_INV.dPrice` and `TRN_INV.amtCmn` are all in the **account's**
currency, whatever the security is quoted in. `dRateToBase` gives the security's
figures. In `sample-moneyplus-regression.mny` (base currency BRL), CD-01 is a BRL
security bought in a USD account: `amt` 10,100.31, `dPrice` 1, `amtCmn` 5.31 and
`dRateToBase` 5, so 50,501.55 BRL at 5.00 with 26.55 commission (issue #3352).

Money's own investment report does not use it. The report converts every row at
the file's current rate: it showed CD-01 at 5.00 while `CRNC_EXCHG` held 5, and
shows 51,208.57 BRL at 5.07 now that it holds 5.07, the row itself unchanged. So
a report's converted figure is no evidence of the rate a trade was made at.

- It is a rate to the **base** currency, so it converts a trade only when the
  security is quoted in the base currency. A foreign security in a
  base-currency account, or a security in a third currency, has no rate of its
  own anywhere in the file.
- Null or 0 means none was recorded. Of the 20 BRL trades with money in that
  file's USD account 15 carry it. The other five are the CD's interest, other
  income, other expense and reinvestment rows (CD-02 to CD-05) and the option
  side of an exercise.
- The file's one BRL/USD rate in `CRNC_EXCHG` is dated after every trade, so
  Monize cannot use it for those five (INV-FX-001). It reads the rates recorded
  on the same account's trades as dated observations of the pair instead, and
  takes the newest on or before the date.
- The report shows a price from `dPrice` rounded to two places first (an
  exercise's 2.323 USD shows as 11.76 BRL at 5.07, not 11.78), and a bond's in
  percent of par (`dPrice` 0.1 shows as 50.70). `qty` times `dPrice` does not always
  give `amt`: CD-09 redeems 223.03 units at 1 with 2.01 commission for 215.41.
  Both figures are Money's, so both are converted. V2-BD05 is the same shape: on a
  renewed CD the units times the price less the commission come to the cash,
  interest included, while `amt` leaves the interest (`amtInt`) out.

### The `act` field

The original's table is reproduced in the **Correction** below; this one is what
the files measure, read off `LOT` (which transaction opened and closed each tax
lot) and `TRN_XFER` (whether Money records a cash counterpart at all).

| act | Meaning | `TRN_INV` row? | Cash counterpart? | Monize action |
|-----|---------|:--------------:|:-----------------:|---------------|
| 0 | Buy, Money 2001-era | yes | — | BUY |
| 1 | Buy | yes | 2,015 of 2,029 | BUY |
| 2 | Sell | yes | 165 of 180 | SELL |
| 3 | Cash dividend | **no** | 1,090 of 1,090 | DIVIDEND, amount from `TRN.amt` |
| 4 | Interest paid to cash | **no** | — | INTEREST, amount from `TRN.amt` |
| 5 | Reinvest (variant) | yes | — | REINVEST + warning |
| 6 | Other Income | ? | — | MISC_INCOME + warning, amount from `TRN.amt` |
| 7 | Other Expense | ? | — | MISC_EXPENSE + warning, amount from `TRN.amt` |
| 8 | Return of Capital | **no** | 6 of 6 | RETURN_OF_CAPITAL, amount from `TRN.amt` |
| 9 | Reinvested distribution | yes | **0 of 1,020** | REINVEST |
| 10 | Reinvest Interest | ? | — | REINVEST_INTEREST + warning |
| 12 | Add Shares: units credited to a plan account | yes | **0 of 92** | ADD_SHARES, priced at `TRN.amt` / `qty`; unpriced when `amt` is 0 |
| 13 | Remove shares / close lots | yes | — | REMOVE_SHARES |
| 14 | Cash corporate action | **no** | — | CAPITAL_GAIN + warning |
| 15 | Add shares / open lots | yes | — | ADD_SHARES, or TRANSFER_IN when paired |
| 16 | Remove shares / close lots | yes | — | REMOVE_SHARES, or TRANSFER_OUT when paired |
| 24 | S-Term Cap Gains Dist, paid to cash | ? | — | CAPITAL_GAIN_SHORT + warning |
| 25 | Mid-Term Cap Gains Dist, paid to cash | **no** | 2 of 2 | CAPITAL_GAIN_MEDIUM, amount from `TRN.amt` |
| 26 | L-Term Cap Gains Dist, paid to cash | ? | — | CAPITAL_GAIN_LONG + warning |
| 27 | Reinvest S-Term CG Dist | yes | **0 of 7** | REINVEST_CAPITAL_GAIN_SHORT |
| 28 | Reinvest Mid-Term CG Dist | yes | **0 of 2** | REINVEST_CAPITAL_GAIN_MEDIUM |
| 29 | Reinvest L-Term CG Dist | yes | **0 of 4** | REINVEST_CAPITAL_GAIN_LONG |
| 30 | Redeem CD/Bond | ? | — | REDEEM + warning; proceeds from `TRN.amt` less `TRN_INV.amtInt`, which becomes a linked INTEREST row |
| 32 / 33 | Share transfer in / out | yes | — | TRANSFER_IN / TRANSFER_OUT |
| -1 | Regular non-investment transaction | no | — | — |

`act` 5 and 14 have never been observed in any available file; 12 has been
observed, and issue #1149 supplies Money's own name for it ("Add Shares"). It
maps to ADD_SHARES with no warning, and its price keeps the stated value as cost
basis (see "`act` 12 credits units that no cash pays for" below).
The `act` 10 / 24 / 26 / 27 / 29 / 30 family was named by issue #1149's reporter
against Money's own register (the labels match Money's QIF vocabulary --
`ReinvInt`, `CGShort`, `CGLong`, `ReinvSh`, `ReinvLg`). Issue #2962 measured
`act` 27 and 29 on a Money Plus file: they are stored exactly as the `act` 9
reinvestment is (`grftt` 16, `TRN.amt` negative, a `TRN_INV` row with a nonzero
`qty` and `dPrice`, no `TRN_XFER` link), every holding and balance they touched
imported equal to Money's, and they left `MNY_UNCONFIRMED_ACTIONS`. No file
measured here carries 10, 24, 26 or 30, so their `TRN_INV` shape is still marked
`?` above. Nor does one carry 7, which issue #3297's reporter named against
Money's register in a Money Plus file with 778 of them; Money 2000's Other
Expense is 13. Nor does one carry 6: the money-redux importer's notes
(<https://github.com/seud0nym/money-redux>, its Money notes under "Investments")
name it Other Income from a Money Plus file where every activity was entered
once under its own name, storing a negative `TRN.amt` and moving no shares, and
found one on a second, real file (issue #3323). The same notes agree on 7.

Codes 5, 6, 7, 10, 14, 24, 26 and 30 are listed in `MNY_UNCONFIRMED_ACTIONS`, so
every transaction mapped through them carries a warning rather than a silent
mapping. Code 8 is not one of them: `sample-moneyplus-regression.mny` has six,
which Money's own register names Return of Capital. Each has a negative
`TRN.amt`, no `TRN_INV` row and one `TRN_XFER` cash row, in the brokerage's cash
or in another account. Nor are 25 and 28, which the same file and register name
Mid-Term Cap Gains Dist and Reinvest Mid-Term CG Dist, two rows each: 25 is
stored as 8 is, 28 as the `act` 27 and 29 reinvestments are.

`act` 4 is the code that graduated: its cash-only shape was measured on both
Money Plus files, issue #1149 named it (Money's "Interest" activity, `IntInc` in
QIF), and it now maps to INTEREST -- it imported as DIVIDEND while the name was
unknown, which misfiled it for tax purposes. `act` 17, 18 and 20 open and close
no lot and were skipped until issue #3166 named them: an employee stock option's
grant, vest and expiry, which import as OPTION_GRANT, OPTION_VEST and
OPTION_EXPIRE and move no cash and no shares. The option and short-sale codes
this table leaves out are in `backend/src/import/mny/model/mny-actions.ts`.

Money's register displays these cash distributions positive while `TRN.amt`
stores them with the file-side sign convention (the one that stores a BUY
positive), so the raw amounts on flagged preview rows can read negative. The
mapper discards the sign and takes direction from the action.

> **Correction.** The original gives `0` Buy, `1` Sell, `3` Reinvest and `5`
> Reinvest (variant). `LOT` disagrees at the first two: `act` 1 opens 3,520 lots
> in a real Money Plus file and closes none, and `act` 2 is the sale. Read that
> way, every purchase imported as a sale, no cash ever left a brokerage sleeve,
> and holdings replayed negative. `act` 3 has no `TRN_INV` row, which is a
> dividend rather than a reinvestment; `act` 9 is the reinvestment.

#### `act` 12 credits units that no cash pays for

It opens lots and carries a value and a quantity, so it looks exactly like a
buy -- and mapping it as one overdrew a cash sleeve by $18,457.22 against
Money's own $91.00. What separates it is the cash counterpart: `act` 1 pairs
with a cash row through `TRN_XFER` 2,015 times in 2,029 and `act` 3 does 1,090
times in 1,090, while `act` 12 does so **zero** times in 92 -- exactly like the
`act` 9 reinvestments. 82 of those 92 rows sit in one RRSP whose `ACCT` row has
`fEmpMatch` set, which is what the units appear to be: an employer's side of a
plan contribution, credited without passing through the member's cash.

Money's own name for the code is "Add Shares" (issue #1149), and ADD_SHARES is
the Monize action that matches: a position, no cash leg, no income. The row's
`TRN.amt` is the cost of the units, so the importer prices the row at
`|amt| / qty` and Monize keeps that as cost basis (issue #2966, on the basis
rule of `docs/specs/add-shares-cost-basis.md`). A zero `amt` -- Money
also uses Add Shares for zero-quantity account true-ups and sub-account
transfers, which carry a zero `dPrice` and a memo -- leaves the row unpriced,
so its basis is unknown rather than invented. The code is no longer in
`MNY_UNCONFIRMED_ACTIONS`: the effect is measured and the name is known.
Until issue #2966 it imported as REINVEST to keep the basis, which counted the
value as reinvested dividend income; rows imported that way are not rewritten.

#### `act` 16 closes lots; it is not a sale

The name suggests shares arriving. The `LOT` table proves the opposite: `act` 16
appears as `htrnSell`. A share transfer between accounts is recorded as `act` 16
on the source (closing lots) and `act` 15 on the destination (opening them with
cost basis). Mapping 16 to SELL closes lots against a fabricated price and
corrupts average cost, which is one of the four causes of the "investment
accounts are a mess" report on PR #192.

The two sides carry no link column. They pair implicitly on date, security and
quantity; an unpaired row stays ADD_SHARES or REMOVE_SHARES, which is correct
and common -- shares transferred in from a broker is simply how a portfolio
starts, and `money2002.mny` alone has 60 such rows.

#### Quantity is always positive

`TRN_INV.qty` is stored positive whatever the action. Direction comes only from
`act`. `TRN.amt` is signed but is no better a signal: a dividend reinvestment
(`act` 3 or 5) also has a negative `amt`, being cash spent on shares, and would
read as a sale.

> **Refinement.** Magnitude comes from `TRN.amt`, not from `qty * price +
> commission`. Money's own cash figure already includes commission and accrued
> interest, so recomputing it disagrees with what Money displays by exactly
> those amounts. Take the magnitude from `amt` and the sign from the action.

### The `grftt` bit field

Measured against a real Money Plus file (53,079 `TRN` rows over 56 accounts) by
cross-tabbing each bit against facts the file already settles: which account a
row sits in, whether it appears in `TRN_SPLIT` or `TRN_XFER`, whether it carries
`hsec`, what its memo says.

| Mask | Meaning | What fixes it |
|------|---------|---------------|
| `0x2`, `0x4` | Transfer side | 100% of rows carrying either appear in `TRN_XFER` |
| `0x10` | Investment row | 100% carry `hsec` |
| `0x20` | Split parent | 100% appear as `TRN_SPLIT.htrnParent` |
| `0x40` | Split child | 100% appear as `TRN_SPLIT.htrn` |
| `0x80` | Row is in a loan or mortgage account | 1,239 rows, every one of them in a debt account, and every row in those accounts has it |
| `0x100` | Voided | 31 rows, all `cs = 2`, half zero-amount, memos naming a cancelled or never-presented cheque |
| `0x4000` | Loan-payment template | 50 rows, exactly the ten account-less `ps = 5` split parents plus their legs and those legs' `TRN_XFER` counterparts -- set equality both ways, one family per debt account. Cash rows only: Money 2000 sets the same bit on both trade rows of a short position moved between accounts (`act` 27 / 28), which are real postings its lots hold |
| `0x20000`, `0x40000` | A scheduled instance Money never posted | 67 rows, none reconciled where the file is 74% reconciled, all inside one eleven-month window, all also carrying `0x200000`; excluding them lands four accounts on Money's own balances, and the register does not show them |
| `0x200000` | Member of a scheduled series | 4,653 of 4,692 are `frq != -1` templates, and no template lacks it |

`0x8000` and `0x80000` do not occur in the file at all.

### Loan-payment templates

Money stores the *next* scheduled payment for each loan or mortgage as a
transaction family the register never shows: a split parent with **no `hacct`
at all**, its principal and interest legs, and each transfer leg's counterpart
sitting in the loan account with a real account and a real date. Its amount
mirrors the loan's current payment, so it reads exactly like a genuine posting.

`BILL.lHtrn` does **not** reference these, so the bill-template filter misses
them. Only the parent is self-evidently unusable (no account); the counterparts
are not, and importing them adds principal that no payment funded -- $9,902.63
across seven of the maintainer's debt accounts. `grftt & 0x4000` is what
identifies the whole family, and it is the only reliable handle on it.

> **Correction.** The original reference had `0x80` as "voided" and `0x8000` as
> "auto-entered". Both are wrong, and the first one is expensive: `0x80` is the
> bit *every loan and mortgage payment* carries, so every loan payment imported
> with status VOID. Monize's balance logic then excluded them, and each loan and
> mortgage sat frozen at its opening balance with a full register above it.
> 1,084 of the file's 33,734 transactions imported voided; the real number is 31.
>
> The general lesson: an unconfirmed constant that maps *silently* -- as opposed
> to `mapAccountType` and friends, which return null and warn -- has to be
> checked against a real file before it is trusted. A wrong bit mask produces no
> warning, no skipped row and no error; it just quietly means something else.

### Phantom transactions

`TRN` holds rows that are not postings and must not be imported:

1. **Scheduler artefacts** (`frq != -1`).
2. **Bill template transactions**, referenced by `BILL.lHtrn`. Templates, not
   postings.
3. **Split children**, referenced by `TRN_SPLIT.htrn`. Their amounts belong to
   the parent; importing them standalone double-counts.
4. **Dangling transfer sides** -- a `TRN_XFER` reference to a `htrn` that is not
   in the file at all.

> **Correction, and the most costly one.** The original also excludes
> scheduler-posted rows (which it read as `grftt & 0x8000`) and voided rows
> (which it read as `grftt & 0x80`). Both are wrong.
>
> *Scheduler-posted rows are real postings.* Money's scheduler posts loan
> payments, so excluding them deletes the loan side of every mortgage payment --
> which is why loans imported with zero transactions in the proof of concept.
> The phantom rule is `frq != -1` and nothing else.
>
> *Voided rows are real rows.* They should be imported with a VOID status, which
> Monize's balance logic already excludes from totals. Dropping them loses the
> record that the transaction existed at all. The void bit is `0x100`; `0x80`
> marks a debt-account row and voids nothing (see the `grftt` table above).
>
> **A counterpart in an account the user chose not to import is not orphaned
> either.** It keeps its row as a plain transaction with a warning: dropping it
> would silently remove real money from an account that *was* imported.

## TRN_INV (investment detail)

| Field | Description |
|-------|-------------|
| `htrn` | FK to `TRN`, and the primary key |
| `dPrice` | Price per unit |
| `qty` | Quantity, always positive |
| `amtCmn` | Commission |
| `amtInt` | Accrued interest. On `act` 30 it is taken out of the gross `TRN.amt`; Money Plus can also store it on an `act` 2 row, where `TRN.amt` is proceeds if the paired cash row is a split leg (a CD redemption) and the gross payout if it is a plain row (a bond sale). All become a REDEEM with a linked INTEREST transaction (`docs/specs/redemption-accrued-interest.md`). |

## TRN_SPLIT (split children)

| Field | Description |
|-------|-------------|
| `htrn` | FK to `TRN` -- the child row |
| `htrnParent` | FK to `TRN` -- the parent |
| `iSplit` | Position within the split |

Amount, category and memo live on the child's own `TRN` row, not here.

**A split child that also appears in `TRN_XFER` is a transfer leg, not a
category leg.** This is how Money records a loan payment: the principal is a
transfer into the loan account, the interest is an ordinary category leg.
Importing the child as category-only loses the transfer, which is the second
half of the loans-import bug. In Monize it becomes a
`transaction_splits.kind = 'transfer'` row wired to the counterpart, and the
counterpart is imported exactly once.

## TRN_XFER (transfer pairs)

| Field | Description |
|-------|-------------|
| `htrnFrom` | FK to `TRN` -- the from side |
| `htrnLink` | FK to `TRN` -- the to side |

Both sides exist as separate `TRN` rows with their own amounts. Because the
pairing is exact, a `.mny` importer must never fall back to matching transfers
by name and amount the way a QIF importer has to.

### The cash counterpart of a trade, and which side Monize keeps

A `TRN_XFER` pairing whose far side carries `hsec` is never an ordinary
transfer: the investment row is *both* the cash arriving and the trade. Where
the near side sits decides which of Monize's three shapes it becomes.

| Near side | What Money is recording | What Monize does | Issue |
|---|---|---|---|
| A top-level row in the brokerage's own cash companion (`ACCT.hacctRel`) | The cash half of the trade | **Drops** the row. `writeInvestments` creates that sleeve transaction from the investment row's `cashAmount` and links the two through `investment_transactions.transaction_id` | #1175 |
| A top-level row in any other account | The cash the trade was paid for with, in the account that paid | **Keeps** the row and makes it the trade's cash leg. The trade records the account as its `funding_account_id`, which is what a natively entered trade funded from elsewhere already stores | #1212 |
| A `TRN_SPLIT` child | One leg of a larger transaction -- a paycheque with a purchase in it | **Embeds** the trade in that leg: `transaction_splits.kind = 'investment'` with `investment_transactions.transaction_split_id` pointing back, exactly as a hand-entered investment split (issue #515) is written. The leg's amount is the cash impact, so no cash transaction is written at all | #1211 |

All three defects had the same shape, and it is the one no balance check can
see: **the same movement of money recorded twice, summing to zero.** Importing
the first kind put three rows in the cash register where Money shows one -- the
purchase, plus a transfer in and a transfer out that cancelled. The other two
put a transfer into the brokerage's cash sleeve and had the trade take it
straight back out again, so the sleeve netted to nothing while holding two rows
Money has none of, and the purchase showed in the split editor as a transfer to
an account the user never chose.

`classifyTradeCashSides` (`backend/src/import/mny/map/map-transactions.ts`)
decides all three in one pass, from one predicate, so they cannot disagree; it
qualifies a pairing only when the far side is a trade the import actually
writes, since a security-carrying row the investment mapper skipped has no cash
leg for the near row to be.

## LOT (tax lots)

Money's authoritative record of share ownership.

| Field | Description |
|-------|-------------|
| `hlot` | Primary key |
| `hacct` | Account FK |
| `hsec` | Security FK |
| `qty` | Remaining open quantity |
| `htrnBuy` | FK to `TRN` -- the purchase; empty while a short sale is not covered |
| `htrnSell` | FK to `TRN` -- the sale; empty while bought shares are not sold |
| `dtBuy` / `dtSell` | Buy and sell dates |

A lot is open while one of its two sides is empty, and which one says the
direction. Open positions are the sum of `qty` over lots with an empty
`htrnSell`, minus the sum over lots with an `htrnSell` and an empty `htrnBuy`.
This is the most reliable statement of what Money considers held: it sidesteps
replaying transactions and handles transfers, splits and corporate actions for
free.

**A short sale opens its lot from the sell side**, and each cover splits off a
lot with both sides filled: a short of 116 covered by 5.17 is one lot of 110.83
with no `htrnBuy` and one of 5.17 with both. Counting every lot with an
`htrnSell` as closed read open shorts as zero and flagged a correct import
(issue #3351; `sample-moneyplus-regression.mny` holds four).

**Not every held security has a lot.** Money keeps no `LOT` row for a CD, a U.S.
savings bond, a money-market fund or one of its "Other" securities -- it records
their trades in `TRN_INV` but tracks no tax lots for them. Their open-lot reading
is therefore `0` even while the position is open, so for any security the file
records no lot for at all the verification reads Money's own trade rows
(`moneyTradePositions`, `backend/src/import/mny/map/money-file-figures.ts`). It
never reads the import's replay of them: that compared the import with itself, and
a reinvestment the import had skipped was missing from both sides (issue #3350). Treating the absent lot as zero shares flagged every such
position as a discrepancy the correct import never introduced.

Monize does **not** import holdings from `LOT`. Holdings come only from the
canonical rebuild over imported transactions -- a second, private fold is what
left the proof of concept with negative positions. `LOT` is used instead as an
independent check: open lots against the action replay, and both against what
Monize ended up holding, with any disagreement reported as a verification
warning rather than a failed import.

## SEC (securities)

| Field | Description |
|-------|-------------|
| `hsec` | Primary key |
| `szSymbol` | Ticker symbol, often empty |
| `szFull` | Full name |
| `sct` | Security type |
| `hcrnc` | Currency FK |
| `fHidden` | Hidden flag |

Symbols follow a few conventions: plain for domestic equities, exchange-prefixed
for foreign ones (`GB:VOD`, `US:VT`), and empty for many funds.

> **Correction.** The original gives `sct` a fixed meaning (`1` stock, `2` bond,
> `3` mutual fund, `4` currency). **The codes shift between releases.** The same
> Amex index securities are `sct` 6 in Money 2001 and 2002 and `sct` 7 in Money
> Plus, and `sct` 3 is a unit trust in one of them. Any fixed mapping mislabels
> some file, so Monize deliberately leaves `securityType` null for the user to
> set. The one exception is a file numbered the Money 2000 way (an MSISAM file
> without `BILL`): its codes 0 fund, 2 savings certificate, 3 stock, 4 bond and
> 7 employee stock option were measured on a German Money 2000 file
> (`MONEY2000_SECURITY_TYPE_BY_CODE`). Money 2001 files are numbered the same
> way and cannot be told apart from Money 2000 ones, so they take that table
> too, unmeasured; the only Money 2001 securities seen are indexes at `sct` 6,
> which the table leaves unmapped.
>
> **`sct = 4` is a money-market fund, not a currency.** Money Plus's own
> `sample.mny` files Vanguard, Merrill Lynch, Smith Barney and Woodgrove money
> market funds under it; a real Money Plus file's four `sct = 4` rows are TD
> Canadian Money Market, CIBC Canadian Money Market, CIBC Canadian T-Bill and
> McLean Budden Money Market. Excluding the code as a currency dropped 829 of
> that file's 4,524 investment transactions and left five brokerage cash sleeves
> thousands of dollars out, because the money-market fund *is* the sweep account
> the cash moves through.
>
> Currencies are not in `SEC` at all in any file measured -- they live in `CRNC`,
> whose `szSymbol` always has the shape `/GBPUS`. That symbol shape is the entire
> test Monize applies to a `SEC` row (`isCurrencyPseudoSecurity`); no `sct` code
> is read to decide whether a row is a currency.

## SEC_SPLIT (stock splits)

| Field | Description |
|-------|-------------|
| `hss` | Primary key |
| `cshrPre` | Shares before the split |
| `cshrPost` | Shares after the split |
| `dtRecord` | Record date |
| `dPriceSplit` | Price at the split |

> **Addition, with a trap.** The original omits this table.
>
> **`SEC_SPLIT` carries no security handle.** The link runs the other way:
> `SP.hss` points at `SEC_SPLIT.hss`, and the `SP` row's `hsec` is the security.
> Looking for an `hsec` column here finds nothing, because there is not one.
>
> **Money does not apply these rows to share counts, and neither should you.**
> The obvious reading -- ignoring a split leaves every later position wrong by
> its ratio -- is wrong for this table, and two files say so at seven positions
> with no counter-example. A brokerage holding 200 shares bought before a 1:2
> `SEC_SPLIT` and 100 after transfers away in a single 300-share row, and `LOT`
> shows both purchases fully consumed; applying the ratio leaves 200 shares in an
> account Money shows as empty. `sample.mny` agrees: `LOT` holds 3 MSFT against 6
> replayed with its 1:2 split, and 110.25 ADM against 115.7625.
>
> What the rows are is visible in the price history: the `SP` row a split points
> at carries `dPrice = 0` and `src = 0` -- a marker, not a quote -- and the prices
> either side of it are continuous and in the same units as the transactions.
> They are quote-feed metadata, which is why they appear for securities the user
> never held, and why Canadian ETFs record one every December with `cshrPre`
> equal to `cshrPost`.
>
> Monize keeps each one whose two counts differ as an entry of the security's
> split history, which changes no share count
> (`docs/specs/security-split-history.md`).

## SP (security prices)

| Field | Description |
|-------|-------------|
| `hsp` | Primary key, monotonic |
| `hsec` | FK to `SEC` |
| `dt` | Price date |
| `dPrice` | Price per unit |
| `hss` | FK to `SEC_SPLIT` when this row records a split |

Duplicate `(hsec, dt)` pairs are normal -- an intraday quote and a close, or a
re-fetch. Deduplicate keeping the highest `hsp`, which is the most recently
written row.

This is the largest table in a real file: 68,000 rows in the 30-year Money Plus
file the importer was built against.

## BILL (scheduled transactions)

| Field | Description |
|-------|-------------|
| `hbill` | Primary key |
| `hbillHead` | Series this row belongs to |
| `iinst` | Instance number within the series |
| `lHtrn` | FK to `TRN` -- the template transaction |
| `frq` | Frequency code (below) |
| `cFrqInst` | Interval multiplier |
| `dt` | Due date |
| `dtMax` | Series end date |
| `cInstMax` | Maximum instances; -1 for a series with no limit |
| `iinstNextUnpaid` | Zero-based instance Money posts next, so also the count paid |
| `st` | Status |

**`BILL` holds segments of a schedule, not a list of bills.** A long history
holds thousands of rows: 1,844 for roughly 20 real bills in the file the
importer was built against. Group by `hbillHead` before doing anything else.
Within a series (measured on a real Money Plus file by the money-redux
importer, <https://github.com/seud0nym/money-redux>, in its Money notes under
"Scheduled bills"):

- The **head** row (`hbill == hbillHead`, `iinst` 0) holds the start date and
  `iinstNextUnpaid`, the count paid.
- Every other row records a change from occurrence `iinst` on (a moved date, a
  new estimate, a new frequency), and its `dt` is the date of that occurrence.
  The **latest** row (highest `iinst`) holds the current `frq` / `cFrqInst`,
  end markers (`cInstMax`, `dtMax`) and template (`lHtrn`).
- **Next due (the segment rule):** the row with the greatest `iinst` not above
  the head's `iinstNextUnpaid` dates that occurrence; advance from it by the
  occurrences in between. It gave Money's own date for 32 of 33 bills there,
  against 24 for projecting from the head.
- **Last paid:** a payment is an ordinary posted `TRN` row whose `hbillHead`
  names the series (and whose `iinst` is the occurrence it paid).

`map/bill-series.ts` and `countedSchedule` in `map/map-bills.ts` read a series
this way whenever its head carries a non-negative `iinstNextUnpaid`; the newest
non-void payment becomes the schedule's `last_posted_date`. The earlier rule,
"the earliest row due on or after the cut-off, else the newest", ignored the
count. Issue #3167 reported a bill Money lists due 16 March imported due 25
December under it, and two bills with end dates in 2045 and 2048 missing. The
likely cause of the second, unconfirmed without the reporter's file: a row for
an occurrence past the next unpaid one, dated beyond the 400-day horizon,
became the representative, which is the only path that drops a series of a
live account without a warning. A series without a head or a count (Money 2001
and earlier, whose templates read -1) still falls back to that representative
row.

**A finished series keeps its rows.** Money hides a series with a set number of
payments once the last is made, but the rows stay, with `iinstNextUnpaid` equal
to `cInstMax` (a paid one-time bill: 1 and 1). Issue #3080 imported those as
active bills; `isFinished` in `map/bill-series.ts` drops a series whose
positive `cInstMax` its `iinstNextUnpaid` has reached. A series with no limit
carries `cInstMax` -1 and is never finished by this test. The count is read
from the head row and the limit from the latest row, as above; a series with
no head reads both from its representative.

> **Known gap.** A bounded series with payments left (12 of 12, 11 paid)
> imports without `occurrences_remaining`, so Monize keeps scheduling it after
> its last payment. Carrying `cInstMax - iinstNextUnpaid`, less the occurrences
> the roll-forward to the import date skips, needs the bill writer to set the
> column and is left to a follow-up.

> **Correction.** The original records `st = 1` as "active". No file available
> to this project has ever contained a `BILL` row, so no value of `st` has been
> observed and the claim cannot be checked. Monize therefore **filters on
> nothing**: series are selected by date horizon and shape, the raw `st` rides
> along on every candidate, and `npm run mny:inspect` prints its distribution so
> one run against a real file settles it. A plausible-looking constant here
> would be a guess wearing a filter's clothes.

### Frequency codes (`frq`)

| frq | Meaning | Evidence |
|-----|---------|----------|
| 0 | Once | Format reference only |
| 1 | Daily | Format reference only |
| 2 | Weekly | Format reference only |
| 3 | Monthly | Issue #1150: the same file's monthly bills imported monthly |
| 5 | Yearly | Issue #1150: yearly bills imported as `EXACT[5]`, then "every 2 months" |
| 4, 6, 7 | **Unknown** | Claimed yearly / quarterly / semiannual by the original reference, which 5 refutes |

The code alone is not the whole answer: `cFrqInst` multiplies it, and several
combinations land exactly on a distinct recurrence (weekly x 2 is fortnightly,
weekly x 4 is every four weeks, monthly x 3 is quarterly, monthly x 6 is
semiannual). Where no exact equivalent exists, fall to the next **shorter**
period, which is the safer error: an extra reminder is noise, a missed one is a
missed payment.

> **Correction.** The proof of concept mapped bimonthly (every two months) to
> fortnightly and semiannual to yearly -- errors in both directions at once.

> **Correction.** The original recorded 4 as yearly, 5 as every two months, 6 as
> quarterly and 7 as semiannual. Issue #1150 reported a Money Plus Sunset file
> whose **yearly** bills imported recurring every two months -- which is code 5
> under that table -- while the same file's monthly bills were right. So 5 is
> yearly, 3 is monthly, and the reference is wrong above 3; 4, 6 and 7 now map
> to nothing and are reported (`unusableBill`, carrying `frq` and `cFrqInst`)
> rather than guessed. The gap is narrower than it looks, because `cFrqInst` is
> a real multiplier: every two months, quarterly and twice a year are `frq` 3
> with an interval of 2, 3 and 6.

**A series' own instance dates outrank its code.** `BILL` holds one row per
occurrence, so the spacing between a series' `dt` values *is* its recurrence --
measured on the file in hand, where `frq` is a table nobody has been able to
check. `map/bill-cadence.ts` reads it (a strict majority of the recent gaps
matching one cadence within 12%), and `map-bills.ts` prefers that answer to
`frq`, falling back to the code only for a series too short to measure. Issue
#1150 is the cost of the other order: every affected file stated "365 days
apart" in data nothing was reading.

**Not every occurrence has a row, so a gap is divided by the instances it
spans.** Issue #3080 had monthly series (`frq` 3) holding only a few rows a year
apart, which the dates read as yearly. Where the rows' `iinst` values are all
known (a row without one reads -1, never 0, which is a real first instance) and
rise strictly with their dates, each gap is divided by the `iinst`
step between its two rows (365 days from instance 12 to 24 is twelve monthly
gaps); otherwise every gap is one occurrence, as before. Consecutive rows step
by 1, so a series with a row per occurrence reads exactly as it did.

## Money 97-99 (Jet 3)

Money 97, 98 and 99 write a plain, unencrypted Jet 3 database under the Access
engine name, with the same table names and mostly the same columns, but **not the
same codes**. `TRN.grftt` uses another bit layout (its void bit is Money Plus's
loan-account bit, and its loan-template bit is Money Plus's VOID), `TRN.act` is
numbered differently (1 is SELL, 2 interest, 4 a dividend), there is no `BILL` table (a
series is a `TRN` recurrence template whose `htrnSrc` names its pending
instance), and
`TRN.hpay` / `hcls1` / `hcls2` carry the old names. Recording a split rewrites
`TRN_INV.qty`, `TRN_INV.dPrice` and `LOT.qty` of every earlier trade in that
security, a CD purchase carries no `qty` or `dPrice`, and `CRNC_EXCHG` holds a
single rate per pair. The measured tables are in
`docs/specs/mny-money99-import.md`; the code is
`backend/src/import/mny/model/mny-money99.ts`.

## Money 2000 and 2001 (MSISAM, no `BILL`)

Money 2000 and 2001 write an encrypted MSISAM file, as Money 2002 onwards do,
but number `TRN.act` the Money 97-99 way: 0 is a purchase and 1 a sale. Read
through the Money Plus table every sale imported as a purchase (issue #2975). A
file is read in this numbering when it is MSISAM and has no `BILL` table
(`actionCodesOf`). A German Money 2000 file whose author recorded each of
Money's investment activities once measured the code of every one but the
reinvested medium-term gain (10, inferred, because Money refused to record
it), and each maps to a Monize action of its own:
the short sale and cover, the medium-term gain and its reinvestment, other
income and other expense, and the four employee stock option events among
them. A short position moved between accounts is a pair of codes (27 and 28)
whose share counts run opposite to a plain transfer's. The table and its
evidence are in `backend/src/import/mny/model/mny-money2000.ts`; what each
action does is `docs/specs/money-investment-activities.md`. Where the codes
overlap Money 99's they agree, so Money 99 files read through the same table,
overridden by the codes measured on Money 99 itself (`mny-money99.ts`).

## Limitations of this reference

- Written against a small corpus. The five committed sample files
  (`backend/src/import/mny/__fixtures__/`) are portfolio-only: no banking
  transactions, no `BILL` rows, and only `act` 0, 1 and 15. Everything outside
  that is either from the original analysis of one large real file, or unverified.
- Explicitly unresolved: the active values of `BILL.st`, and the real-world
  meaning of `act` 5 and `act` 14. Each needs one run of `npm run mny:inspect`
  against a large real file.
- Money's tables carry far more than the importer reads. Budgets (`BGT*`),
  savings goals and attachments are all out of scope, and are not described
  here.
