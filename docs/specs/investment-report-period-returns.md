# Spec: per-security period returns in the investment reports

Status: **accepted.** Scope from kenlasko/monize#1865 ("Investment report period
returns: confirm the return method"); section 7 from kenlasko/monize#3319.

Owner: investment-reports. Related: `docs/specs/portfolio-period-result.md` (the
portfolio-level measure), `docs/financial-calculation-contract.md` (missing data,
a subtotal is not a total).

---

## 1. The defect this exists to remove

The per-security columns 1W, 4W, 3M, 1Y, 3Y and YTD put every purchase in the
window into the denominator as if it had been made on the first day. A purchase
late in the window then dilutes the return as if the money had worked all
period, and a sale does the reverse.

Example, with a window of 7 days: 10 shares held at 100, 90 bought at 100 on day
2, price 110 at the end. The market gave +10 on 100 shares for part of the
window. The start-of-window formula divided 1,000 by 10,000 and printed 10%,
although 9,000 of the money was invested for only 6 of the 7 days. A reader who
compares the column with the price move sees a figure that fits neither the
position they had at the start nor the one they had at the end.

## 2. The measure

The window is (start, asOf]. Dates are ISO `YYYY-MM-DD`. Modified Dietz:

```
numerator   = MV + income + outflows - begin - inflows
denominator = begin + sum(w_i * inflow_i) - sum(w_i * outflow_i)
w_i         = (days(asOf - flowDate_i) + 1) / days(asOf - start)
return      = numerator / denominator * 100
```

- `days` is calendar days, `Date.parse` of the ISO strings over 86,400,000.
- Start-of-day convention: a flow counts as invested on its own day, because
  `MV` and the closes are end-of-day values. A flow on the window's first day
  weighs 1; a flow on `asOf` weighs `1 / days`. An end-of-day convention gives a
  flow on `asOf` weight 0, and a same-day trade away from the close then puts
  its whole gain over the starting value alone (100% for a 10% move in the
  table below).
- `MV` is market value as of `asOf`, in the security's currency.
- `begin` is the quantity held at `start` times the close on or before `start`.
- `inflows`: BUY cost in the security currency; transfer-in and share
  adjustments in, valued at the close on or before their date.
- `outflows`: SELL proceeds; transfer-out and share adjustments out, valued the
  same way as inflows with no own price.
- `income`: cash distributions and return of capital in the window. Income
  belongs to the numerator only. It is not a deposit, so it does not weigh into
  the denominator.
- REINVEST and RETURN_OF_CAPITAL are not flows. A reinvested dividend spends
  income the position earned; its shares are already in `MV`.

"All dates" (against cost basis) is not changed. The annualized column is
section 7.

## 3. Why Modified Dietz

- `PortfolioPeriodResultService` (INV-PORTRESULT-001) is portfolio-level and
  includes cash. It has no per-security flows, so it cannot answer for one row.
- A full time-weighted return needs a valuation at every flow date. A report row
  has closes only on price dates; a flow on a day with no close would need an
  invented value. Modified Dietz is the standard approximation when sub-period
  valuations are not taken. It is exact when no flow occurs and when the flows
  do not coincide with large price moves.

## 4. Missing-data policy

The column is `null` (not 0, not a partial figure) when:

1. there is no market value;
2. there is no close on or before `start`;
3. the quantity at `start` is 0;
4. `begin <= 0`;
5. a flow in the window cannot be valued (a BUY with no cost, a SELL with no
   proceeds, a transfer on a day with no close);
6. the weighted denominator is `<= 0` (a sale larger than the money still at
   work).

Every window the report asks for has `start < asOf`, so `days(asOf - start)`
is never 0. A small positive denominator (a large sale early in the window)
can still give a large percentage: Modified Dietz has no lower bound on the
capital it divides by, and the figure is the method's answer, not an error.

## 5. Truth table

Window 2024-06-03 .. 2024-06-10 (7 days). `held10`: 10 shares at 100 at start.

| Case | MV | Flows | Denominator | Return |
| --- | --- | --- | --- | --- |
| No flows, close 110 | 1,100 | none | 1,000 | 10% |
| BUY 90 at 100 on 06-05, close 110 | 11,000 | in 9,000, w 6/7 | 8,714.2857 | 11.4754% (old formula: 10%) |
| BUY 90 at 100 on 06-05, close 100 | 10,000 | in 9,000 | 8,714.2857 | 0% |
| Transfer in 5 at 100 on 06-05, close 110 | 1,650 | in 500, w 6/7 | 1,428.5714 | 10.5% |
| SELL 9 for 900 on 06-04, close 110 | 110 | out 900, w 7/7 | 100 | 10% |
| SELL 9 for 1,200 on 06-04, close 110 | 110 | out 1,200, w 7/7 | -200 | null |
| BUY 90 at 100 on 06-10, close 110 | 11,000 | in 9,000, w 1/7 | 2,285.7143 | 43.75% |
| BUY with no cost on 06-05 | any | unvaluable | n/a | null |

## 6. Test matrix

All cases are in `backend/src/investment-reports/investment-report-data.service.spec.ts`,
describe "period returns with share flows inside the window": no flows, flat
purchase, flat sale, transfer in, mid-window purchase with a price rise, sale
with a hand-computed value, non-positive denominator, flow on the as-of date,
reinvested dividend, unvaluable flow.

## 7. The annualized column

Scope from kenlasko/monize#3319. `annualizedReturnPercent`
(`backend/src/investment-reports/annualized-return.util.ts`) decides the column
"Total Annualized Return" (`totalAnnualizedReturn`).

### 7.1 The defect

The column took "All dates", `(MV + income - cost basis) / cost basis`, and
compounded it over the years since the first transaction. It ignored when a
dividend, a later purchase or a sale happened, and a sale's realized gain was in
neither term: a position bought for 1,000, half of it sold for 1,000 a year
later and the rest worth 500, printed 0%.

### 7.2 The measure

The money-weighted rate (XIRR, actual days over 365) of the position's own
flows, in the security's currency, over its whole history up to `asOf`, solved
by `xirrAnnualRate` (`docs/specs/portfolio-period-result.md` section 11.4). It
answers for one row what the portfolio's MWR answers for the whole.

| Row | Flow on its date |
| --- | --- |
| BUY | minus its cost, fees included |
| SELL, redemption | plus its proceeds, net of fees; minus the difference where the fees were larger |
| dividend, interest, capital gain, other income | plus the net received |
| RETURN_OF_CAPITAL | plus its total |
| other expense charged to the position | minus its total |
| REINVEST | none; minus its cost when the row's own account held no share on any earlier day, since nothing had earned it (judged per account in a combined row; shares that arrived by an internal transfer count as held) |
| SPLIT | none |
| transfer or share adjustment in / out | minus / plus the shares at the close on or before the date, whatever cost the row carries |
| EXERCISE of a long option | plus the option basis it relieved, which the bought shares take in as cost |
| the sale an exercised option made | its proceeds plus the option's `basisAdjustment` |
| `asOf` | plus `MV` |

In a row that combines accounts, a transfer whose two legs are both in the row
is no flow, and the quantity of rules 4 and 5 below is each account's own replay
added up, since a split is recorded per account. A position sold in full and
bought again is one history: the time between holds no money and weighs nothing.

### 7.3 Missing-data policy

The column is `null`, never the old formula, when:

1. there is no market value, or the position has no transactions;
2. a flow cannot be valued (as section 4 rule 5, plus an exercise whose option
   basis is unknown, and a stored close of zero, which is no price);
3. a split separates shares from the close that values them. Shares are counted
   as they stood when they moved. A split after the movement may have restated
   the stored close, and a split after the close's own date but before the
   movement leaves the close in the old units (the split day's own close is in
   the new ones). As `splitInWindow`,
   `docs/specs/investment-performance-report-period.md`;
4. the transactions do not add up to the quantity the row values, because the
   other shares have no date they were paid for;
5. the position was short at the end of any day: a short's money comes in before
   it goes out, and the rate that solves it reads a gain as a loss;
6. the first flow is under `MWR_MIN_ANNUALISED_WINDOW_DAYS` (30) before `asOf`;
7. no single rate solves the schedule inside the solver's range (up to 1,000% a
   year).

An unknown cost basis alone does not withhold it: the rate needs dated flows,
not a basis. Money that went in with nothing back and `MV` of 0 (each day
netted) is a known -100%, the limit the solver's open bracket cannot reach.

### 7.4 Truth table

Held from 2021-01-01, `asOf` 2023-01-01 (730 days) unless stated.

| Case | Old | XIRR |
| --- | --- | --- |
| BUY 1,000; dividend 500 on 2022-01-01; MV 1,000 | 22.49% | 28.0776% |
| BUY 1,000; BUY 9,000 on 2022-07-01; MV 11,000 | 4.88% | 15.3142% |
| BUY 1,000; half sold for 1,000 on 2022-01-01; MV 500 | 0% | 36.6025% |
| 10 shares added with no cost, close 100; MV 1,210 | null | 10% |
| the same with no close on or before the date | null | null |
| BUY 1,000; MV 1,010 after 29 days / after 30 days | null | null / 12.87% |
| BUY 1,000; MV 0 | -100% | -100% |

Tests: `backend/src/investment-reports/annualized-return.util.spec.ts`, and
describe "annualized return (#3319)" in
`backend/src/investment-reports/investment-report-data.service.spec.ts`.
