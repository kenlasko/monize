# Spec: report period navigation

Status: **accepted** (decided with the maintainer, November 2026).

Owner: reports. Related: `docs/specs/investment-performance-report-period.md`
(the portfolio measure the investment reports keep), `docs/frontend/ui-conventions.md`
("A report toolbar wraps").

---

## 1. What a reader sees

Every report with a date range offers the same control: preset buttons, then
`< Sep - Nov 2026 >`. The chevrons step the period back and forward; the caption
between them opens a list of earlier periods. There is no period after today's,
so the forward chevron is disabled on the current one. All Time and Custom have
no neighbour and show no chevrons.

The selector is `DateRangeSelector` with `periodNav` from `useReportPeriod`
(`frontend/src/hooks/useReportPeriod.ts`); the stepper is
`components/ui/ReportPeriodNavigator.tsx`. Captions come from `Intl` in the
reader's language (`formatRange`), never from a catalog.

## 2. Periods are calendar periods

`frontend/src/lib/report-period.ts` is the one implementation. A preset names
the shape of a period; the offset counts steps back from the period holding
today. Today is `useFinancialToday()`; the week starts on
`preferences.weekStartsOn`.

| Preset | Period | One step | Offset 0 (today 2026-11-28) | Offset -1 |
|---|---|---|---|---|
| 1D | a day | a day | Nov 28 | Nov 27 |
| 1W | a week | a week | Nov 23-28 (Monday start) | Nov 16-22 |
| MTD | the 1st to today's day | a month | Nov 1-28 | Oct 1-28 |
| 1M | a calendar month | a month | Nov 1-28 | Oct 1-31 |
| 3M, 6M | 3 / 6 calendar months | a month | Sep 1-Nov 28 | Aug 1-Oct 31 |
| YTD | Jan 1 to today's month and day | a year | Jan 1-Nov 28, 2026 | Jan 1-Nov 28, 2025 |
| FYTD | the first day of the user's financial year (`financialYearStartMonth`, July by default) to today's month and day | a year | Jul 1-Nov 28, 2026 | Jul 1-Nov 28, 2025 |
| 1Y, 2Y, 5Y, 10Y | now: the last 1 / 2 / 5 / 10 years of days; earlier: that many whole calendar years | a year | Nov 29, 2025-Nov 28, 2026 (365 days) | 2025 (2Y: 2024-2025) |
| All | unbounded start, ends today | - | - | - |
| Custom | the reader's dates | - | - | - |

- The current period ends today, never at the end of its month or week: data
  only exists up to today.
- FYTD is YTD opened on the user's financial year start instead of 1 January;
  with a January start the two are the same period. YTD itself stays the
  calendar year.
- MTD and YTD are like-for-like: stepped back, they keep today's day (clamped to
  a shorter month, so Feb 29 steps to Feb 28), so each earlier period covers the
  same stretch. That is what separates MTD from 1M and YTD from 1Y.
- The year presets are rolling only for the current period; every earlier
  entry is whole calendar years, so a past year is never split across two
  entries. Captions follow: "Nov 29, 2025 - Nov 28, 2026", then "2025".
- The dropdown lists the current period and the 47 before it for the shorter
  presets. A yearly list (YTD, FYTD, 1Y-10Y, Year Over Year) reaches back to the
  first year with transactions (`transactionsApi.getFirstTransactionDate`,
  asked once when such a list first opens; 10 entries until it answers). Both
  extend to reach a period the chevrons stepped past the end of the list.
- The list is as tall as the room below it on screen allows, so it scrolls
  only when it must.
- The back chevron stops at the period that opens in 1900
  (`REPORT_PERIOD_MIN_DATE`), the servers' own lower bound for budget months
  and Year Over Year years.
- A report that buckets by calendar month resolves its period with
  `alignment: 'month'`: the rolling current 1Y-10Y then opens on the 1st of
  the month after the same date N years back (1Y on 28 Nov 2026 is
  1 Dec 2025 - 28 Nov 2026), so its first bucket is a whole month rather than
  two days of one. `report-period.guard.test.ts` names those reports.
- Choosing a preset returns to the current period. The preset (and Custom's
  dates) persist where a report already persisted them; the offset does not.

These are report periods only. The dashboard widgets and the Investments page
keep the rolling windows `resolveRangePreset` and `portfolio-range-window.ts`
resolve.

## 3. Which presets each report offers

One list per family, in `report-period.ts`; Custom is the selector's own button.

| List | Presets | Reports |
|---|---|---|
| `REPORT_RANGES_SPENDING` | 1W MTD 1M 3M YTD FYTD 1Y 2Y 5Y All | Spending by Category, Spending by Payee, Cash Flow Statement |
| `REPORT_RANGES_TREND` | 6M YTD FYTD 1Y 2Y 5Y All | Monthly Spending Trend, Income vs Expenses, Gains Dividends & Interest, Realized Gains & Losses, Investment Transaction History |
| `REPORT_RANGES_MONTHLY` | MTD 1M 3M YTD FYTD 1Y 2Y 5Y All | Income by Source, Budget Health Score, Budget Trend, Category Performance, Savings Rate, Health Score History |
| `REPORT_RANGES_MARKET` | 1D 1W MTD 1M 3M YTD 1Y 2Y 5Y All | Investment Performance, Security Performance, Portfolio Value |

Reports that already had a selector keep their own presets and gain the
chevrons: Net Worth, Monthly Category Breakdown, Cash Flow Sankey,
Uncategorized Transactions, Duplicate Transactions, Bill Payment History,
Weekend vs Weekday.

## 4. Year Over Year

Its presets are whole calendar years: 2Y is 2025-2026, 3Y-5Y likewise, each
stepped one year per click (`yearWindow`, `useYearOverYearWindow`). All Time
starts at the first year with transactions; Custom picks a start and an end
year. The endpoint takes `yearsToCompare` (counted back from `endYear`),
`startYear`, `endYear` (1900-2100) and `allTime`
(`backend/src/built-in-reports/year-over-year-window.ts`); a start after the
end is a 400.

## 5. Investment reports

A calendar period is measured from the close before it opens -- November from
the 31 October close, 2025 YTD from the 31 December 2024 close -- and is asked
as a dated window (`startDate` the period's first day, `baselineDate` the day
before), never as the server's named preset, which is a rolling window and would
answer a different period. Two ranges keep their preset: 1D on today (the day's
move, drawn intraday) and All. `reportPeriodPortfolioWindow`
(`components/investments/portfolio-range-window.ts`) is the one place this is
decided; Investment Performance and Portfolio Value read it through
`useReportPeriodPortfolioWindow`, and Security Performance draws its price chart
from the same prior close.

Consequence: the report's 1M is no longer the Investments page's 1M (the last
30 days). The two now caption different windows on purpose.

## 6. Budget reports

The budget endpoints work in whole months. The report's period is sent as the
month of its start and the month of its end (`budgetReportMonths`,
`frontend/src/lib/budget-report-months.ts`), so MTD and 1M both ask for that
one month. The budget reports resolve month-aligned, so the current 1Y is the
twelve whole months ending this one; a Custom range keeps every month it
touches, and a reversed one (even inside one month) asks for nothing. An unfinished Custom range, or one whose start month is after its
end month, asks for nothing.

When a period ends before the current month, Savings Rate captions its last
figure "Last Rate in Period" and Health Score History "Last Score in Period"
rather than "Current".

## 7. Budget report API

- `trend`, `category-trend`, `savings-rate` and `health-score-history` take
  optional `startMonth` and `endMonth` (`YYYY-MM`, years 1900-2100;
  `backend/src/budgets/dto/budget-report-query.dto.ts`). `startMonth` requires
  `endMonth`, the end may not precede the start, and the span is at most 1200
  months. A window wins over the legacy `months` (1-24, still accepted for the
  budget page and Budget vs Actual).
- `health-score` takes only `startMonth`/`endMonth`; with neither it scores the
  current period as before (the cron and the AI/MCP tools call it that way).
- All Time sends only `endMonth`: the window opens on the earlier of the
  budget's start month and its earliest stored period, never before the budget
  existed (a month before it was never budgeted), capped at 1200 months.
- A window holding none of the budget's stored periods answers `[]` when the
  budget has periods elsewhere.
- **Health score over a range** is one combined period, not an average of
  monthly scores: each line's monthly budget and actual are summed unrounded
  (`sumMoney` at `MONEY_SCALE`), the percentage is taken from the two sums, and
  the existing scoring rule (`scoreLines`) scores it. A window with nothing
  budgeted in it (months before the budget began) has no score:
  `budgetedInPeriod: false`, `score: null`, and the report says so, never the
  untouched base of 100. A window that is exactly
  the current month is scored exactly as before. A month with no rate makes the
  score `null` with the missing pairs named. The trend bonus compares the last
  two closed periods inside the window.

  Example, Jun-Aug 2026: a NEED line budgeted 100 a month spends 120 + 90 + 150
  = 360 of 300 (120%): deduction 9 and essential penalty 2. A WANT line
  budgeted 200 a month spends 300 of 600 (50%): bonus 2.5. Score = 100 - 9 - 2
  + 2.5 = 91.5, shown as 92. Averaging the three monthly scores would give
  91.67.
