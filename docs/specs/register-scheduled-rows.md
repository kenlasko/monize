# Scheduled occurrences in the Transactions register

Specification of the projected rows the Transactions page lists for one
account over a date range that runs past today, and of the Balance History
line above them (issue #3131, discussion #3117). This document was written
after the implementation, in answer to a review that asked for the spec
`docs/financial-calculation-contract.md` section 9 requires; it records the
behaviour the code is held to and the decisions the maintainer made on the
issue.

## 1. Decisions

1. Scheduled rows are mixed into the posted rows by date, and are marked so
   they cannot be mistaken for posted future-dated transactions: italic, a
   purple tint, a **Scheduled** badge, no checkbox, no status.
2. Listed only with exactly one account selected, sorted by date, and with no
   other narrowing: a category, payee, tag, search, amount or status filter
   lists none (`registerNarrowed` in `frontend/src/lib/scheduled-register-rows.ts`).
3. Scheduled rows carry a projected running balance, and later rows include
   them.
4. An overdue occurrence is listed on its own due date, inside the range, with
   an **Overdue** badge. One due before the range's first day is not listed,
   but the balance still counts it from tomorrow, as the chart does; the
   chart's overdue marker on that day names the drop.
5. A scheduled row opens "this occurrence or the whole schedule", plus Post now
   and Skip on the schedule's next occurrence. Each opens the dialog Bills &
   Deposits opens, with what it hands it: a loan bill's occurrence opens on
   its own projected principal and interest (`getLoanOccurrences`, matched by
   due date; a failed read opens nothing), and a category typed into a picker
   is created.
6. Excluded from bulk selection, the CSV export, the page totals and the
   calendar; drawn in every register style and on phones.

## 2. Invariants

- **One answer (INV-OCCURRENCE-003).** The rows are the occurrences the
  account's balance forecast applied (`GET /accounts/:id/balance-forecast`,
  `occurrences`), at the signed amounts the chart's line moved by, with the
  category, memo and split flag the occurrence would post with (an override's
  where it states them). The client prices nothing and reads no template field
  for an occurrence.
- **The source's details stay with the source.** On an account that only
  receives an occurrence (a scheduled transfer, or a split line paying in),
  the occurrence carries no memo, category or split flag: they describe the
  source account's movement, which a delegate or joint reader may not see
  (`delegateScheduleView` blanks them).
- **Withheld means none.** A forecast withheld for an unknown amount or a
  missing rate (`complete: false`) lists no scheduled rows and draws no line
  after today; the page says why. A failed request is said to have failed.
- **Facts stay facts.** A posted row dated today or earlier keeps its ledger
  balance (`walkRunningBalances` over the server's seed).
- **Each occurrence on one page.** Page *p* lists an occurrence when the merge
  would draw it at or after page *p*'s first row and before page *p+1*'s first
  row, which the page reads as one row at the next page's offset. Newest-first
  a scheduled row sits above the posted rows of its own day; oldest-first,
  below them.
- **Overdue counts tomorrow.** An occurrence already due is applied on the
  first projected day (`forecastLanding`), before that day's posted rows, so
  tomorrow's rows and the day's close equal the chart's point; its own row
  carries no balance and its day's net leaves it out.
- **One account's answer.** The forecast is kept with the account it was
  asked for; while another account's reads are in flight, no occurrence of
  the previous one is listed.
- **Integer arithmetic.** The projection sums in money units of the account's
  precision (`toMoneyUnits` / `fromMoneyUnits`), read from the scheduled rows'
  currency as well as the posted rows', so a page with nothing posted on it
  keeps a coin's eight places.

## 3. Truth table: a row's balance

| Row | Dated | Balance |
|---|---|---|
| posted | today or earlier | ledger |
| posted | after today | ledger + every occurrence applied before its date, and an overdue one landing on it (one due that day comes after the day's posted rows) |
| scheduled | after today | ledger before it + every occurrence applied up to and including it |
| scheduled, on a page with no posted rows | after today | the forecast's balance before its day + that day's occurrences up to and including it (the server sends no seed for an empty page) |
| scheduled | today or earlier (overdue, or due today) | none |
| any | seed withheld or a sort other than date | none |

## 4. Numerical example

Today is 2026-12-18. The account holds 1,010 before today's -10 row; a posted
-20 row is dated 12-19 and a posted -50 row 12-22. A -100 bill was due 12-15
and is unposted; a -200 rent falls on 12-20.

| Row | Balance |
|---|---|
| today -10 (12-18) | 1,000 |
| Overdue bill (listed 12-15) | none |
| posted -20 (12-19) | 1,000 - 100 - 20 = 880 |
| Rent -200 (12-20) | 680 |
| posted -50 (12-22) | 630 |

The chart's point for 12-19 is 880, for 12-20 680.

## 5. Missing data

| Case | Behaviour |
|---|---|
| Forecast incomplete | No scheduled rows; the chart stops at today with `BalanceForecastUnavailable` naming the schedule and what is missing. |
| Forecast request failed | No scheduled rows; the chart stops at today and says the projection could not be loaded. |
| Next page's first row could not be read | The page lists only occurrences within its own rows: one in the gap may go unlisted, none is listed twice. |
| Schedule list failed to load | The row's dialog says it could not be opened and offers a retry; it never calls the schedule the account owner's. |
| A joint owner's schedule | Listed and projected; the dialog says only the owner can change it. |

## 6. Test matrix

| Claim | Test |
|---|---|
| Applied occurrences, with the override's category, memo and split flag | `backend/src/accounts/balance-forecast.util.spec.ts`, `backend/src/accounts/balance-forecast.service.spec.ts`, `backend/src/scheduled-transactions/scheduled-occurrence.service.spec.ts` |
| Paging, merge, projection, overdue ordering | `frontend/src/lib/scheduled-register-rows.test.ts` |
| Chart splice | `frontend/src/lib/register-balance-forecast.test.ts` |
| Rows drawn, badges, balances, day nets, every style | `frontend/src/components/transactions/TransactionList.scheduled.test.tsx` |
| The dialog: occurrence, schedule, post, skip, failed list | `frontend/src/components/transactions/ScheduledOccurrenceActions.test.tsx` |
| Page wiring: forecast asked, withheld, narrowed, next-page bound | `frontend/src/app/transactions/page.test.tsx` |
