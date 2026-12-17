# Estimated scheduled amounts

Specification of the **Estimate** option on a scheduled transaction (issue
#2096): instead of a typed amount, every occurrence is priced from the payee and
category's payment history, month by month, so a bill that costs more in winter
is forecast as costing more in winter. Agreed with the maintainer on the issue
on 2026-11-10; the answers are restated in section 9 so this document stands
alone.

It shipped in PR #2103 (2eb55970a): migration
`20261110022803_scheduled_amount_is_estimated.sql`, the estimate service, the
form, the forecast and the occurrence surfaces, held by INV-OCCURRENCE-004.
Follow-ups refused the estimate form's silent no-ops (09fbb9425), admitted a
season or a trend only when the history shows it (488c6ca54), and specified
estimated scheduled transfers (86f8a7b8f, section 10). The plan and its task
list are retired; this document is kept as the specification the code is held
to.

## 1. Goal

- The New/Edit Scheduled Transaction form offers an **Estimate** toggle between
  **Amount** and **Reference Number**, in single-transaction mode only. When on,
  the Amount input is disabled and says the amount is worked out from payment
  history, and shows the next occurrence's estimate when there is one.
- Each occurrence is priced at the estimate for the month it falls in. A person
  sees the estimate for any month in the occurrence editor and in the Cash Flow
  Forecast chart's tooltip, where an estimated occurrence is marked as one.
- An occurrence stays editable as before. An override that states an amount is
  that occurrence's amount, and no later estimate touches it.
- Posting prefills the occurrence's estimate in the Post dialog, editable as
  before. An estimated schedule is never auto-posted.
- The estimate follows new payments: it is computed on every read, never stored
  per occurrence.

## 2. Which schedules can be estimated

An estimated schedule (`scheduled_transactions.amount_is_estimated`) is a plain,
single-category schedule with a payee and a category, in its account's currency
or entered in another (issue #2458, section 11), or a transfer to another
account (issue #2164, section 10):

| Shape | Estimate on create / explicit update | Flag already on, update changes the shape |
| --- | --- | --- |
| Split, investment | refused (`estimateRequiresPlain`) | flag dropped, like the foreign-currency trio |
| Foreign-currency amount (`original_currency_code`) | estimated in that currency (section 11) | kept, the estimate moving to the new currency |
| Transfer with no destination | refused (`estimateRequiresTransferAccount`) | refused when this request clears it, or switches between a transfer and a transaction without the new kind's basis |
| Auto-post on | refused (`estimateNoAutoPost`) | refused |
| No payee id or no category | refused (`estimateRequiresPayeeAndCategory`) | refused when this request clears it; a payee or category gone on its own leaves the schedule editable (status `no-basis`) |

A loan or payroll bill is a split and so never qualifies. The refusals run
before anything is written (`ScheduledTransactionsService.assertEstimatable`).
The auto-post cron also skips the flag in both of its candidate reads and under
the lock (`requireActiveAutoPost`), so no path posts an estimate unattended. A
CHECK constraint is not added in the expanding migration: a pod of the previous
release could still turn auto-post on during a rolling deployment
(`docs/database-migrations.md`, "narrow a type or add a CHECK"). A category
deleted later (`ON DELETE SET NULL`) leaves the schedule estimated with status
`no-basis` (section 5).

The refusals read the row from before the update's transaction, so two
concurrent edits, one turning auto-post on and one turning the estimate on, can
leave a row with both set. Nothing posts it: both auto-post candidate reads
filter `amount_is_estimated` and the under-lock `requireActiveAutoPost` check
refuses it. The row only reads oddly until the next edit refuses the pair; the
CHECK constraint in a later contract migration closes it.

In the form, the toggle is disabled for a delegate (the reason in its tooltip),
so a delegate's toggle is not dropped silently. The currency picker stays
available while estimating: a switch of the entry currency moves the estimate
into it (section 11) rather than turning it off.

## 3. Which payments count

`ScheduledAmountEstimateService.loadHistory`, one statement per read for every
estimated schedule in it:

- The user's transactions with the schedule's `payee_id` and, on the row or on
  one of its split lines, its `category_id`. Transfers, transfer lines and
  investment cash (`investmentExclusionSql`) are excluded; so is `VOID`.
- Dated after today minus 24 months (`ESTIMATE_HISTORY_MONTHS`, the day clamped
  to the month's end) and on or before today. A future-dated row is not a
  payment yet.
- Any account. A payment in another currency is converted into the schedule's
  currency at the **current** rate, the newest stored on or before today
  (`ExchangeRateService.getRateForDate(from, to, today, { fetchMissing: false })`:
  this runs on every list read, expansion and reminder pass, and the daily
  refresh stores the currencies accounts are held in), at the schedule
  currency's money precision. No rate for one payment makes the whole estimate
  unknown (`missing-rate`, with the pair named): the mean of the rest would be
  another bill's mean.
- Only payments on the history's dominant side of zero (the sign of the
  window's sum, the newest payment's when the sum is zero): a refund from the
  biller is not a bill. A zero payment carries no amount and is dropped.

## 4. The estimate for one month

`backend/src/scheduled-transactions/amount-estimate.ts`, pure. The estimate
is a **level**, a **seasonal index** and a **trend**, each admitted only when
the history shows it, so a flat bill stays flat and a price change is the
price from then on (review of the first version: a two-year history was read
as seasonal whatever its shape, and a price step as both a season and a
trend).

Each payment is placed by its calendar-month offset from today's month: 0 to
11 is the latest year, 12 to 23 the one before.

1. **Seasonal index.** Per year, a calendar month's mean over the mean of that
   year's monthly means, so a price change between the years cancels out. The
   history is **seasonal** only when each year holds at least four months
   (`ESTIMATE_SEASONAL_MIN_MONTHS`, a quarterly bill), each year's index
   strays at least 10% from 1 somewhere (`ESTIMATE_SEASONAL_MIN_SPREAD`), and
   the months both years hold agree with a correlation of at least 0.6
   (`ESTIMATE_SEASONAL_MIN_CORRELATION`). A flat bill does not vary; a price
   step varies in one year only. The index used is the two years' average.
2. **Level.** What a month of index 1 costs at the latest price. With
   neither a season (step 1) nor a trend (step 3), the mean of every payment
   in the latest year (`ESTIMATE_LEVEL_YEAR_MONTHS`, after today minus 12
   months, the day clamped as the window's), so one unusual payment moves the
   estimate by its share of the year rather than a third. With a season or a
   trend, or when the latest year holds no payment, the mean of the newest
   three payments (`ESTIMATE_RECENT_PAYMENTS`), each divided by its month's
   index (1 when not seasonal), which the pattern then shapes or grows.
3. **Growth** `g`. Over the offsets `k` holding a payment at both `k` and
   `k + 12`, the sum of the latest year's monthly means over the earlier
   year's, minus one, only when at least three months compare
   (`ESTIMATE_MIN_GROWTH_MONTHS`) and their per-month ratios agree within a
   standard deviation of 0.1 (`ESTIMATE_GROWTH_MAX_DISPERSION`): a trend moves
   every month alike, a step moves some and not others and is already in the
   level. Clamped to [-50%, +100%].
4. For an occurrence falling in month `M` (the date it falls on, an override's
   moved date included): `level x index(M) x (1 + g)^(months from the newest
   payment to M / 12)`, `basis: "seasonal"` when the index holds `M`,
   `"recent"` otherwise.
5. Rounded to the currency's entry places (`currencies.decimal_places`): an
   estimate is a figure a person would have typed. The amount is per payment,
   not per month, so a weekly bill's estimate is one week's payment.

Worked examples, all from `amount-estimate.spec.ts` with today 2026-11-09 and
one payment on the 5th of each month from December 2024:

| History | Month | Estimate |
| --- | --- | --- |
| -100 (Jul), -110 (Aug), -120 (Sep), -130 (Oct 2026) only | any | (-100 - 110 - 120 - 130) / 4 = -115, the year's mean |
| -100 (Jan), -110 (Mar), -120 (Jun), -130 (Sep 2025) only | any | (-110 - 120 - 130) / 3 = -120: no payment in the latest year |
| -10 every month | any | -10: no season, no trend |
| -10, then -15 from May 2026 (24 or 13 months) | 2026-12 to 2027-11 | (5 x -10 + 7 x -15) / 12 = -12.92: the year's mean; no season, no trend |
| -100, then -105 every month from Dec 2025 | 2027-11 | -105 x 1.05 = -110.25 |
| heating shape (Jan 200 ... Jul 50), latest year 10% dearer | 2027-01 | -220 x 1.1^(2/12) = -223.52, seasonal |
| same | 2027-07 | -55 x 1.1^(8/12) = -58.61, seasonal |
| same | 2027-11 | -165 x 1.1 = -181.50, seasonal |

## 5. Missing data

`ScheduleAmountEstimateStatus`; every status but `estimated` leaves every
estimated occurrence's amount **unknown** (`null`, `complete: false`, direction
`null`), never the stored `amount`:

| Status | Meaning | What the person is told |
| --- | --- | --- |
| `estimated` | the history produced one | the estimate, labelled as one |
| `no-basis` | no payee or no category to match on | choose a payee and a category |
| `no-history` | no counted payment in the last 24 months | no payments to the payee in the category yet; enter this occurrence's amount |
| `missing-rate` | a payment's currency has no current rate | the pair (`from` to `to`) and that the rate is added on the Currencies page |

An unknown occurrence withholds every total it belongs to, as any unknown
occurrence does (INV-OCCURRENCE-003's aggregation rule). Posting one with no
amount entered is refused (`estimateUnknown`); the Post dialog asks for it.

## 6. Overrides, the snapshot and posting

- An override that states an amount, or carries split lines, governs its
  occurrence; `estimated` is false on it. An override that states only a date,
  category or description follows the estimate for the month it falls in.
- The occurrence editor prefills the estimate and says that saving it
  unchanged sends no amount, so the occurrence keeps following the estimate;
  "Keep this amount" pins the shown estimate as the occurrence's own amount
  instead. A changed amount is stored like any other override.
- `scheduled_transactions.amount` is a snapshot: on create and update it is set
  to the next occurrence's estimate when that is known (the sent amount is kept
  otherwise), and after each post it follows the new next occurrence
  (`refreshEstimateSnapshot`, a post-commit step writing only that column while
  the row is still estimated). No surface shows it for an estimated schedule.
- The posting's under-lock basis check (`sameScheduleMutationBasis`) compares
  the payee as well for an estimated schedule: the estimate prepared before the
  lock is that payee's.
- `post()` without an inline amount and without an amount-stating override
  posts the estimate for the occurrence's month, computed by the same service
  the bills list read.
- The Bill Payment History report matches an estimated bill's payments by its
  payee, its category (the row's, or a split's line in it, counted at the
  line's amount) and its direction rather than inside the snapshot's 20% band,
  since the amount varies by design: a refund from the biller or another
  purchase from it is not a payment of the bill. A zero snapshot (an estimate
  saved before any history) assumes no direction.
- Undo restores `amount_is_estimated` with `auto_post`
  (`ActionHistoryService` `ALLOWED_COLUMNS`), so undoing the edit that switched
  the estimate on cannot leave an estimated schedule auto-posting.

## 7. Surfaces

Server: `ScheduledOccurrenceService.expand` prices each estimated occurrence
(`priceEstimatedOccurrences`) and marks it `estimated` with its
`estimateStatus`, so every occurrence consumer (budgets, bill reminders, the AI
forecast, the balance forecast, `GET /scheduled-transactions/occurrences`, the
AI assistant and MCP, whose items carry `amountEstimated`) reads the same
figure. `findAll` sends `amountEstimate` (status, one amount per month from the
earlier of the month before today's and the next due month, at most 24 months
back, through 24 months ahead; payment count, the level's rule (`levelRule`,
`year` or `recent`) and how many payments it averages (`levelPaymentCount`),
whether it is seasonal, newest payment date, growth, missing pair), sets `effectiveAmount` to the next occurrence's estimate and each
amountless override's `effectiveAmount` to its own month's. The rule for which
occurrence follows the estimate is `occurrenceFollowsEstimate` on each side.
`GET /scheduled-transactions/amount-estimate/:accountId?payeeId&categoryId` is
the form's preview, through the same service.

The history spans every one of the owner's accounts, so a delegate (an acting
session) is refused the preview, cannot turn the estimate on or off (the key is
dropped from its create or update) and cannot change an estimated bill's payee
or category (`estimateBasisOwnerOnly`), and `findAll` withholds `paymentCount`,
`levelPaymentCount` and `latestPaymentDate` from one (`null`): the delegate sees the bill's figures, as
they would a typed amount, but not when or how often the owner paid. The AI
forecast prompt and the bill reminder email label an estimated amount, and an
unknown estimate there is not called a missing rate (the prompt names the
status). The `list_upcoming_bills` descriptions, assistant and MCP, describe
`amountEstimated`.

Client: `estimatedOccurrenceAmount` (`frontend/src/lib/scheduled-effective-amount.ts`)
is the one reader of `amountEstimate`; the cash-flow forecast, the Post dialog,
the occurrence editor and the occurrence picker read the month's estimate
through it, and the bills list, the forecast tooltip, the dashboard's
Upcoming Bills and the Upcoming Bills report label the figure as an estimate.
The account balance forecast reports an unknown estimate as `unknownEstimate`,
naming the pair when a payment's currency has no rate. The Bills page's monthly
totals use the estimate's typical month over the year ahead
(`estimatedTypicalAmount`). The bills CSV export carries the figure without a
marker.

## 8. Test matrix

| Claim | Test |
| --- | --- |
| Arithmetic: recent mean, seasonal mean, growth, clamp, rounding, window, refunds | `backend/src/scheduled-transactions/amount-estimate.spec.ts` |
| History match, FX conversion at today's rate, missing rate, no-history, no-basis, read model | `scheduled-amount-estimate.service.spec.ts` |
| Per-month pricing, override precedence, unknown is unknown, no read without an estimated schedule | `scheduled-occurrence.service.spec.ts`, "an estimated schedule" |
| Refusals before write, snapshot, flag dropped on a shape change, posting default and refusal, list read model | `scheduled-transactions.service.spec.ts`, "estimated amounts" |
| Bill Payment History band | `built-in-reports.service.spec.ts` |
| Client types and `estimatedOccurrenceAmount` | `lib/scheduled-effective-amount.test.ts` |
| Client forecast: the per-month estimate and the tooltip label | `lib/forecast.test.ts`, `CashFlowForecastChart.test.tsx` |
| Form toggle, disabled amount, preview, auto-post | `ScheduledTransactionForm.test.tsx` |
| Post dialog prefill | `PostTransactionDialog.test.tsx` |
| Occurrence editor prefill and an unchanged save that sends no amount | `OverrideEditorDialog.test.tsx` |
| Occurrence picker's per-month estimate and badge; the bills list label | `OccurrenceDatePicker.test.tsx`, `ScheduledTransactionList.test.tsx` |
| A foreign-currency bill: the entry basis, a payment at its charged amount, the conversion with the fee, no rate into the account's currency | `scheduled-amount-estimate.service.spec.ts`, "a foreign-currency bill"; `test/integration/scheduled-amount-estimate.integration.spec.ts` |
| A foreign-currency bill: create and update store both figures, an unchanged edit writes neither, posting at the posting date's rate, the refresh after posting | `scheduled-transactions.service.spec.ts`, "a foreign-currency bill (issue #2458)" |
| A foreign-currency bill on the client: the toggle, the preview's currency, the saved figures, the Post dialog's seed | `ScheduledTransactionForm.test.tsx`, `PostTransactionDialog.test.tsx`, `lib/scheduled-effective-amount.test.ts` |
| A transfer's floor: statement and balance modes, the worked example of section 10.3, the open cycle's run-rate, a statement reconciled on its settlement day, rounding and sign | `transfer-estimate-floor.spec.ts` |
| A reconciled statement read from its reconciled rows; a row entered afterwards left to the open cycle | `scheduled-amount-estimate.service.spec.ts`, "an estimated transfer"; `test/integration/scheduled-amount-estimate.integration.spec.ts` |
| A transfer's history and ledger reads, FX of the debt, the read model's raised months | `scheduled-amount-estimate.service.spec.ts`, "an estimated transfer"; `test/integration/scheduled-amount-estimate.integration.spec.ts` |
| A transfer's refusals, basis, snapshot and delegate rule; the expansion through the floor | `scheduled-transactions.service.spec.ts`, "estimated amounts"; `scheduled-occurrence.service.spec.ts` |
| The client floor reader, the Transfer tab's toggle, the raised note | `lib/scheduled-effective-amount.test.ts`, `ScheduledTransactionForm.test.tsx`, `ScheduledTransactionList.test.tsx` |

## 9. Decisions (issue #2096)

1. The estimate is computed on read from a flag on the schedule, never stored
   per occurrence; overrides always win.
2. History: payee and category, any account, posted and not void, last 24
   months; another currency is converted at the most recent rate. Split and
   transfer schedules are not estimated.
3. Seasonal per calendar month with a year-over-year growth trend; otherwise the
   mean of the last three payments. Revised 2026-11-14 by the maintainer: with
   neither a season nor a trend, the mean of the latest year's payments, for
   transactions and transfers alike (a card payment's newest three swung its
   estimate by one large month).
4. No history: the toggle still saves, the amount is unknown and says why.
5. An estimated schedule is never auto-posted.
6. "The graph" is the Bills page Cash Flow Forecast chart.
7. One branch for the whole change.

## 10. Transfers (issue #2164)

A scheduled transfer can be estimated too, typically the monthly payment of a
credit card from a chequing account. Its history estimate is the **baseline**
of every occurrence; what the destination account owes **raises** the next
occurrences, never lowers them.

### 10.1 The baseline

The same arithmetic as section 4, over a different history
(`transfer-estimate-ledger.ts` `loadTransferHistory`): every non-void plain
transfer from the schedule's account into its destination inside the 24-month
window, read on the source leg, so its amount is in the schedule's currency
and negative. A transfer the other way is not read at all: the schedule always
posts out of its source, and were the money brought back the larger side, the
estimate would turn positive, the opposite of what posting moves. The payee
and category play no part; a transfer with no destination is `no-basis`, one
with no such transfer `no-history`.

### 10.2 The floor

`transfer-estimate-floor.ts`, pure; the destination's figures are read by
`loadTransferDestinations` through the one ledger spelling
(`ledger-balance.sql.ts`), as of a date, signed as stored (a card in debt is
negative). "Owes" is the negated balance as of today less every credit already
entered with a later date, zero for an account holding money: posting an
occurrence early dates it on its due date, and that payment has settled what
it pays although today's balance does not hold it yet. A charge dated later is
not owed yet.

**Statement mode**: a `MONTHLY` transfer into a `CREDIT_CARD` whose statement
settlement day and due day are both set. The settlement day is the last day of
its cycle, so a cycle closing today is still open. With `S` the newest
settlement date before today, `S'` the first on or after today and `S''` the
one after:

| Occurrence due | Pays | Raised to |
| --- | --- | --- |
| after `S`, on or before `S'` | the closed statement | its remainder: owed at `S` less the credits (payments, refunds) dated after `S`, later dates included |
| after `S'`, on or before `S''` | the open cycle | its run-rate: owed today less that remainder, plus the baseline times the share of the cycle still to run |
| any other | | not raised |

**The open cycle's run-rate.** What the card has charged in the open cycle is
not what it will owe when the cycle closes: the rest of the month's spending
is still to come. So the open cycle's occurrence is
`-max(|baseline|, accrued + |baseline| x remaining)`, with `accrued` the
owed-today-less-remainder figure above and `remaining` the share of the cycle
`(S, S']` after today, `days(today, S') / days(S, S')`, from 1 on the day the
statement closed to 0 on the day the cycle closes. A large charge early in
the cycle is added to a normal month instead of standing in for it; spending
at the baseline's pace leaves the estimate at the baseline; on the closing day
the figure is the debt alone. Spending behind the baseline's pace never lowers
the estimate. A raised figure that holds expected spending carries
`basis: "projected"`, the debt alone `basis: "balance"`. Known limit: a large
charge that recurs early in every cycle is in both `accrued` and the baseline,
so the estimate runs high until the cycle closes.

**A reconciled statement.** When the card holds a RECONCILED row whose
`reconciled_date` is a settlement date (the person reconciled the statement
with that statement date), that statement is read from the reconciliation
instead of from the calendar (`loadTransferDestinations`):

- its balance is the opening balance plus the RECONCILED rows reconciled
  through `S` (`reconciledThroughSql`), the balance the reconcile screen
  zeroed against the statement, and the credits "since" are the credits not
  among those rows. A row entered after reconciling is the open cycle's,
  whatever its date: a charge dated on the settlement day, or one dated
  earlier that the statement did not hold.
- reconciling the statement that settles **today** closes it today
  (`statementClosedToday`): `S` is today, `S'` the next settlement and
  `remaining` is 1. Without the reconciliation the cycle closing today stays
  open until tomorrow, as above.

A statement reconciled under another date (the 4th for a card settling on the
5th) is not recognised and is read from the calendar.

The settlement day is read as the account form describes it, the last day of
the cycle: a row dated on it is on the statement that closes that day, as in
the issue's Nov 5 row. (`computeStatementCycle`'s `cycleStart`/`cycleEnd`
labels place it at the start of the next cycle; only its settlement dates are
used here.)

So the grace period between a statement's close and its due date is covered:
until the payment posts, the closed statement's amount is pending, and the open
cycle is the balance beyond it. A schedule paying more often than monthly would
have two occurrences in one cycle, each asking for the same statement, so it is
in balance mode instead.

**Balance mode**: every other transfer (a card without both statement days, or
not monthly, a line of credit, any other account). The next occurrence, on the
date it falls (the cursor, or where an override moved it), is raised to what
the destination owes today; no other occurrence is, so a weekly schedule whose
next occurrence was moved past the following ones asks for the debt once. An
asset holding money owes nothing and never raises anything.

**None**: a transfer into a `LOAN` or a `MORTGAGE`. A payment into one is an
installment, and the whole principal is not the next bill.

An occurrence is `-max(|baseline|, owed)`, or the run-rate above for the open
cycle, the figure rounded to the currency's entry places
(`applyBalanceFloor`). A destination in another currency
has its owed figures converted at the current stored rate, as a payment is
(section 3); with no rate the estimate is `missing-rate`, naming the pair,
since whether it is raised cannot be told. An account the user does not own
reads no floor.

### 10.3 The issue's worked example

Statement closes on the 5th, payment due on the 26th, baseline 2000; each row
is a case of `transfer-estimate-floor.spec.ts`:

| Date | Card owes | Nov 26 payment | Dec 26 payment | Why |
| --- | --- | --- | --- | --- |
| Oct 26 | 1200 (Oct statement paid) | 2000 | | 1200 + 2000 x 10/31 = 1845.16, under the baseline |
| Nov 02 | 2100 | 2293.55 | | 2100 + 2000 x 3/31 |
| Nov 05 | 2700 | 2700 | | the cycle closes at the end of the day: nothing left to project |
| Nov 10 | 3000 | 2700 | 2000 | the closed statement; 300 + 2000 x 25/30 = 1966.67, under the baseline |
| Nov 19 | 4800 | 2700 | 3166.67 | 2100 beyond the pending 2700, plus 2000 x 16/30 |
| Nov 26 | 2300 (paid 2700) | posted | 2900 | the statement's remainder is zero; 2300 + 2000 x 9/30 |
| Nov 28 | 2500 | | 2966.67 | 2500 + 2000 x 7/30 |

A payment made by hand after the close counts against the closed statement: on
Nov 19 with 1000 paid, Nov 26 is the baseline (1700 left) and Dec 26 is
3100 + 2000 x 16/30 = 4166.67.

Reconciled on the settlement day: on Dec 5 the statement settling that day
(4429.42) is reconciled and an 11423.76 charge is entered afterwards, dated
Dec 5. The Dec 28 payment is 4429.42, the reconciled statement; the Jan 26
payment is 11423.76 + 2000 x 31/31 = 13423.76. Without the reconciliation
the Dec 28 payment is the whole 15853.18 and Jan 26 the baseline.

### 10.4 Where it is read

The floors ride `ScheduleAmountEstimate.floors`, so `estimatedAmountFor` (the
expansion, the list read, the save snapshot, the posting) applies them alike;
`estimateBasisOf` is the one place a schedule becomes a basis. The read model
sends each floor as `{ after, through, months }`, each month already raised, so
a debt under the baseline never reaches a client: it reads as the baseline. A
raised figure is the bill's own figure, and a delegate who can see the
schedule sees it as they see a typed amount; when raised it is what the
destination owes for that payment, even where the delegation cannot read the
destination. `estimateEntryOn`
(`frontend/src/lib/scheduled-effective-amount.ts`) reads a date a floor governs
from the floor before the plain month, and a raised month carries
`basis: "balance"`, which the estimate text reports as "Raised to cover what
the account owes for this payment" (in statement mode that is the statement's
remainder, not the whole balance), or `basis: "projected"` for the open
cycle's run-rate, reported as "Raised to cover what the account has charged
this cycle plus the spending expected before its statement closes". A delegate cannot change an estimated transfer's accounts
(`estimateBasisOwnerOnly`); its category is not the basis and stays editable.
Estimated transfers are never auto-posted, as section 2.

### 10.5 Decisions

1. The baseline is the history of transfers between the same two accounts.
2. Statement mode needs both statement days and a monthly schedule; anything
   else raises only the next occurrence.
3. A payment made outside the schedule after a statement closes lowers that
   statement's remainder.
4. An occurrence two or more cycles out, and an overdue occurrence of an
   earlier cycle, stay at the baseline.
5. Known limit: a statement window holds two monthly occurrences only when
   month-end clamping lands one on the settlement day (a card settling on the
   28th paid on the 30th: Jan 30 and Feb 28 both pay the Jan 28 statement), and
   both are raised to it. The person edits one; the next window is empty.
6. A transfer with no past transfers is `no-history`, every occurrence unknown,
   even when the destination's debt is known: the issue makes the history the
   baseline, and an occurrence away from the floor has no figure. The person
   enters the amount, as for a bill with no payments (section 5).
7. A frequency change moves an estimated transfer's snapshot (it decides the
   mode); it is not a change of the basis, so a delegate may make it.
8. The open cycle's payment is a run-rate, not the debt so far: the debt
   alone assumed the card would not be used again before the close, and the
   debt plus a whole baseline double-counted a normal month by the close.
9. A statement reconciled on its settlement date is closed, and is what was
   reconciled: the reconciliation, not the calendar, says which rows it
   holds. Only a reconciliation stamped with the settlement date counts; a
   register row marked reconciled on that day reads the same way.

## 11. Bills entered in another currency (issue #2458)

A plain bill whose amount is entered in the currency the biller charges
(`original_currency_code`, the foreign-currency trio of
`docs/financial-semantics.md`) can be estimated too. Agreed with the
maintainer on the issue on 2026-11-26 (option A: the estimate is in the
biller's currency).

### 11.1 The estimate

`estimateBasisOf` gives such a schedule an `entry` basis, the entry currency
and its account; a transfer never has one, and an entry currency equal to the
account's is none. The history (section 3) is read and priced in the entry
currency instead of the account's:

- A payment that carries its amount in that currency
  (`transactions.original_currency_code`, the plain row's `original_amount`)
  counts at that amount, the one the biller charged, rather than a
  reconversion of what the account was debited. The rule holds for every
  estimate, so an account-currency bill also counts a payment made from an
  account in another currency but entered in the schedule's at that entered
  amount (before issue #2458 it was reconverted at today's rate). A split
  line carries no original amount and is converted from the row's currency.
- Every other payment is converted into the entry currency at the current
  rate, as section 3 converts one into the account's.

The profile, the arithmetic of section 4 and the rounding to the entry
currency's places are unchanged. Each occurrence is then converted into the
account's currency at the newest stored rate on or before today
(`getRateForDate(..., { fetchMissing: false })`) with the account's FX fee
(`applyFxConversion`, the account currency's money precision), the same
conversion the nightly refresh applies to the stored `original_amount`
(`docs/cron-jobs.md`). With no such rate the estimate is `missing-rate`
naming the pair (entry to account): every occurrence is unknown, as with a
payment's missing rate.

### 11.2 Where it is read

`ScheduleAmountEstimate.entry` carries the rate, the fee and the places;
`estimatedOccurrenceFor` answers the account-currency `amount` every
occurrence consumer reads (section 7), and `originalAmount`, the biller's
figure. The read model's months carry both, beside `originalCurrencyCode` and
`exchangeRate`; an account-currency bill's carry neither. The preview takes
the form's entry currency (`originalCurrencyCode` on
`GET /scheduled-transactions/amount-estimate/:accountId`).

### 11.3 The snapshot and posting

- Create, update and the post-commit refresh store the next occurrence's
  estimate in both columns: `amount` (account currency) and
  `original_amount` (entry currency), with the rate in `exchange_rate`. The
  refresh writes only while the row is still estimated in the same entry
  currency (CONC-008). An unknown estimate keeps the entry the request sent.
  An edit that cannot move the snapshot writes neither figure, as it writes no
  amount (section 6). A change of the entry currency, or of the paying
  account (whose FX fee the conversion applies), moves the snapshot; neither
  is what the history is matched on, so a delegate may make it. Undoing a
  posting puts all three columns back (`estimatedEntry` on the posting
  snapshot), only while the row is still estimated in that entry currency.
- The nightly refresh re-derives `amount` from the stored `original_amount`
  at the latest rate, as for any foreign-currency schedule, so it agrees with
  the list read up to the day's rate.
- `post()` with no amount and no foreign amount sent, on an occurrence that
  follows the estimate, posts the month's biller-currency estimate converted
  at the posting date's rate (`resolveFxForPosting`), never the stored
  `original_amount`; an unknown estimate is refused (`estimateUnknown`). A
  foreign amount sent with the post, or an override stating an amount, wins
  as before; an account-currency amount sent alone is booked as sent, with its
  rate derived from the month's estimate rather than the snapshot.
- The Post dialog opens the foreign field at the month's biller-currency
  estimate (`estimatedOccurrenceOriginalAmount`), an unknown one at zero,
  which is refused unchanged; a typed foreign amount posts even while the
  rate preview has not answered. The bills list's second line is the same
  month's biller-currency estimate, and absent while it is unknown.
- The form saves an unknown estimate with the foreign amount and the latest
  rate it found, so `amount` and `original_amount` still agree; with no rate
  at all it refuses (`fxRateRequired`), as for a typed foreign amount.

### 11.4 Decisions

1. The estimate is in the biller's currency, converted for every surface that
   reads the account's (option A on the issue).
2. A payment recorded in the biller's currency counts at the amount charged.
3. Posting converts at the posting date's rate; the list and the forecast
   convert at the newest stored rate, as for a typed foreign-currency amount.
