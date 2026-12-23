# United States savings bonds (Series I and Series EE)

The engine primitives designed in `docs/specs/bond-marketable-primitives.md`
section 8 and the two programs `I` and `EE` of the `US` adapter
(`backend/src/bonds/adapters/us/`, country spec
`docs/specs/us-treasury-securities.md`). It shipped in PR #2896 (merge
f10cc24de), the savings-bond phase that followed the marketable securities of
PR #2024. This document is the specification the implementation follows;
where it settles a point section 8 left open, it says so.

Scope: electronic (book-entry) bonds bought in TreasuryDirect, Series I issued
from May 2003 and Series EE issued from May 2005. Out of scope: paper bonds
(sold at half their face value, in fixed denominations), Series EE issued before
May 2005 (market-based and other rate regimes), Series I issued before May 2003
(redeemable after 6 months, a different window), Series HH, the education tax
exclusion and every tax computation.

## 1. Official sources

Read on 2026-12-07.

| What | Source |
| --- | --- |
| Series I: composite rate formula and its example | 31 CFR 359.13, 359.14, https://www.law.cornell.edu/cfr/text/31/359.14 |
| Series I: redemption value `FV = PV x (1 + CR / 2) ^ (m / 6)`, rounded to the cent, a negative composite rate read as zero | 31 CFR 359.39, https://www.law.cornell.edu/cfr/text/31/359.39 |
| Series I: book-entry value prorated from the 100 USD bond, rounded to the cent, with its example | 31 CFR 359.55 and Appendix A to Part 359, https://www.law.cornell.edu/cfr/text/31/359.55 |
| Series I: redeemable 12 months after the issue date (issues from February 2003); the three-month interest penalty before five years, never below the issue price | 31 CFR 359.6, 359.7, https://www.law.cornell.edu/cfr/text/31/359.7 |
| Series I: which announcement applies to which semiannual rate period | Appendix B to Part 359, https://www.law.cornell.edu/cfr/text/31/appendix-B_to_part_359 |
| Series EE from May 2005: fixed rate, monthly accrual compounded semiannually, the penalty, twice the purchase price at original maturity (20 years), final maturity 30 years | 31 CFR 351.34, 351.35, https://www.law.cornell.edu/cfr/text/31/351.35 |
| Series EE: the value formula on a 25 USD denomination and its multiples; book-entry value prorated and rounded to the cent | 31 CFR 351.32, 351.70, https://www.law.cornell.edu/cfr/text/31/351.70 |
| Fixed rates and semiannual inflation rates of Series I since 1998, the change-month table, the worked composite example | https://www.treasurydirect.gov/savings-bonds/i-bonds/i-bonds-interest-rates/ |
| Fixed rates of Series EE since May 2005; the rate after 20 years may be changed | https://www.treasurydirect.gov/savings-bonds/ee-bonds/may-2005-and-later/ |
| Series I rates as data (fixed, semiannual inflation and combined rate per issue month and earning period) | Fiscal Data, https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/i_bonds_interest_rates |
| Redemption values Treasury publishes per issue month and redemption month (Savings Bonds Value Files; Series I per 25 USD, Series EE, code `N`, per 25 USD denomination, 12.50 USD issue price) | Fiscal Data, https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/sb_value |

## 2. The product in one paragraph

A savings bond is bought at its face value, to the cent (25 USD minimum). Its
issue date is the first day of the month of purchase. It earns interest on the
first day of each month, compounded every six months from the issue date, for
30 years. It can be cashed from 12 months after the issue date; cashed before
five years it loses the last three months of interest. Series I earns a
composite of a fixed rate (set at issue, for life) and a semiannual inflation
rate (announced each 1 May and 1 November). Series EE earns a fixed rate for its
first 20 years and is worth at least twice its purchase price at 20 years.

## 3. Primitives

Every new field is optional or a new union member: a terms document stored
before this change parses to what it parsed to (INV-BOND-001).

### 3.1 Schedule roll `FIRST_OF_PURCHASE_MONTH`

A second `rollDay` of a `LOT_PURCHASE_DATE` schedule: the periods of
`periodMonths` are counted from the first day of the month of the purchase date
(the issue date), not from the purchase day. `periodCount` 60 with
`periodMonths` 6 is 30 years; the maturity of a lot bought on 2026-11-20 is
2056-11-01.

### 3.2 Accrual `WHOLE_MONTHS_COMPOUND`

The value of one **reference amount** (`rounding.referenceAmount`) of face:

```text
PV(0)  = referenceAmount
PV(k)  = round(PV(k-1) x (1 + r(k) x periodMonths / 12), moneyDecimals)     end of period k
PV(k)  = max(PV(k), multiple x referenceAmount)   when the value floor names the end of period k (3.7)
V(k,m) = round(PV(k-1) x (1 + r(k) x periodMonths / 12) ^ (m / periodMonths), moneyDecimals)
```

`r(k)` is the annual rate of period `k`, `m` the whole calendar months elapsed
in the period on the day asked about (0 on its first day; interest is added on
the first day of a month, so every day of a month has the value of its first
day). `PV` is a redemption value, so it is a rounded figure: each period starts
from the rounded value of the one before (31 CFR 359.39, "PV = redemption value
at the beginning of the semiannual rate period"). The lot's value is the
reference value scaled to the holding and rounded again, which is the
`REFERENCE_AMOUNT` basis as it exists (31 CFR 359.55):

```text
lot value = round(V x quantity x faceValue / referenceAmount, moneyDecimals)
```

The interest of period `k` is what the value rises by, `PV(k) - PV(k-1)`, the
value floor's top-up included, never the unrounded `PV(k-1) x r(k) x
periodMonths / 12`: the rounding of every period end is part of what the bond
earns. The periods' interest therefore sums to the maturity value less the
purchase price exactly. Summing the unrounded accruals instead missed it by an
amount that grows with the holding (I202105 bought June 2021 at 5% semiannual
inflation: 2.34 USD on 1,000.00, 23.44 USD on 10,000.00).

The power with a fractional exponent is the only irrational figure of the
engine. It is computed in exact integers: `(1 + r / F) ^ m` exactly, then its
`periodMonths`-th root truncated at 30 decimals. The truncation error
(below 10^-28 of the value) cannot move a cent except on an exact half cent,
which an irrational root never is; `m = 0` and whole periods use no root.

Parser: `WHOLE_MONTHS_COMPOUND` needs a `LOT_PURCHASE_DATE` schedule with
`rollDay: FIRST_OF_PURCHASE_MONTH`, capitalization `COMPOUND_AT_PERIOD_END` with
`baseRounding: PER_PERIOD`, the rounding basis `REFERENCE_AMOUNT`, a
`FIXED_NOMINAL` principal and a rate rule that states one annual rate per
period (`FIXED`, `FIXED_PLUS_INFLATION_COMPOSITE`, or one of the two benchmark
rules); each other combination is refused with the field's path.

Decision (section 8 said "100 USD"): the reference amount is the unit the
regulation rounds on, which is the 25 USD bond for Series I and the 25 USD
denomination (12.50 USD issue price) for Series EE; the 100 USD figure of 31
CFR 359.55 is four (eight) times that rounded value, so prorating from either
gives the same cents. Section 6 checks this against Treasury's published values.

### 3.3 Rate rule `FIXED_PLUS_INFLATION_COMPOSITE`

```text
rateRule: { type, fixedRate, benchmarkId, rateDecimals }
CR = max(0, round(fixedRate + 2 x i + fixedRate x i, rateDecimals, HALF_UP))
```

`i` is the value of the `STEP` benchmark `benchmarkId` (unit `RATE_FRACTION`,
may be negative) in force on the first day of the period: the newest
observation dated on or before it, provided the series is covered through that
day. `rateDecimals` is 4 (a rate in percent to two decimals, 31 CFR 359.14).
An announced rate of the period (`announcedRates`) wins, as for every rule.
The rate schedule shows the observation and its value as the period's
benchmark, the fixed rate as its addend, and attributes the period's interest
to a fixed part (`interest x fixedRate / CR`, all of it when `CR <= fixedRate`)
and a benchmark part (the rest: inflation, the cross term and the rounding of
the rate). The rounding of the period end's value is shared in that proportion,
so with no inflation nothing is said to come from inflation.

A scenario's figures over a lot share the lot's interest rounded once: the
rounded fixed part, then the rounded announced part up to what is left (both may
round up), then the benchmark part as the rest. No part is negative and they add
up to the maturity value less the price to the cent. The chart's running figures
do the same (`buildBondInterestSeries`).

### 3.4 `FIXED` with `validPeriods`

`rateRule: { type: "FIXED", annualRate, validPeriods? }`: the rate is stated for
periods 1 to `validPeriods`; a later period has the rate announced for it
(`announcedRates`) or none. Absent means every period, as today. A Series EE
rate is fixed for 20 years (40 periods) and "may be adjusted" for the last 10.

### 3.5 Redemption window `earliestMonthsAfterPurchase`

An optional field of an `ON_DEMAND` redemption: a request is `TOO_EARLY` before
the day `earliestMonthsAfterPurchase` months after the start of the lot's first
period (the issue date under `FIRST_OF_PURCHASE_MONTH`). It is checked beside
`earliestDaysAfterPurchase`, which stays required (0 for a savings bond).
Treasury's tables value a bond issued in December 2025 at 0.00 in November 2026
and at 25.77 in December 2026, so the first day is the 12-month anniversary of
the issue date itself.

### 3.6 Penalty `FORFEIT_LAST_MONTHS_INTEREST`

`{ type, months, untilMonthsAfterPurchase }`: a redemption fewer than
`untilMonthsAfterPurchase` (60) whole months after the start of the first
period pays the value the lot had `months` (3) months earlier, computed by 3.2
with the rates of the period that earlier month falls in, and never earlier
than the start (so never below the purchase price). From month 60 on the
proceeds are the value. Only with `WHOLE_MONTHS_COMPOUND`.

### 3.7 Value floor `GUARANTEED_MULTIPLE_AT_MONTHS`

An optional top-level `valueFloor: { type, months, multiple }`: at the end of
the period that ends `months` (240) months after the start, the value is at
least `multiple` (2) times the purchase price (31 CFR 351.35(f)(2)); later
periods compound from the raised value. `months` must be a period end. Only
with `WHOLE_MONTHS_COMPOUND`.

### 3.8 Unit face 0.01

Data only: `faceValue` "0.01", so a lot's quantity is its purchase amount in
cents (a 1,000.00 USD bond is 100,000 units at a price of 0.01) and the lot
fold keeps its integer quantities. Under the `REFERENCE_AMOUNT` basis a
"per bond" figure of one cent has no meaning on the money grid; the offer's
projection values one reference amount instead of one unit (section 9).

## 4. Terms of each product

```text
I     instrument { marketability RETAIL_REDEEMABLE, faceValue "0.01" }
      saleWindow { from, to }                      the six months the fixed rate is sold for
      schedule { anchor LOT_PURCHASE_DATE, periodMonths 6, periodCount 60,
                 rollDay FIRST_OF_PURCHASE_MONTH, calendarId "US" }
      accrual WHOLE_MONTHS_COMPOUND, principalRule FIXED_NOMINAL
      rateRule { FIXED_PLUS_INFLATION_COMPOSITE, fixedRate <per series>,
                 benchmarkId US_I_BOND_INFLATION, rateDecimals 4 }
      capitalization { COMPOUND_AT_PERIOD_END, baseRounding PER_PERIOD }
      redemption { ON_DEMAND, earliestDaysAfterPurchase 0, earliestMonthsAfterPurchase 12,
                   latestDaysBeforeMaturity 0, blackouts [],
                   penalties [{ FORFEIT_LAST_MONTHS_INTEREST, months 3, untilMonthsAfterPurchase 60 }],
                   proceedsFloor null }
      rounding { moneyDecimals 2, mode HALF_UP, basis REFERENCE_AMOUNT, referenceAmount "25" }

EE    as I, with
      rateRule { FIXED, annualRate <per series>, validPeriods 40 }
      valueFloor { GUARANTEED_MULTIPLE_AT_MONTHS, months 240, multiple "2" }
      rounding.referenceAmount "12.5"
```

## 5. Series, fetch and benchmark

- **Series.** One series per six-month rate window: the fixed rate is the only
  per-series value. Code: the program and the window's first month, `I202611`
  and `EE202611` for bonds issued 2026-11-01 to 2027-04-30 (letters and digits,
  7 or 8 characters; a CUSIP code is 9 or 15). The month is `05` or `11`.
  `programOf` reads the prefix; `seriesCodeFor(program, saleDate)` names the
  window of a date, so the purchase form offers "Fetch I202611". No
  `currentSeries` and no `backfillCodes`: a series is fetched by a person
  (INV-BOND-008).
- **Fetch.** One GET of the program's rate page on `www.treasurydirect.gov`
  (provider `treasurydirect`, the existing door): the "Fixed rates" table of the
  Series I page, the rate table of the Series EE page. Each row is a date
  ("November 1, 2026") and a percent. Refused before any write (INV-BOND-006):
  a table that is not found, a row that is not a date and a percent, a date that
  is not 1 May or 1 November, a repeated date (`SOURCE_FORMAT_CHANGED`); a rate
  outside 0 to 20 percent, or a page whose "Current Interest Rate" block
  disagrees with the table's row for the block's window, or names a window the
  table does not list (`SOURCE_INCONSISTENT`). This is checked on every fetch,
  whichever window is asked for: a page whose two parts disagree is not trusted
  for any window, so in the hours a 1 May or 1 November update could leave the
  block ahead of the table, every fetch is refused and succeeds once the page is
  whole again; a window the table does not list
  (`SERIES_NOT_PUBLISHED`); a window before the template's first validated one,
  2003-05 for `I` and 2005-05 for `EE` (`TEMPLATE_NOT_VALIDATED`). The filled
  template goes through `parseBondTerms`; `termsVersion` 1, `publishedAt` the
  window's first day.
- **Benchmark `US_I_BOND_INFLATION`** (`STEP`, `RATE_FRACTION`, publisher
  Treasury, host `api.fiscaldata.treasury.gov`, provider `fiscaldata`): the
  semiannual inflation rate, one observation per announcement, dated the first
  day of its earning period. Read from the Fiscal Data rows of a chain of issue
  months, one every 29 years from the oldest (`1998-09`, `2027-09`, `2056-09`,
  each once it has begun), in one GET (`issue_year_month:in:(...)`). A bond
  earns for 30 years, so each issue month has a row for every earning period
  until its maturity and each link begins a year before the one before it
  matures: the 1998-09 rows stop in September 2028 and the 2027-09 rows carry
  on. Where two links overlap they must state the same rate, and a link that
  begins after the coverage so far is refused; a link with no rows yet leaves
  the coverage where the older links end. Each row states the fixed rate, the inflation rate and the combined
  rate, so each is cross-checked by the formula of 3.3; a row that disagrees, a
  repeated or unordered period, a start that is not the first of a month and a
  value that is not a decimal are refused. `coveredThrough` is the end of the
  newest earning period: a period that starts after it has no rate yet.

## 6. Numerical examples

Computed from the formulas of section 3 with the published rates; the "Treasury"
column is the value of the Savings Bonds Value Files for the same issue and
redemption month (per 25 USD for I, per 12.50 USD for EE). A reference
implementation of section 3 was run against every published value of eight
redemption months (2010-07 to 2027-05): 2,159 Series I and 1,590 Series EE
values, no difference. Rounding each period from the unrounded chain instead
differs in 1,436 and 1,158 of them, which is what settles 3.2.

| # | Case | Inputs | Expected | Treasury |
| --- | --- | --- | --- | --- |
| S1 | Composite rate | fixed 1.40 %, inflation 2.04 % | 0.0551 (0.0550856) | 5.51 % |
| S2 | Composite rate | fixed 2.00 %, inflation 0.28 % | 0.0257 (0.025656; 31 CFR 359.14) | |
| S3 | Composite rate, deflation | fixed 0.00 %, inflation -0.80 % | 0 (-0.0160 floored) | 0.00 % |
| S4 | I, January 2025, value in December 2026 | fixed 1.20 %; inflation 0.95, 1.43, 1.56, 1.67 %: rates 3.11, 4.08, 4.34, 4.56 %; PV 25.39, 25.91, 26.47 | month 23: value 26.97 (26.47 x 1.0228 ^ (5/6)); redemption 26.67 (month 20: 26.47 x 1.0228 ^ (2/6)) | 26.67 |
| S5 | The same bond, lots | 10,000.00 (1,000,000 units); 36.73 (3,673 units) | redemption 10,668.00; 39.18 (36.73 x 26.67 / 25 = 39.183564) | |
| S6 | I, December 2021, December 2026 (month 60: no penalty) | fixed 0 %; rates 7.12, 9.62, 6.48, 3.38, 3.94, 2.96, 1.90, 2.86, 3.12, 3.34 % | value and redemption 31.17 | 31.17 |
| S7 | I, January 2022, December 2026 (month 59: penalty) | the same ten rates | value 31.09; redemption 30.83 | 30.83 |
| S8 | I, December 2025: the 12 months | fixed 0.90 %; rates 4.03, 4.26 % | November 2026 `TOO_EARLY`; from 2026-12-01 redemption 25.77 (month 9: 25.50 x 1.0213 ^ (3/6)) | 0.00, 25.77 |
| S9 | I, November 2014, January 2016 (a period at zero) | fixed 0 %; rates 1.48, 0, 1.54 % | value 25.25; redemption 25.19 | 25.19 |
| S10 | Book-entry proration | par 34.59, 100 USD value 101.96 (25 USD value 25.49) | 35.27 (Appendix A to Part 359) | |
| S11 | EE, January 2025, December 2026 | 2.60 %; PV 12.66, 12.82, 12.99 | value 13.13; redemption 13.05 | 13.05 |
| S12 | EE, May 2007, at 20 years | 3.40 %; 12.50 compounds to 24.52 by May 2027 | April 2027: 24.45; May 2027: 25.00 (the floor) | 25.00 |
| S13 | EE, May 2006, after 20 years | 3.70 % | May 2026: 26.02 (above the floor); period 41 has no stated rate: December 2026 unknown; with 3.70 % announced for periods 41 and 42: 26.58 | 26.58 |
| S14 | EE, January 2022, December 2026 (month 59) and December 2021 (month 60) | 0.10 % | redemption 12.59; 12.60 | 12.59, 12.60 |

Golden cases: `adapters/us/savings-cases.json`, read by
`adapters/us/golden-savings.spec.ts`, each with its source; the expected figures
are these and Treasury's, never the engine's output.

## 7. Missing-data policy

As INV-BOND-002; nothing is defaulted.

- A Series I period that has started and whose inflation rate is not stored (the
  series is not covered through the period's first day): its rate is unknown,
  every figure that needs it is null, and `missing` names the benchmark, the
  period's first day and the publisher. A later period is projected only from
  an assumption (supplied, or the newest observation) and is marked `PROJECTED`.
  Exception: in the first month of such a period (`m = 0`) no interest of the
  period has been added, so the value is the period's start value, which only
  the earlier rates decide; it is shown, while the period's rate stays unknown
  in the rate schedule and in `missing`. The same holds for a Series EE period
  after `validPeriods` (S12, May 2027; S13, May 2026).
- A Series EE period after `validPeriods` with no announced rate: its rate is
  unknown (`rateSource` null), the value of a day in it is null with
  `earlyRedemptionRefusal: RATE_UNKNOWN`, the maturity value is unknown. This is
  never the 20-year rate carried on. Known limitation: nothing stores an
  announced rate for a US series yet, so an EE bond is unvalued from its 21st
  year (today: bonds issued May 2005 to December 2006; Treasury's tables show
  they kept their rate). See section 10.
- The value floor needs no data.
- Before 12 months the early redemption value is refused (`TOO_EARLY`), not
  zero: the lot still has its value.

## 8. What each figure is

- `grossValue`: the value without the penalty (31 CFR 359.39 FV). The holding
  is valued at it, as a Polish bond is valued before its redemption fee.
- `earlyRedemptionValue`: what TreasuryDirect shows and pays: the value three
  months earlier while the bond is younger than five years.
- `redemptionSplit`: `principal` the purchase amount, `deduction` the forfeited
  interest, `payout = principalReturned + interest` exactly (INV-BOND-009); at
  maturity the split of the 30-year value.

## 9. Surfaces

- `GET /bonds/offer` values one reference amount (25.00 or 12.50 USD), not one
  cent, for a series on the `REFERENCE_AMOUNT` basis, and names it in
  `referenceAmount`; its return is on that cost. A Series EE projection to
  maturity is unknown (periods 41 to 60), and the offer says the rate after 20
  years is not announced yet.
- The history reports a Series I fixed rate as its `addend`, and a six-month
  sale window covers each of its months.
- The rate rule description carries the fixed rate as the addend of a
  `FIXED_PLUS_INFLATION_COMPOSITE` rule; the client labels it "Fixed rate" and
  the benchmark "Semiannual inflation".
- The scenario presets of a Series I bond are 0%, 1.25%, 2.5% and 4%, half of
  the annual presets of the other benchmarks: `US_I_BOND_INFLATION` is a rate for
  six months and the composite counts it twice, so 0.025 is about 5% inflation a
  year. The client asks `readsSemiannualRate` of the rate rule, never the
  benchmark's id. The value a reader types is a semiannual rate too, as the
  field's label says.
- Labels: programs `I` and `EE`, benchmark `US_I_BOND_INFLATION`, the new
  penalty; English first, every locale in the final commit.

## 10. Invariants

INV-BOND-001 (optional fields; stored documents unchanged), INV-BOND-002
(unknown inflation rate and unknown EE rate after 20 years), INV-BOND-003 (exact
arithmetic; the one root is bounded as 3.2 says), INV-BOND-006 (the fetch
cross-checks), INV-BOND-008 (no series or benchmark without a person),
INV-BOND-009 (the split under the penalty).

To verify, and not built:

- That TreasuryDirect prorates a book-entry Series EE bond from the 12.50 USD
  figure (31 CFR 351.70 says "the CRV for a 100 USD principal amount"; the
  published table is per 25 USD denomination). A direct computation on 25.00
  differs by a cent in some months; an account statement would settle it.
- An announced rate for a Series EE bond's last ten years has no entry form
  (section 7).
- Paper bonds, pre-2005 EE and pre-2003 I (the scope paragraph).
- The gift box, the annual purchase limit and the tax deferral are not modelled.

## 11. Test matrix

| Area | Kind | Cases |
| --- | --- | --- |
| Parser | unit | each new member valid; unknown field; a number for a decimal; every refused combination of 3.2, 3.6, 3.7; `validPeriods` and `earliestMonthsAfterPurchase` absent parse as before; every stored fixture unchanged |
| Root | unit | `(1 + r) ^ (m / n)` against exact cases (a perfect power) and bounds; `m = 0`, `m = n` |
| Engine | unit | S1 to S3; S4 to S10 on terms written for the case; a lot bought on the 20th has the schedule of the 1st; value constant inside a month; `TOO_EARLY` to the day; penalty across a period boundary and clamped at the start; missing inflation rate started and not started; `validPeriods`; the floor; `payout = principalReturned + interest` |
| Adapter | unit, fixtures | series code grammar, `seriesCodeFor`, `programOf`; each program fetched from its saved page; every refusal of section 5; templates parse once filled |
| Benchmark | unit, fixture | the Fiscal Data rows parsed; negative rate kept; a row whose combined rate disagrees refused; `coveredThrough` |
| Golden | golden | section 6 through the adapter's templates |
| Performance | unit | a 20-year I and EE lot valued over ~7,100 days inside R1's per-day budget: each period end and each in-period month is computed once per lot (`engine/monthly-compound.ts` memo), never per day |
| Guards | guard | `adapter-docs.guard.spec.ts`, `no-automatic-bonds.guard.spec.ts` (`fixedRate` added to the per-series keys), `country-agnostic.guard.spec.ts` |
