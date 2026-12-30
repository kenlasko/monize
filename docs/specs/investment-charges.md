# Spec: charge lines and income categories on investment transactions

Status: **being built** (issue #2655 specified it, the first of ten
sub-issues of #2481). Phase 2, the schema and the core write paths, is built
(issue #2656), phase 3, category reports and budgets, is built (issue
#2657), and so are the form (#2658), the investment line of a split
(#2659), scheduled trades, single and split (#2660), the importers (#2661)
and the assistant, MCP and email receipts (#2662);
`docs/system-invariants.md` records per invariant what is enforced so far.
The plan that executes it is
[`docs/future-plans/investment-charges.md`](../future-plans/investment-charges.md),
one phase per sub-issue. Section 17 lists the choices this document makes
beyond the design agreed on #2481; phase 2 was built on them as written.

An investment transaction carries one `commission` today. A statement carries
more than that: a brokerage fee beside an exchange fee, a transaction tax on a
purchase, three withholding taxes on one dividend. This spec replaces the one
figure by a list of **charge lines**, each a fee or a tax that may hold an
expense category, and gives a distribution one optional **income category**.
Cost basis, proceeds and realized gains do not change. What changes is that a
distribution's deposit is its gross less its charges, and that categorized
charges and categorized income reach category reports and budgets.

A file that does not exist yet is named in plain text here and listed in the
plan; a path in code formatting is a file in the tree today.

Read first: `docs/financial-semantics.md` sections 4 ("The executed total is
the fact") and 6, `docs/financial-calculation-contract.md` sections 2 and 7,
`docs/specs/return-of-capital.md`, `docs/specs/email-receipt-dividend-trades.md`
and `docs/specs/transfer-categories.md` sections 1 to 3 and 12.

## 1. Terms

| Term | Meaning |
| --- | --- |
| Charge line | One row of `investment_transaction_charges`: a kind, an amount, an optional expense category and an optional memo, owned by one investment transaction. |
| Kind | `FEE` or `TAX`. A label for the reader and for grouping; it never changes the arithmetic. |
| Charges, `C` | The sum of a row's charge line amounts. `investment_transactions.commission` stores it. |
| Income category | `investment_transactions.income_category_id`: the one category a distribution's gross is reported under. |
| Principal | `quantity x price` of a trade: what the shares changed hands for, before charges. |
| Gross, `G` | What a distribution paid before charges. For a cash distribution it is `total_amount + commission`, a sum of two stored money figures, never `quantity x price`. |
| Net | What a cash distribution deposited: `total_amount`. |
| Line action | An action that takes charge lines (section 4). |
| Income action | An action `incomeKind` (`backend/src/securities/investment-replay.util.ts`) answers non-null for: the cash distributions and the reinvestments. |
| Cash distribution | DIVIDEND, INTEREST, CAPITAL_GAIN and its short and long refinements, and RETURN_OF_CAPITAL: one cash row, no shares. |
| Linked cash row | The `transactions` row an investment row names in `transaction_id`, or the split line an embedded row names in `transaction_split_id`. |
| Posting | One row of the shared reporting query (section 9): a categorized charge or a categorized gross, shaped like a ledger row. |

Actions are named by their base (`baseInvestmentAction`): a refinement takes
what its base takes. REDEEM is a SELL, the REINVEST refinements are REINVEST,
the CAPITAL_GAIN refinements are CAPITAL_GAIN.

## 2. Data model

### 2.1 `investment_transaction_charges`

User-owned, direct RLS policy (a `direct_tables` entry), one row per line:

| Column | Type | Rule |
| --- | --- | --- |
| `id` | `UUID` | primary key |
| `user_id` | `UUID NOT NULL` | the owner of the investment transaction; `ON DELETE CASCADE` |
| `investment_transaction_id` | `UUID NOT NULL` | the owning row; `ON DELETE CASCADE` |
| `kind` | `VARCHAR(10) NOT NULL` | `CHECK (kind IN ('FEE', 'TAX'))` |
| `amount` | `NUMERIC(24,8) NOT NULL` | `CHECK (amount >= 0)`; in the security's currency, the unit `commission` is in today |
| `category_id` | `UUID` | nullable; the owner's own category of type `expense` (section 8); `ON DELETE SET NULL` |
| `memo` | `VARCHAR(255)` | nullable |
| `sort_order` | `INTEGER NOT NULL DEFAULT 0` | the order the lines were stated in |
| `needs_review` | `BOOLEAN NOT NULL DEFAULT false` | set only by the migration of section 11.3; cleared by the next write that states the row's lines |
| `created_at`, `updated_at` | `TIMESTAMP` | as every table |

Indexes on `investment_transaction_id`, `user_id` and `category_id`. At most
20 lines per transaction. A line of amount 0 is accepted and stored: it states
nothing about the money and may carry a category the person wants kept.

### 2.2 The income category

`investment_transactions.income_category_id UUID`, nullable, the owner's own
category of type `income` (section 8), `ON DELETE SET NULL`. One per row: a
distribution has one gross and one category for it.

### 2.3 `commission` stays

`investment_transactions.commission` is kept and equals `C`. It is written by
the same statement sequence as the lines, inside the write's transaction, and
by nothing else. Every replay, report and export that reads `commission` today
keeps reading it and keeps its answer: the lines are a breakdown of the figure,
not a second figure.

Two mechanisms hold the equality, and they ship in two releases. The service
writes lines and `commission` through one function, and no other code assigns
either: that ships with the writers. The database check ships one release
later. A pod of the previous release writes a commission without a line, and
a rolling deployment runs that pod against the new schema, so a check
installed with the writers would fail its writes for the length of the
rollout and after a rollback (`docs/database-migrations.md`, "expand first,
contract in a later release"). The first release therefore defines the
check's function and installs no trigger for it; the integration harness
installs the triggers, so every suite holds the writers to the check; and the
writers take a row a previous-release pod wrote as they find it (a commission
with no line gets its line on the next write, one changed beside a single line
resizes it, one changed beside several lines is left for the later release to
settle). The later release reconciles those rows and installs the triggers
(`20261208033446_investment_commission_check_triggers.sql`, #2916): the
commission is kept as the figure every basis reads and the lines are brought
to it, none for zero or a rebate, the first line resized when there is one or
the lines come to more, one uncategorized FEE line of the difference added
when they come to less (on the last line of a row already at the limit of
20); a line on an action that takes none is removed. One SQL function,
`settle_investment_charge_lines`, does it, and a restore of a backup taken
before the check runs it for the rows it inserts.
The check itself: a
`DEFERRABLE INITIALLY DEFERRED` constraint trigger on both tables checks at
commit that a row of a line action has `commission` equal to the sum of its
lines, and that a row of any other action owns none; it raises SQLSTATE 23514
with constraint name `investment_commission_is_charge_sum`. One figure is
outside the equality: a negative `commission`, a rebate a file import
recorded. A line's amount is never negative, so no line can state it; such a
row keeps the figure, read as it always was, and owns no line (section 11.2). The trigger reads
the action list from one SQL function, `investment_action_takes_charges(text)`,
which a guard spec compares with `actionTakesChargeLines` in both directions.
The phase that builds it measures its cost on a large import before relying on
it and reports the figure. Measured for phase 2 on PostgreSQL 18: 50,000 rows
with one line each, inserted in one transaction, spend about 6.3 seconds in
the check at commit beside 7.8 seconds in the inserts themselves, roughly 0.13
milliseconds a row, so an import of a few thousand trades pays well under a
second.

### 2.4 Schedules

A scheduled trade carries the same two things, so that what is previewed is
what is posted (INV-OCCURRENCE-003):

- `scheduled_investment_charges`: the columns of 2.1 without `needs_review`,
  owned by `scheduled_transaction_id` (`NOT NULL`, cascade) and, for an
  investment line of a scheduled split, also by a nullable
  `scheduled_transaction_split_id` (cascade).
- `scheduled_transactions.investment_income_category_id` and
  `scheduled_transaction_splits.investment_income_category_id`.
- `scheduled_transactions.investment_commission` and
  `scheduled_transaction_splits.investment_commission` stay and equal the sum
  of their template lines, by the rule of 2.3.
- An override that carries its own split lines states an investment line's
  charges in the split JSON (`investment.charges`, with
  `investment.incomeCategoryId`); `investment.commission` there follows the
  legacy rule of section 7.2.

### 2.5 What is not stored

- The gross. It is `total_amount + commission`; a stored copy could disagree
  with the two figures it is derived from.
- A category on the linked cash row. It holds none, and one stored there by an
  earlier import counts nowhere (sections 9.3 and 11.4).
- Charge lines as splits of the linked cash row. The cash row stays one
  uncategorized row excluded from ledger category reports (INV-REPORT-001).

## 3. Invariants

1. **`commission` is the sum of the lines (INV-CHARGE-001).** For a line
   action, `commission` equals the sum of the row's line amounts at money
   precision. A row of any other action owns no line.
2. **Basis, proceeds and realized gains do not move.** A BUY's and a
   REINVEST's charges are in the basis, a SELL's reduce the proceeds, exactly
   as `commission` does today. Giving a line a category, a kind or a memo
   changes no basis, no gain and no balance (INV-CHARGE-006).
3. **A cash distribution deposits its gross less its charges
   (INV-CHARGE-002).** `total_amount` and the cash row are the net; the income
   it reports is the gross, `total_amount + commission`, on every surface that
   reports income.
4. **A return is measured on what arrived.** A figure that measures a gain or
   a return counts a cash distribution at its net (section 5.3).
5. **One predicate per question, on every entry point (INV-CHARGE-003).**
   Whether an action takes lines and whether it takes an income category are
   two functions, asked by every writer; a refusal on one path is the same
   refusal on all of them.
6. **A legacy `commission` never guesses between lines (INV-CHARGE-003).** An
   unchanged value is a no-op; a changed value on a row with more than one
   line is refused before any write (section 7.2).
7. **A line takes an expense category, a distribution an income category
   (INV-CHARGE-004).** Enforced in the database, with one checked constant
   beside it.
8. **An investment row's categories reach a category figure through one query,
   and its cash row never does (INV-CHARGE-005).** Nothing is counted twice.
9. **A trading charge is seen twice, in two kinds of figure, and both say so
   (INV-CHARGE-006).** It is an expense of its category and it is inside the
   basis or the realized gain. No figure adds the two.
10. **VOID means no charge was paid.** A VOID row keeps its lines and emits no
    posting, moves no cash and no shares (INV-TRANSFER-001's rule for this
    row).

## 4. Truth table: what each action takes and does

`q` quantity, `p` price, `C` charges, `rate` the row's `exchange_rate`
(security currency to the settlement account's currency).

| Base action | Charge lines | Income category | `total_amount` | Cash effect | Basis effect | Reported income |
| --- | --- | --- | --- | --- | --- | --- |
| BUY | yes | refused | `q * p + C` | `-(total * rate)` | `+ total * rate` (charges inside) | none |
| SELL (and REDEEM) | yes | refused | `q * p - C` | `+ total * rate` (plus the accrued interest of a redemption) | relieved at average cost; gain = proceeds less the basis relieved | none |
| DIVIDEND, INTEREST, CAPITAL_GAIN | yes | optional | `G - C`, `G = (q or 1) * p` | `+ total * rate` | none | `G = total + C` |
| RETURN_OF_CAPITAL | yes | refused | `G - C` | `+ total * rate` | reduced by `total * rate`, never below zero; the excess is a gain (`applyReturnOfCapital`) | none |
| REINVEST | yes | optional | 0 when created in the app; the file's amount when imported (unchanged) | none | `+ (q * p + C) * rate`, or the stored total when it has one (`acquisitionCost`, unchanged) | `q * p + C`, or the stored total (`reinvestedIncomeAmount`, unchanged) |
| MISC_EXPENSE | yes: the whole amount (`docs/specs/money-investment-activities.md`) | refused | `C` | `-(total * rate)` | none | none |
| SPLIT, ADD_SHARES, REMOVE_SHARES | refused | refused | 0 | none | as today | none |
| TRANSFER_IN, TRANSFER_OUT | refused | refused | 0 | none | as today | none |
| OPTION_GRANT, OPTION_VEST, OPTION_EXERCISE, OPTION_EXPIRE | refused | refused | 0 | none | none | none |

A refinement takes its base's row: SHORT_SELL a SELL's and BUY_TO_COVER a
BUY's (a short position's basis is section 2.1 of
`docs/specs/money-investment-activities.md`), CAPITAL_GAIN_MEDIUM and
MISC_INCOME a distribution's, REINVEST_CAPITAL_GAIN_MEDIUM a reinvestment's.

Two functions decide the two middle columns and nothing else does. They live
beside `incomeKind`:

- `actionTakesChargeLines(action)`: the base is BUY, SELL, DIVIDEND, INTEREST,
  CAPITAL_GAIN, REINVEST, RETURN_OF_CAPITAL or MISC_EXPENSE.
- `actionTakesIncomeCategory(action)`: `incomeKind(action) !== null`.

The frontend mirrors both in `frontend/src/lib/investment-actions.ts`, and one
test holds every member of the action enum to a row of this table in each
layer.

What changed against today, and only this:

- A cash distribution's total and cash were `(q or 1) * p`, with the
  commission ignored. They are now that figure less the charges.
- A return of capital reduces the basis by the net that arrived. Its charge
  therefore stays in the basis and reaches the gain at the sale, the treatment
  a SELL's charge gets. No replay changes: each still reads `total_amount`.
- A REINVEST is unchanged. Its charges were already in its basis and in its
  income, because both are `q * p + commission`.

The accrued-interest companion of a redemption (the linked INTEREST row that
`syncAccruedInterestCompanion` materializes) takes no lines and no income
category from a request, which cannot write it. A Money import does give it
one, the interest category Money filed the redemption or its interest leg under
(7.4, issue #3353); an edit of the redemption keeps it, and it goes with the
companion when the interest is set to zero. It posts as the redemption: in the
redemption's cash account, at the redemption's rate, under the redemption's id
(9.1). The redemption's charges are a SELL's.

## 5. Amount rules

### 5.1 One door

`backend/src/securities/investment-amount.util.ts` stays the one place a total
is derived from a price or a price from a total. Its change is one move: the
cash distributions leave the branch that ignores the commission and join the
disposal branch.

| Function | BUY | SELL, DIVIDEND, INTEREST, CAPITAL_GAIN, RETURN_OF_CAPITAL | REINVEST and the share-only actions |
| --- | --- | --- | --- |
| `deriveInvestmentTotal` | `q * p + C` | `(q or 1) * p - C` (a SELL has a `q`) | 0 |
| `derivePriceFromTotal` | `(T - C) / q` | `(T + C) / (q or 1)` | `null` |
| `computeInvestmentCashImpact` without a stated total | `-(q * p + C)` | `(q or 1) * p - C` | 0 |

The frontend's copies (`frontend/src/lib/investmentCashImpact.ts`,
`frontend/src/lib/investmentFold.ts`, the form's total) change with it, and
`C` is the sum of the lines (2.3 names what holds that).

Refusals of the arithmetic, before any write:

- Charges above a distribution's gross (`C > G`): the deposit would be
  negative. `C = G` is accepted: a distribution withheld in full stores a total
  of 0, moves no balance and reports its gross as income.
- A BUY whose total less its charges is not positive: the price would be zero
  or negative, which `assertAcquisitionPriced` already refuses.

### 5.2 The executed total and the remainder (INV-TRADE-001)

The executed total stays the fact and the price stays its quotient. The lines
are stated figures: **the server never creates, resizes or removes a line to
make a total agree.**

| What the request changes, by value against the stored row | `total_amount` | `price` | Lines |
| --- | --- | --- | --- |
| The total (alone or with anything else) | stored as given | kept when it already implies the total with these charges; otherwise derived by 5.1, so the remainder is in the price | as stated |
| The quantity, the price or the action, and not the total | derived by 5.1 | as given | as stated |
| Only the charges | the principal is held: `T' = T - C_old + C_new` for a BUY, `T' = T + C_old - C_new` for a SELL and a cash distribution. A stated total equal to the stored one stands when the quantity, the price and the new charges come to it exactly: it replaces a recorded total they did not reproduce (issue #3427) | untouched | as stated |
| Nothing (every field resent unchanged) | untouched | untouched | untouched |

The third row is new. Today a changed commission re-derives the total from the
stored price, which loses the remainder a quotient carries and, on an imported
distribution whose price is a per-share figure or absent, replaces the total
with something else entirely. Holding the principal is exact money arithmetic
on the stored fact.

One function answers the table, `resolveEditedInvestmentAmounts` in
`backend/src/securities/investment-amount.util.ts`, for `update()` and for the
edit preview the assistant and MCP confirm from, so the card shows the total
the commit writes.

On the client, the form keeps the rule issue #2267 gave it, with a line in the
place of the commission field. With a typed price and a typed total:

- The remainder is `total - q * price` for a BUY or a REINVEST and
  `q * price - total` for a SELL, less the lines the person typed.
- A remainder above zero is held by one FEE line the form writes itself, with
  no category. The form creates it, resizes it as the total changes and removes
  it when the remainder reaches zero. A line the person typed is never
  changed. Once the person edits the form's own line it is theirs.
- A remainder below zero means the typed total is smaller than the typed price
  and the typed lines allow. The lines are the person's statement, so the
  price follows the total, as it does today when no price was typed.

For a cash distribution the form shows the gross, the lines and the net. The
gross and the net follow the same last-edited-wins rule: typing the gross sets
`net = gross - C`, typing the net sets `gross = net + C`, and the request
carries the net as `totalAmount`.

### 5.3 Income is the gross; a return is on the net

| Figure | A cash distribution counts as | Why |
| --- | --- | --- |
| Income figures: Dividend Income, Dividend Yield and Security Performance reports, the investment report's Income, the investment transaction summary, security detail dividends, the AI and MCP `incomeByCurrency`, and the income posting of section 9 | the gross, `total + C` | what the security paid; the tax on it is a separate fact |
| A gain or a return: a gain read as `value + income - cost`, the investment report's Gain and returns, period returns, Net Invested, CAGR, the portfolio period result's `investmentIncome`, TWR and MWR | the net, `total_amount` | the charge of a distribution is in no cost basis, so a result that counted the gross would report money that never arrived |
| A reinvestment, in both | `reinvestedIncomeAmount`, unchanged | its charges are in its cost, so `value + income - cost` already nets them |

One helper answers each: `investmentIncomeAmount` answers the gross and a
sibling, `investmentIncomeReceived`, the net. A surface that shows an income
figure and a result side by side names which it is (section 10).

## 6. Numerical examples

All in one currency unless stated; money at four decimals, shown at two where
nothing is lost.

### 6.1 BUY 10 at 500.00, fees 4.95 and 0.35, tax 15.00

| Figure | Value |
| --- | --- |
| Lines | FEE 4.95, FEE 0.35, TAX 15.00 |
| `commission` | 20.30 |
| `total_amount` | 10 x 500.00 + 20.30 = **5,020.30** |
| Cash | -5,020.30 |
| Basis | **5,020.30** (502.03 a share) |

### 6.2 SELL 10 at 520.00, fee 4.95, after 6.1

| Figure | Value |
| --- | --- |
| `commission` | 4.95 |
| `total_amount` (proceeds) | 10 x 520.00 - 4.95 = **5,195.05** |
| Cash | +5,195.05 |
| Realized gain | 5,195.05 - 5,020.30 = **174.75** |

With all four lines of the two trades categorized, their categories show
expenses of 25.25 in total, and the gain is still 174.75: the 25.25 is inside
it (section 10).

### 6.3 DIVIDEND gross 10.00, taxes 1.50, 0.94 and 0.06

| Figure | Value |
| --- | --- |
| Lines | TAX 1.50, TAX 0.94, TAX 0.06 |
| `commission` | 2.50 |
| `total_amount` | 10.00 - 2.50 = **7.50** |
| Cash (the deposit) | **+7.50** |
| `price`, no quantity | (7.50 + 2.50) / 1 = 10.00 |
| Reported income | **10.00** |
| Counted in a return | 7.50 |

### 6.4 REINVEST 0.85 shares at 50.00, tax 7.50

A distribution of 50.00 with 7.50 withheld buys 42.50 of shares.

| Figure | Value |
| --- | --- |
| `commission` | 7.50 |
| `total_amount` | 0 (created in the app), no cash row |
| Basis added | 0.85 x 50.00 + 7.50 = **50.00** |
| Reported income | **50.00** |
| `value + income - cost` on the day | 42.50 + 50.00 - 50.00 = 42.50 |

### 6.5 RETURN_OF_CAPITAL gross 150.00, fee 2.00, on 100 shares with a basis of 1,000.00

| Figure | Value |
| --- | --- |
| `total_amount` | 148.00 |
| Cash | +148.00 |
| Basis after | 1,000.00 - 148.00 = **852.00** |
| Realized gain | 0 |

### 6.6 A cross-currency BUY, converted at the row's own rate (INV-FX-002)

The trade of 6.1 in a USD security, settling in a CAD account at the row's
rate of 1.3600. The lines are in USD, as `commission` is.

| Figure | Value |
| --- | --- |
| `total_amount` | 5,020.30 USD |
| Cash | 5,020.30 x 1.36 = **-6,827.6080 CAD** |
| Basis in the account's currency | 6,827.6080 CAD |
| Posting, FEE 4.95 | -6.7320 CAD |
| Posting, FEE 0.35 | -0.4760 CAD |
| Posting, TAX 15.00 | -20.4000 CAD |

The postings are converted at 1.3600, the rate that converted the cash row,
never at the market rate of the day. A report in a third currency converts
them from CAD as it converts any other row of that account.

The dividend of 6.3 in the same pair: the deposit is 7.50 x 1.36 = 10.2000
CAD, the income posting +13.6000 CAD and the tax postings -2.0400, -1.2784 and
-0.0816 CAD, which sum to -3.4000.

### 6.7 A VOID row

The BUY of 6.1 with status VOID: three lines stored, `commission` 20.30,
`total_amount` 5,020.30, no cash moved, no shares, no basis, no posting in any
category figure. Setting it back to UNRECONCILED moves the cash and the shares
and emits the three postings; the lines were never rewritten.

### 6.8 The executed total and its remainder

| Entry | Stored |
| --- | --- |
| API: BUY 10, price 500.00, lines 20.30, total 5,025.30 | total 5,025.30; price (5,025.30 - 20.30) / 10 = 500.50; lines unchanged |
| Form: BUY 10, typed price 500.00, typed lines 20.30, typed total 5,025.30 | the form adds a FEE line of 5.00; it sends lines of 25.30, price 500.00, total 5,025.30; all three stored as sent |
| API: SELL 141, total 820.9081, FEE 4.95 | total 820.9081; price (820.9081 + 4.95) / 141 = 5.8571496454 |
| Only the charges change: that SELL's fee becomes 6.95 | total 820.9081 + 4.95 - 6.95 = 818.9081; price untouched |

### 6.9 The legacy `commission`

| Stored lines | Request | Outcome |
| --- | --- | --- |
| none | create, `commission: 9.99` | one FEE line of 9.99, no category |
| FEE 4.95, FEE 0.35, TAX 15.00 | update, `commission: 20.30`, no `charges` | no-op for the lines |
| FEE 4.95, FEE 0.35, TAX 15.00 | update, `commission: 25.00`, no `charges` | refused, 400, nothing written |
| TAX 2.50 in category Withholding | update, `commission: 3.00`, no `charges` | the line becomes TAX 3.00, category kept |
| TAX 2.50 | update, `commission: 0`, no `charges` | the line is deleted |

## 7. Writing

### 7.1 Request shapes

Every entry point that writes an investment transaction accepts:

- `charges`: an array of at most 20 `{ kind, amount, categoryId?, memo? }`.
  `amount` is a money amount `>= 0`; `memo` at most 255 characters. On an
  update the array **replaces** the row's lines, in array order. An absent
  `charges` leaves the lines alone, subject to 7.2. An empty array removes
  them.
- `incomeCategoryId`: a UUID, or `null` to clear it. Absent leaves it alone.
- `commission`: the legacy scalar, kept for existing clients (7.2).

Responses carry `charges`, `incomeCategoryId`, `commission` and, for a cash
distribution, `grossAmount` (`total_amount + commission`, `null` for every
other action), so no client re-derives the gross.

### 7.2 A request that states only `commission`

The same rule on every entry point that still accepts the scalar: the API, an
embedded split line, a schedule and its override JSON, the assistant, MCP, an
import column and an email receipt.

| Request | Row holds | Outcome |
| --- | --- | --- |
| `charges` and `commission`, and `commission` equals the sum | any | the lines are written; the scalar is ignored |
| `charges` and `commission`, and they differ | any | refused: `errors.securities.commissionDisagreesWithCharges` |
| `commission` only, equal to the stored `commission` | any number of lines | no-op for the lines |
| `commission` only, changed | no line | one FEE line of that amount with no category; none when it is 0 |
| `commission` only, changed | one line | that line's amount becomes the value; its kind, category and memo are kept; 0 deletes it |
| `commission` only, changed | more than one line | refused: `errors.securities.commissionAmbiguousAcrossCharges` |
| `commission` only, changed and not 0 | an action that takes no lines | refused: `errors.securities.chargesNotAllowedForAction` |

"Equal" and "changed" are comparisons by value at money precision against the
stored row, because the forms resend every field. A request states at most
four places and a stored figure may carry eight (an imported commission, and
the line the migration copied from it), so a commission that equals the stored
one rounded to four places is the stored one: the row keeps every place it
has. Sums and the database's own check are exact, at the columns' eight
places.

The exact refusal for the ambiguous case is HTTP 400, raised inside the
write's transaction before the first write, with the message (English
fallback):

```text
This transaction has {count} charge lines totalling {total}: {lines}. A single
commission of {commission} cannot say which of them changes. Send the charge
lines instead.
```

`{lines}` names each line as its kind, its memo or category name when it has
one, and its amount, in line order: `Fee 4.95, Fee 0.35, Tax 15.00`. Amounts
are localized by the caller's own number format.

### 7.3 Refusals

All are HTTP 400 unless stated, all inside the write's transaction and before
its first write (`docs/financial-calculation-contract.md` section 7).

| Condition | Key |
| --- | --- |
| Lines, or a changed non-zero `commission`, on an action that takes none | `errors.securities.chargesNotAllowedForAction` |
| An income category on an action that takes none | `errors.securities.incomeCategoryNotAllowedForAction` |
| An action change that leaves the row holding lines or an income category its new action does not take, and the request does not remove them | the two keys above; the message names what to remove |
| `charges` and `commission` disagree | `errors.securities.commissionDisagreesWithCharges` |
| A changed `commission` across more than one line | `errors.securities.commissionAmbiguousAcrossCharges` |
| A line's category that is not of type `expense` | `errors.securities.chargeCategoryNotExpense`, naming the category |
| An income category that is not of type `income` | `errors.securities.incomeCategoryNotIncome`, naming the category |
| A category that is not the caller's | 404, as every category refusal answers it |
| Charges above the gross of a cash distribution | `errors.securities.chargesExceedGross` |
| More than 20 lines, a negative amount, an unknown kind, a memo over 255 | DTO validation |

A command over many rows (an import, a bulk create, a rule run) refuses the
row and names it; it never drops a line or a category to make the row fit.

### 7.4 Entry points

Lines and the income category are accepted exactly where the action takes
them (section 4), on every path. The table says what each path can state.

| Entry point | Actions it offers | Charge lines | Income category |
| --- | --- | --- | --- |
| Transaction form and the API (`POST`, `PATCH`, bulk create) | every action | the editor of section 13; `charges` | a picker on an income action; `incomeCategoryId` |
| Embedded investment line of a split (`InvestmentSplitDto`, `EMBEDDED_INVESTMENT_SPLIT_ACTIONS`) | BUY, SELL, the cash distributions, REINVEST and their refinements, MISC_EXPENSE | the same editor on the line; the split line's amount must equal the cash effect of section 4 | the same picker. The split line itself still holds no category |
| Scheduled trade, single and split | the schedulable actions, and on a split line those of the row above; ADD_SHARES and REMOVE_SHARES take neither | template lines (2.4) | template income category |
| Posting and per-occurrence override | as the schedule | the template's lines; an occurrence's dialogs do not edit them in this release, as they do not edit the commission today | the template's |
| QIF | BUY, SELL, the distributions, reinvestments, ROC | `O` becomes one FEE line | the row's `L` category (Quicken's, or the category half of Money's `Category\|[Account]`), mapped as any other category is, when it is the person's `income` category and the action takes one; one the person left unmapped is left off as before. A mapped category of another type is left off, the row imports with none, and the import result counts it (`incomeCategoriesNotFitting`, named on the summary). The import creates no category for this; a category the person chose to create in the mapping step is Expense unless its parent is Income, as every imported category is, so it is left off and counted. The import takes the category owner's lock shared as its transaction opens (7.5) (#2932) |
| CSV | buy, sell, reinvest, dividend, interest, capital gain | the commission column becomes one FEE line and an optional tax column one TAX line, on a distribution too (it is ignored there today) | none in the file |
| Money (`.mny`) | every mapped action | the row's commission becomes one FEE line | the row's category, when its type is `income` and the action takes one; a redemption's interest category goes to its accrued interest (below) |
| KMyMoney | Buy, Sell, Dividend, Yield, IntIncome, Reinvest | each expense split becomes one FEE line holding that split's category | the first income split's category |
| OFX | none (investment statements are not read) | | |
| Assistant action and MCP | every action | `charges` on the tool input; categories by id or name through the tools' existing category resolution | `incomeCategoryId` |
| Email receipt (trade profile) | BUY, SELL, DIVIDEND, REINVEST | the profile's one commission becomes one FEE line | none; the person adds it on the card or afterwards |
| Undo, backup restore, support backup | whatever was stored | restored verbatim with the row | restored verbatim |

Refused on every one of them: lines or an income category on SPLIT,
ADD_SHARES, REMOVE_SHARES and the transfer legs; an income category on BUY,
SELL and RETURN_OF_CAPITAL. A preview (the assistant's card, an MCP dry run,
an import preview, a schedule's projection) resolves its figures through the
same functions as the commit.

A Money trade's own category is placed by `placeTradeCategory`
(`backend/src/import/mny/map/trade-category.ts`, issue #3353), which knows
Money's seeded categories by their fixed `CAT.hcat`, the same in every language
and version:

| Money's category | On | Becomes |
| --- | --- | --- |
| The interest leg's, where the payout is a split with one leg of `amtInt` | a redemption with accrued interest | the companion's income category |
| Interest (134) or Tax-Exempt Interest (136) on the row itself | a redemption with accrued interest whose interest leg, if any, has no category | the companion's income category |
| Capital Gains (135) | a trade that closes a position | left off, listed as `defaultGainCategoryNotHeld`: Money's own default, with nothing to correct |
| any other | a trade that moves cash | left off, listed as `investmentCategoryNotHeld` |

A split the import keeps as Money wrote it has no companion: its interest leg
stays a ledger line with its own category, and an interest category no leg
holds is listed as `investmentCategoryNotHeld`.

An importer never refuses a row it can import for its lines or categories:
refusing a trade drops its shares and its basis. A file row with more lines
than the limit, or with a fee split of a negative amount (a refund no line can
state), keeps its one summed commission as it always did (one uncategorized FEE
line, none for a net rebate), and its categories are listed. A category it
cannot place (a trade's category, a second income category, an income split
read as a fee, a category of the wrong type after the import merges it into
the person's own) is left off the row and listed
(`investmentCategoryNotHeld`). The row and its amounts import unchanged. Every importer decides this through one function, `resolveImportedCharges`
(`backend/src/securities/investment-charges.util.ts`), which asks the same two
predicates the native writer asks; a commission a file states on an action
that takes no lines is kept as the legacy figure of section 11.2 and owns no
line. A distribution whose file states no amount and whose charges are above
the gross derived from its price is the one row an importer does not import:
its deposit would be negative, so QIF and CSV refuse the row (its savepoint
rolls it back and the file names it, `errors.securities.chargesExceedGross`)
and Money skips and names it (`chargesExceedGross`).

### 7.5 Transaction and locks

Lines, `commission`, the income category, the total, the cash row and the
holdings rebuild are written in the one `withScopedDb` transaction the write
already runs in. The order is the existing one with one addition:
`lockHoldingScope` first, then the category owner's shared advisory lock
(`lockCategoryOwnerShared`) when the request names a category, then the row
locks. A category type change takes only the category owner's lock, exclusive,
so the two cannot form a cycle (`docs/concurrency-and-idempotency.md` section
5). Derived state is invalidated after the commit, as today (INV-CACHE-001).

## 8. The category type rule

A charge line takes a category of type `expense`. The income category takes a
category of type `income`. A Transfer category fits neither.

Where it is enforced:

- **In the database.** One function,
  `assert_category_has_type(p_category_id uuid, p_required text, p_table text)`,
  called by `BEFORE INSERT OR UPDATE` row triggers on
  `investment_transaction_charges.category_id`,
  `investment_transactions.income_category_id` and their schedule counterparts
  of 2.4. It takes the category owner's shared advisory lock, the lock the
  existing `assert_category_fits_category_row` takes, reads the type under it
  and raises SQLSTATE 23514 with constraint name
  `category_type_fits_investment`, which the service layer answers as 400.
- **Against a later type change.** Two functions,
  `category_held_as_investment_charge(uuid)` and
  `category_held_as_investment_income(uuid)`, are consulted by
  `categories_sync_type` whenever a category's type changes: a category a line
  holds cannot leave `expense`, and one a distribution holds cannot leave
  `income`. The refusal is the existing `category_type_held`. The cascade to a
  subtree runs each descendant's own check, as it does today.
- **In the service, first.** The write asks the fit helper
  (`backend/src/categories/category-fit.ts`) inside its transaction before the
  first write, so the person gets a message that names the category. The
  helper gains two holders, `investmentCharge` and `investmentIncome`, and the
  type each requires is one constant there. A guard spec reads that constant
  and the trigger definitions in `database/schema.sql` and fails when either
  names a holder or a type the other does not.

The category must also be the caller's own, the check `loan_fees` makes for a
fee's category. A deleted category clears the line's or the row's reference
(`ON DELETE SET NULL`); the line and its amount stay. A delete or a reassign
with a target moves both columns (`moveInvestmentCategories`): a line only to
an Expense category and a distribution only to an Income one, a target of the
other type refused before anything moves; the undo and redo of the delete move
them back and again, and the delete dialog counts them as what a reassign
moves.

## 9. Reporting: one shared query

### 9.1 Name and shape

`investmentCategoryPostingsSql`, in a new file beside
`backend/src/common/investment-filter.util.ts`. It is a SQL fragment that
selects one row per **posting**:

- one per charge line that has a category, on a row that is not VOID;
- one per investment transaction that has an income category, on a row that is
  not VOID.

| Column | Value |
| --- | --- |
| `investment_transaction_id` | the owning row; the redemption, for its accrued interest |
| `charge_id` | the line, `NULL` for an income posting |
| `user_id` | the row's owner |
| `account_id` | the account the cash moved in: the linked cash row's account, or the split parent's for an embedded line; for a row with no cash effect, the row's own account |
| `transaction_date` | the investment row's date |
| `category_id` | the line's category, or the income category |
| `amount` | signed, in `currency_code` (9.2) |
| `currency_code` | the currency `amount` is in |
| `basis_charge` | `true` for a charge on a BUY, SELL, REINVEST or RETURN_OF_CAPITAL: the charge is also inside a basis or a gain (section 10) |

A posting has no payee and no tags.

### 9.2 Sign and currency

The ledger's convention (`docs/financial-semantics.md` section 1): positive is
money in, negative is money out.

- A charge posts `-amount`.
- A distribution posts `+gross`: `total_amount + commission` for a cash
  distribution, `reinvestedIncomeAmount` for a reinvestment.

So `NET_SPEND_AMOUNT` reads a charge as positive spending, a category nets
within itself (INV-REPORT-004), and nothing about a posting needs a second
sign rule.

Currency follows INV-FX-002. A row with a cash effect converts each posting at
its own `exchange_rate`, the rate that converted its cash row, rounded at the
settlement currency's money precision; `currency_code` is the settlement
account's. A row with no cash effect (a reinvestment) has no rate of its own
worth the name, since the column's default of 1 is not an observation: its
postings stay in the security's currency, and the consumer converts them as it
converts any row of that currency, through `resolveFxRate` on the row's date.

### 9.3 Composition with `investmentExclusionSql`

A category consumer's row set is two branches:

```text
ledger rows, filtered by investmentExclusionSql   (as today)
UNION ALL
investmentCategoryPostingsSql                      (new)
```

Nothing is counted twice, because the two branches cannot hold the same
money:

- The ledger branch excludes every linked cash row and every embedded
  investment split line by linkage, whatever category it stores. That is
  INV-REPORT-001, and this spec extends it to the consumers that select by
  category id and apply no exclusion today (budgets, category detail, grouped
  totals, insights), which is what makes it true for a cash row an earlier
  Money or KMyMoney import categorized (section 11.4).
- The postings branch reads only investment rows and their lines.
- An embedded investment split line holds no category, as today.

A source scan holds both halves: every query that reads a per-category figure
from the ledger carries the exclusion and unions the postings, or is named in
the scan as a surface that is not a category figure.

A posting is filtered as a ledger row is: by date, by `account_id` (a budget's
excluded accounts, a report's account filter, a delegate's readable accounts)
and by category. The securities-sleeve predicate is not applied to a posting:
a posting is not a sleeve row.

### 9.4 Consumers

Every surface that answers a figure per category, or a total of income or of
expenses that is the sum of such figures:

- `SpendingReportsService`: Spending by Category (and its aggregates),
  Monthly Spending Trend, through the shared spending row set.
- `IncomeReportsService`: Income by Source, Income vs Expenses (and its
  aggregates and windows).
- `MonthlyCategoryBreakdownService`, `CashFlowSankeyService`,
  `ComparisonReportsService`, `AnomalyReportsService` (category spikes),
  `TaxRecurringReportsService.getTaxSummary`, and through them Monthly
  Comparison.
- Budgets: `queryCategorySpendingBuckets`
  (`backend/src/budgets/budget-spending.util.ts`), which every budget summary,
  alert, digest, period close, trend, health and activity figure reads, and
  `BudgetGeneratorService.getSpendingByCategory`.
- `CategoryDetailService` (the category page's stats, account breakdown and
  largest row).
- The custom report engine (`ReportsService.getFilteredTransactions`), which
  receives postings as rows of its own.
- `TransactionAnalyticsService`: grouped totals by category, the LLM grouped
  breakdown and the period comparison.
- `InsightsAggregatorService.getSpending`.
- The assistant and MCP tools that read the above (`generate_report`,
  `list_transactions` breakdowns, `compare_periods`, `get_budget_status`), with
  no query of their own.

Not consumers: a figure grouped by payee or by tag (a posting has neither),
Recurring Expenses, Bill Payment History, the Uncategorized list and summary,
Duplicate Transactions, the register and its running balance, transaction
search, bulk updates and transaction rules (they act on ledger rows), and the
forecast baseline. An uncategorized charge and an uncategorized distribution
are postings nowhere and are not an "Uncategorized" bucket.

A consumer that lists the rows behind a category figure lists a posting as its
investment transaction (the action, the security, the line's memo), opening
the investment editor. The count behind a figure and the list it opens are one
row set.

## 10. The double view

A categorized charge on a BUY, a SELL, a REINVEST or a RETURN_OF_CAPITAL is
reported in two kinds of figure:

1. as an expense of its category, in every consumer of 9.4;
2. inside the cost basis (BUY, REINVEST, RETURN_OF_CAPITAL) or the realized
   gain (SELL, and every later sale of what a BUY bought).

This is accepted. It is stated as an invariant (INV-CHARGE-006) so that it
stays a disclosed fact rather than an accident:

- **No figure adds the two.** No surface sums a category expense with a
  realized gain or an unrealized result.
- **A category changes no investment figure.** Giving a line a category, or
  taking it away, moves no basis, no proceeds, no gain and no balance.
- **Each side says so.**

| Surface | What it discloses, and from what |
| --- | --- |
| Realized Gains report; the capital gains series of the Dividend Income report; security detail (the Fees row, relabelled Fees and taxes); the investment report's Commissions column and Gain; the investment transaction history report; a custom report's pivot table with realized gains | a fixed note: gains and cost basis are after fees and taxes, and a categorized charge also appears in category reports |
| Spending by Category, Monthly Category Breakdown, Income vs Expenses, Cash Flow, the category page, every budget view of a line whose category received one | `tradingCharges`: the part of the figure whose postings have `basis_charge`, in the figure's own currency, shown as "of which X is also inside your investment gains" when it is not zero |
| The assistant and MCP shapes of the above | the same `tradingCharges` field, and a sentence in the tool description |

A charge on a cash distribution is in no basis and no gain. It is not a double
view, and `basis_charge` is `false` for it. What that pair needs instead is a
name on each figure: a categorized distribution appears at its gross in Income
by Source and in the Dividend Income report, and at its net in a return
(section 5.3). A surface that shows a result beside an income figure labels
the income "before fees and taxes".

Test obligation: one fixture (6.1 and 6.2) asserted three ways. The realized
gain is 174.75 with no line categorized and with every line categorized; the
four category figures sum to 25.25 with `tradingCharges` of 25.25; and each
surface in the table renders its disclosure.

## 11. Rows written before this feature

### 11.1 What each writer stored

An audit of every path that writes `investment_transactions`, read on
2026-12-01. "Ignored" means `deriveInvestmentTotal` left the commission out of
the total and the cash row.

| Writer | A distribution with a commission `c` | A trade with `c` | Can a migration identify it? |
| --- | --- | --- | --- |
| API, the form, bulk create, the assistant, MCP | `c` stored and ignored: total and cash are the amount as sent. The form shows no commission field on a distribution, so `c` is 0 unless a client sent one | BUY `+c`, SELL `-c`; REINVEST total 0 | no: `action_history` is pruned and does not say which |
| Embedded split line | `c` stored and ignored; the split amount is `(q or 1) * p * rate` | as above | yes: `transaction_split_id` |
| Scheduled posting | `c` never reaches the posted row | passed through | no |
| Email receipt, booked from its card | **net**: the stated total, else `q * p - c`. `docs/specs/email-receipt-dividend-trades.md` section 4 defines the gross as the total plus the commission | BUY and REINVEST `+c`, SELL `-c` | yes: `email_receipts.investment_transaction_id` on a receipt whose `email_trade` request was applied. A receipt a person linked to an existing row (`trade_linked`) is not a booking |
| QIF | with a `T` amount: the total and the cash are `T`. Without one: `q * p + c`, the commission **added** | the file's amount kept | no |
| CSV | the commission column is ignored on a distribution: `c` is 0 | passed through | no |
| Money (`.mny`) | with a row amount: the total and the cash are that amount. Without one: `q * p + c`, **added** | the row amount kept | no |
| KMyMoney | total = the **gross** (the income splits); `c` = every expense split summed, their categories dropped; the cash row = the **net** asset split. So cash differs from total by `c` | consistent with section 4 | by shape: the cash row disagrees with the total by exactly `c` |
| Accrued-interest companion, demo seed, `transferSecurity` | `c` is 0 | `c` is 0 | not needed |
| The transfer edit (`updateLinkedTransfer`) | not applicable | copies a sent `commission` onto both legs, with a total of 0 | by action |

### 11.2 The rule, per source

The migration moves no balance and rewrites no cash row. It never decides a
row's source from a guess: each rule below reads a column.

| Rows | Becomes |
| --- | --- |
| Any line action with `commission = 0` | no line |
| BUY, SELL, REINVEST with `commission > 0`, from any source | one FEE line of that amount, no category. Nothing else changes: their arithmetic already is section 4's |
| A cash distribution with `commission > 0`, booked from an email receipt | one FEE line. The total already is the net, so the reported income becomes the gross the email stated: `total + c` |
| A cash distribution with `commission > 0` whose linked cash row equals `(total - c) * rate` and not `total * rate`, at the cash currency's money precision (the KMyMoney shape) | one FEE line, and `total_amount` becomes `total - c`, so the total agrees with the cash row that is already there. Reported income stays what it was, the gross. The price is untouched |
| Every other cash distribution with `commission > 0`: the API, the form, the assistant, MCP, an embedded split line, QIF, Money, a row with no cash row, and anything the two rules above did not match | 11.3 |
| SPLIT, ADD_SHARES, REMOVE_SHARES and transfer legs with `commission > 0` | untouched: no line, and the stored `commission` is left as it is. It is read exactly as it is read today, and a later write may resend it unchanged but not change it (7.2) |
| Any action with `commission < 0` (a rebate the QIF or KMyMoney importer read from a file) | untouched: no line, because a line's amount is never negative. The figure is read exactly as it is read today, including by the gross of a distribution, which is lower by it. A write that states no commission keeps it; one that states a commission replaces it by the rule of 7.2. The importers keep writing such a row with no line |

### 11.3 A distribution whose source cannot be determined

For these rows two stored facts stand: the cash row says the deposit was the
total, and the row says a charge of `c` was recorded. Whether the amount the
writer was given was the gross or the net is not recoverable, and for the two
importers that added the commission it was neither.

The rule keeps both stored facts and derives the rest:

- One FEE line of `c`, no category, with `needs_review = true`.
- `total_amount` and the cash row are untouched.
- The row's gross is therefore `total + c`, by the one definition every row
  uses. **Its reported income rises by `c`**, and nothing else moves: no
  balance, no basis, no return (returns read the net), and no fee figure (the
  security detail and the investment report already count `c`).

How the reader is told:

- The investment editor shows a note on such a row: the charge was recorded
  before a distribution's charges reduced its amount; the deposit of the
  stored total was kept; the gross now reads as the deposit plus the charge;
  and the three repairs. Keep it (the deposit was the net). Lower the net by
  the charge (the amount was the gross; this moves the cash by `c`). Remove
  the line (no charge was paid).
- The brokerage register marks the row, the investment transaction list takes
  a `needsChargeReview` filter, and a notice above the register gives the
  count and opens the filtered list while the count is above zero.
- Saving the row through any path that states its `charges` clears
  `needs_review` on its lines. Nothing else clears it. Beside the migration,
  two paths that bring back a row written before charge lines set it, by this
  same rule: a restore of a backup older than the table, which runs the
  migration's backfill on the restored rows, and an undo of a delete whose
  snapshot predates the table and holds a cash distribution with a
  commission.
- A parent edit tears its embedded investment rows down and recreates them.
  A split line states its `charges` (an empty list included) and its income
  category only when they differ from what the row stored, when the line is
  new or moved to another action or security, or when the split holds, or
  opened with, another line of the same security and action, which the carry
  below cannot tell apart (`investmentSplitPayload`,
  `frontend/src/components/transactions/split-rows.ts`); otherwise it resends
  the stored `commission` at four places. Stating the lines clears their
  review marker, so a split with two such lines loses it on its next save. The recreated row resolves
  that against the lines of the row it replaces (`readEmbeddedSeriesCarry`),
  by the rule of 7.2, so a commission resent unchanged puts the lines back as
  they were, categories, income category and review marker included. The row
  it replaces is the same security, action, quantity and date, or failing
  that the first remaining row of the same security and action
  (`takeCarriedCharges`), so an edit of the parent's date or of the line's
  quantity keeps the lines too.
- An embedded split line of this shape is recomputed from its price and
  commission whenever its parent is saved. The split editor therefore loads it
  at the gross its stored total and commission come to
  (`embeddedLineEntryPrice`, `frontend/src/lib/investment-actions.ts`), so an
  unedited save sends back the amount the line stored.
- The pull request that ships the migration reports the count of rows under
  each rule of 11.2 from a database with real history, and the release note
  says where the review list is.

### 11.4 A category already on a linked cash row

The native writer never puts a category on the cash row it generates. The
Money and KMyMoney importers do: the Money row's own category, and for
KMyMoney the first income split's. Those rows are excluded from the built-in
reports by linkage today, and counted by the consumers that select by category
id (budgets, the category page, grouped totals), which contradicts the note in
INV-REPORT-001 that those consumers cannot admit a cash leg.

- **Moved when it can be stated in the new model:** the cash row of an income
  action whose category is of type `income`. A migration copies it to
  `income_category_id` and clears it on the cash row. That migration ships
  with the posting query of section 9, in phase 3, and not with the column in
  phase 2: until the query exists nothing reads `income_category_id`, and the
  consumers that select by category id count the cash row today, so moving it
  earlier would drop those distributions from budgets and the category page
  for the releases in between.
- **Left stored otherwise** (a category on a trade's cash row, or one of
  another type): not rewritten, and inert, because 9.3 excludes every linked
  cash row from every category consumer by linkage.
- From this release the importers write no category on a linked cash row. A
  file category the model cannot hold is listed in the import summary.

The effect on a budget: a distribution Money categorized keeps counting, now
at its gross through the posting. A trade's cash row that a budget line
counted stops counting, the answer the built-in reports already give.

### 11.5 Schedules written before this feature

The rule is that a migration does not change what a schedule posts.

- A BUY, SELL or REINVEST template with `investment_commission > 0`: one FEE
  template line.
- A cash distribution template with `investment_commission > 0`, on the
  schedule or on a scheduled split line: the column is set to 0 and no line is
  written. Posting never applied it to the posted row's amounts, so keeping it
  as a line would lower every future deposit. Override JSON is treated the
  same way. The migration's pull request reports the count.
- The split-line half of that rule ships with phase 2, in
  `backfill_investment_charge_lines`, and not with the schedule tables of
  phase 6: a scheduled split line's cash is computed by
  `computeInvestmentCashImpact`, which takes a distribution's commission off
  from phase 2 on, so a commission left on such a line (on the schedule or in
  an override's lines) would have changed what the schedule posts in the
  releases between the two. A single distribution schedule never passes its
  commission to the posted row and waits for phase 6.

## 12. Missing-data policy

| Situation | Answer |
| --- | --- |
| A line with no category; a distribution with no income category | no posting. It is not unknown: the figure simply has no category part. Never an "Uncategorized" bucket |
| A row whose stored `exchange_rate` is zero or negative | a row that moved cash in the security's own currency needs no rate and posts as any other. A cross-currency one posts its amount in the security's currency with no own rate, and the consumer converts it as it converts any row of that currency on that date (INV-FX-002's fallback): at the market rate, or not at all, in which case its figure is incomplete through the consumer's existing gap report (the total `null`, the partial sum in its own field, the missing pair named). Never dropped and never counted as zero. Built in phase 3 (#2657) in place of a `NULL` amount, which every consumer would have had to carry to a message of its own |
| A reinvestment in a currency other than its account's with no rate on or before its date within `FX_MAX_RATE_AGE_DAYS` | unknown through `FxAggregate`, naming the pair and the date; never converted at 1 |
| A reinvestment with neither a total nor a price | no income, as today, and so no income posting; its charge postings still post |
| A category deleted from under a line or a distribution | the reference is cleared; the amount stays in `commission` and in no category |
| A row with no lines and `commission = 0` | zero charges. Zero is a known answer, not a missing one |
| A row marked `needs_review` | reported by the one definition (11.3); the marker is disclosed where the row is shown, and the row is not withheld |
| A legacy non-zero `commission` on an action that takes no lines | read as today, in no line and no posting |
| `tradingCharges` when its figure is `null` | `null` |
| `grossAmount` on an action that is not a cash distribution | `null`, meaning not applicable |

## 13. Where each surface reads it

| Surface | Reads |
| --- | --- |
| Holdings, cost-basis lots, realized gains, capital gains, net worth cost basis, invested capital flows | `commission` and `total_amount`, unchanged |
| Security detail fees; the investment report's Commissions | `commission`, unchanged in value; relabelled Fees and taxes |
| Income figures | `investmentIncomeAmount`, the gross (5.3) |
| Returns and results | `investmentIncomeReceived`, the net (5.3) |
| Category reports, budgets, the category page, custom reports, the assistant and MCP category tools | `investmentCategoryPostingsSql` (9.4) |
| Investment transaction form | a charge-line editor in the place of the Commission / Fees field, on every line action, including the distributions that show no such field today: kind, amount, category (expense categories only), memo, add and remove. An income category picker (income categories only) on an income action. Gross, charges and net for a cash distribution |
| Brokerage register, both styles | a row's charges total and its income category; the `needs_review` marker |
| Embedded investment line in a split | the same editor and picker; the line's amount is the cash effect |
| Scheduled trade form, Post and override dialogs | the template's lines and income category; the dialogs show them read-only |
| Import wizard | CSV: an optional tax column beside the commission column. The summary lists file categories and rows the model could not hold |
| Assistant confirmation card, MCP preview, email trade card | each line and the income category, from the same resolver as the commit |
| Linked cash row in a cash register | unchanged: one row, the Investment badge in the category column, no lines |
| Undo, backup, restore, support backup, account and user deletion, demo reset | the lines travel with their row; each registry that lists `loan_fees` lists the two new tables |

## 14. The description as the cash payee (sub-issue 9)

Separate from charges and listed here because it is a phase of the same plan.
A user preference, off by default, makes the linked cash row's payee text the
investment transaction's description when it has one, and the generated label
(`formatInvestmentCashPayeeName`,
`backend/src/securities/investment-cash-payee.util.ts`) otherwise. That
function stays the one place the text is decided, for the native writer and
both importers that call it. Changing the preference rewrites no stored row; a
row takes the new text when it is next written.

## 15. Test matrix

The files are named in the plan. Each row is an obligation on the phase that
builds it.

| Case | Kind |
| --- | --- |
| Every `InvestmentAction` member maps to a row of section 4, in both layers | unit |
| The three functions of 5.1 for every base action; charges above the gross refused; `C = G` | unit |
| The update table of 5.2: total changed, price changed, only charges changed (the SELL of 6.8), nothing changed | unit and service |
| Examples 6.1 to 6.5 and 6.7 through the real writer: stored total, cash row, balance, holdings, realized gain, income | PG integration |
| Example 6.6: the cash row and every posting at the row's own rate, with a different market rate in the table | PG integration |
| The legacy `commission` table of 6.9 on the API, an embedded split line, a schedule, the assistant and MCP; the ambiguous refusal wrote nothing | service, and PG integration for the refusal |
| Every refusal of 7.3 on every entry point of 7.4, each asserted to have written nothing | PG integration matrix |
| `commission` equals the sum of the lines after create, update, replace, undo and restore; the deferred trigger refuses a direct write that breaks it | PG integration |
| The category type triggers on all four holders; a type change refused while held, through a parent too; a race of a type change against a line write | PG integration, two connections |
| The fit constant against the triggers in `database/schema.sql`, both directions | source scan |
| Postings: sign, currency, VOID, uncategorized, account filter, a budget's excluded accounts | PG integration |
| Nothing twice: one fixture of trades and distributions answers the same category totals from every consumer of 9.4, and a categorized imported cash row counts in none | PG integration |
| Every per-category ledger query carries the exclusion and the postings branch | source scan |
| The double view of section 10, three ways | PG integration and component tests |
| Income is the gross and a return the net: the dividend of 6.3 in the Dividend Income report, the period result and the investment report | unit and PG integration |
| The migration rules of 11.2, 11.4 and 11.5 on a seeded database, one row per rule; balances identical before and after | PG integration and `scripts/verify-schema.sh` |
| `needs_review`: set by the migration only, cleared by a save that states lines, listed by the filter, counted by the notice | service and component tests |
| Form: the editor, the remainder line of 5.2 typed keystroke by keystroke, gross and net last-edited-wins, pickers limited by type | component tests |
| Schedules: the projection, the Post dialog and the posted row agree for a template with lines | unit and PG integration |
| Imports: one fixture per format with a fee and a tax on a trade and on a distribution; a KMyMoney dividend keeps both categories | unit, per importer |
| Assistant, MCP and email: preview equals commit | service |
| Undo and backup round-trip a row with three lines and an income category | PG integration |
| A dividend with two taxes and an income category entered in the form, seen in the register, a category report and a budget | E2E |

## 16. Out of scope

- Charges on the accrued-interest companion of a redemption, and a picker for
  the income category of accrued interest. Only a Money import sets one (7.4,
  issue #3353); interest entered by hand or read from KMyMoney stays investment
  income and reaches no category report.
- Editing an occurrence's charge lines in the Post and override dialogs.
- Tax fields in email trade profiles: a profile reads one commission.
- Investment statements in OFX; the Money action code for a return of capital.
- Tags and payees on a charge line.
- Tax reporting built on the kind.
- Repairing rows imported in the shape issue #2436 describes.

## 17. Choices this specification makes

The design agreed on #2481 settles the model. These are the points it left to
this document, with what was chosen and what was set aside. Each is a
maintainer decision to confirm.

1. **A legacy distribution whose source cannot be determined keeps its deposit
   and its charge, and its reported gross rises by the charge (11.3).** Set
   aside: dropping the commission (loses a recorded figure and lowers the fee
   totals that already count it); lowering the total (moves a balance, perhaps
   a reconciled one); a second income formula that leaves unreviewed charges
   out (every income reader, in SQL and in TypeScript, would carry the
   exception for good).
2. **The KMyMoney shape is recognised by its figures, not by a source column
   (11.2),** because no column records an import.
3. **A category on a linked cash row is moved when it is an income category on
   an income action, and otherwise left stored and excluded by linkage
   (11.4).** This changes what a budget counts for a trade's cash row that a
   Money or KMyMoney import categorized.
4. **A return of capital reduces the basis by the net (section 4),** so no
   replay changes.
5. **A REINVEST's charges stay in its basis and its income (section 4),**
   whatever their kind, so no replay changes.
6. **The kind never changes the arithmetic (section 1).**
7. **Income is the gross and a return is on the net (5.3).**
8. **When only the charges change, the principal is held (5.2),** rather than
   re-deriving the total from the stored price.
9. **The server never writes a remainder line; the form does (5.2).**
10. **The schedule's amount stays the deposit (2.4),** so no forecast changes,
    and a distribution template's unapplied commission is cleared (11.5).
11. **Schedules store template lines in a table of their own (2.4)** rather
    than in JSON, so a category reference has a foreign key.
12. **The limit of 20 lines, a zero-amount line accepted, a memo of 255.**
13. **Payee and tag figures, Recurring Expenses and the Uncategorized bucket
    do not read postings (9.4).**
14. **`tradingCharges` is an amount, not a flag (section 10).**
15. **The importers change what they store for a distribution (7.4).** A QIF
    or Money row with no amount derives `q * p - c` where it derives
    `q * p + c` today; CSV stops ignoring the commission on a distribution and
    gains an optional tax column; KMyMoney stores the net as the total and
    keeps each expense split's category.
16. **A posting's drill-down opens the investment transaction, not its cash
    row (9.4).**

Phase 2 added these points while it was built, each reported in its pull
request: a negative `commission` is outside the equality of 2.3 and owns no
line (11.2); a commission resent at four places is the stored one (7.2); the
split-line half of 11.5 ships with phase 2; the commit check's triggers ship a
release after the writers (2.3); and the cash-row category move of 11.4 ships
with its reader in phase 3.

Phase 7 (the importers, issue #2661) added these points, each reported in its
pull request: a category an importer cannot place is left off and listed, not
the row refused (7.4), because refusing a trade drops its shares and its basis
and the database's type check would otherwise roll a whole import back for a
merge the person did not choose row by row; a KMyMoney row of more than 20 fee
splits, or with a fee split of a negative amount (a refund), keeps its one
summed commission and no categories, listed, rather than merging lines or
being refused (7.4, 11.2); a KMyMoney fee split of zero is no line; a CSV
distribution's amount is the net deposit, and its commission and tax columns
add to it to give the gross; the cash row an importer writes holds no category
from this phase on, so until phase 3 ships an imported distribution's income
counts in no category figure, as a distribution entered in the form already
does.

Phase 8 (the assistant, MCP and email receipts, issue #2662) added these
points, each reported in its pull request: a tool names a category by name
(or `Parent: Child`) or by the id of one of the caller's own categories,
resolved among the caller's own only, so another person's id is unknown, and
the type is refused by id by the preview and the commit (7.4, INV-CHARGE-004);
a signed card carries `charges` and `incomeCategoryId` only when the request
stated them, so a request that states only `commission` is resolved against
the row's lines at the commit exactly as the preview resolved it (7.2), and a
line it did not mention keeps its review marker (11.3); an email profile's one
commission is one FEE line on a dividend too, as 7.4 says, though the issue
asked for a TAX line there (a profile reads no tax field, section 16).

One finding is reported rather than chosen: INV-REPORT-001's entry says the
consumers that select by category id cannot admit a generated cash row because
it has no category. The Money and KMyMoney writers give it one (11.4), so
those rows count in a budget today and not in Spending by Category. This
specification closes it in phase 3; the entry itself is left as written until
then.
