# Pre-euro currencies: retired codes and the fixed euro conversion rates

Status: approved by the maintainer on 2026-12-10 ("fix both"), implemented
alongside this document. It extends `docs/specs/exchange-rate-providers.md`
(the chain, its contract and its truth table, all unchanged) and
`docs/specs/frankfurter-v2-provider.md` (decision 5, superseded in part
below). Invariants touched: INV-FX-001 (unchanged: a rate for a date is still
`resolveFxRate` over stored observations) and INV-FX-005 (a third fiat
provider and its source slug).

## 1. What was wrong

A user imported a German Microsoft Money 2000 file whose history predates the
euro. Every Austrian schilling rate failed: the log read
`Yahoo Finance API returned 404 for historical ATSEUR=X` (and `EURATS=X`), and
the fill stored zero ATS/EUR rates. Two defects, observed on the public
instance on 2026-12-10:

1. **Frankfurter was never asked.** The adapter's `carries` reads
   `GET /v2/currencies`, which by default lists only the 161 currencies still
   issued. ATS, DEM, FRF, ITL and the other retired codes are absent, so the
   chain skipped Frankfurter and asked Yahoo, whose `carries` is always true.
   Yahoo answered 404, which is "answered, nothing", so the window was
   remembered as empty. `GET /v2/currencies?scope=all` lists 219 fiat codes:
   the 161 plus 58 retired ones, each with an `end_date`. `/v2/rates` already
   serves them (ATS/USD: 6,990 rows from 1979-12-31 to 2002-02-28).
2. **No provider has the right ATS/EUR rate on any date.** Even when asked,
   Frankfurter answers ATS/EUR with `[]` before 1999-01-04 (there was no euro)
   and with a floating blend from 1999 to 2002 (EUR/ATS 13.7865 on
   1999-01-04). The rate was irrevocably fixed at 13.7603 on 1999-01-01
   (Council Regulation (EC) No 2866/98), and that is the only rate at which
   a schilling amount converts to euros, for any date.

## 2. Decisions

1. **Frankfurter's currency list is read with `scope=all`.** `carries` then
   answers for the retired codes the instance serves history for, so ATS/USD,
   DEM/CHF and the rest reach Frankfurter's real historical rates. The
   compiled-in fallback list grows to the same 219 codes (section 4). Asked
   for a retired code's latest rate, the instance answers `200 []`, which is
   "answered, nothing": the refresh moves on exactly as it did before, so no
   new failure mode appears. A self-hosted instance that ignores the
   parameter answers the active list, which is today's behaviour.
2. **A fixed-rate provider, first in the chain.** `euro_fixed`
   (`EuroFixedFxProvider`, `backend/src/currencies/providers/euro-fixed-fx.provider.ts`)
   carries EUR and the eleven currencies the euro replaced on 1999-01-01 and
   answers a pair of EUR and one of those currencies with the fixed
   conversion rate. It makes no network call and has no breaker id. It is a
   fiat provider (`FX_PROVIDER_NAMES`), not a pair provider: a pair provider
   claims its codes, and claiming ATS would stop ATS/USD reaching Frankfurter.
   Rejected: the rates inside the Frankfurter adapter, because the rows would
   carry `frankfurter_v2` and be read as a central-bank observation
   (`frankfurter-v2-provider.md` decision 1). Rejected: a short-circuit in
   `resolveFxRate`, because every report reads stored rows, so a rate that is
   never stored is invisible to them.
3. **Only the eleven founding currencies.** For these the fixed rate is the
   right answer on every date: before 1999 there was no euro to quote, and
   from 1999 the rate was fixed. The chain takes a window from the first
   provider with any points and does not stitch providers within one window
   (section 5 of `exchange-rate-providers.md`). The later members (GRD 2001,
   SIT 2007, CYP and MTL 2008, SKK 2009, EEK 2011, LVL 2014, LTL 2015, HRK
   2023, BGN 2026) had a market rate against the euro before they joined, so
   a fixed answer would either overwrite that history or, if it covered only
   the years after joining, hide it behind the first provider's points.
   Section 6, open question 1.
4. **Only against EUR.** A pair of two founding currencies (ATS/DEM) is
   carried but answered with nothing, so the chain moves on to Frankfurter's
   market rates (to 2001 or 2002), which is the truth before 1999. From 1999
   those market rates are a floating blend around the legislated cross rate
   (open question 3). A founding currency against anything else (ATS/USD) is
   not carried. After the
   currency's withdrawal no provider has ATS/USD; converting through the euro
   is open question 2.
5. **Every weekday, any date.** A daily series is one observation per
   weekday in the window, at the fixed rate, however far before 1999 or after
   2002 the window reaches, and never after today: `getRateForDate` asks for a
   week past its date, and a row dated in the future would be an observation
   nobody made (INV-FX-001). Weekdays match what Frankfurter stores
   (`frankfurter-v2-provider.md` decision 3) and clear
   `MAX_OBSERVATION_GAP_DAYS`, so the gap planner sees the pair as covered;
   `resolveFxRate` carries Friday over the weekend. `fetchLatest` and
   `fetchLive` date the observation `todayYMD()`, or the Friday before it on a
   weekend. Answering after 2002 matters: an account that still holds
   schillings today is valued at the rate it would actually convert at.
6. **The observation is euro-based, as legislated.** The regulation states
   each rate as units of the national currency per 1 euro, to six significant
   figures. The provider answers `{ from: "EUR", to: "ATS", rate: 13.7603 }`
   whichever way round it was asked (`FxObservation` may come back in either
   orientation), so the exact figure reaches `canonicalRateRow`, which orients
   it. For the four codes that sort before EUR (ATS, BEF, DEM, ESP) the
   stored row is the reciprocal, `roundFxRate(1 / rate)` at ten decimal
   places (ATS to EUR 0.0726728342); the relative error is below 1e-9 for
   ATS, BEF and DEM and 7.3e-9 for ESP. The other seven are stored exactly as
   legislated.
7. **The UI names it.** Provider label "Euro conversion rates (fixed)",
   source label "Euro fixed rate". On the currency detail page its rows count
   under **Other** (`rateSourceGroup`), beside a Money import's: the named
   filters are the market providers a person may want to compare, and a fixed
   rate has nothing to compare.

## 3. The rates

Council Regulation (EC) No 2866/98 of 31 December 1998, units per 1 EUR:

| Code | Currency | Rate |
| --- | --- | --- |
| ATS | Austrian schilling | 13.7603 |
| BEF | Belgian franc | 40.3399 |
| DEM | German mark | 1.95583 |
| ESP | Spanish peseta | 166.386 |
| FIM | Finnish markka | 5.94573 |
| FRF | French franc | 6.55957 |
| IEP | Irish pound | 0.787564 |
| ITL | Italian lira | 1936.27 |
| LUF | Luxembourg franc | 40.3399 |
| NLG | Dutch guilder | 2.20371 |
| PTE | Portuguese escudo | 200.482 |

## 4. Frankfurter's list with `scope=all`, as observed on 2026-12-10

`GET {base}/currencies?scope=all` answers 258 entries: 219 `currency`, 35
`crypto`, 4 `metal`. Every code of the default list is in it. The 58 retired
fiat codes it adds:

ADP AFA ATS AZM BEF BGL BGN BRR BYB BYR CSD CUC CYP DEM ECS EEK ESP FIM FRF
GHC GRD HRK IEP ITL LTL LUF LVL MGF MRO MTL MZM NLG PLZ PTE ROL RUR SDD SIT
SKK SLL SRG STD TJR TMM TRL UAK VEB VEF XCU XEU YUM YUN ZMK ZRN ZWD ZWL ZWN
ZWR

```text
GET {base}/rates?from=1998-01-02&to=1998-01-06&base=ATS&quotes=USD
[{"date":"1998-01-02","base":"ATS","quote":"USD","rate":0.079069}, ...]
GET {base}/rates?from=1998-01-02&to=1998-01-06&base=ATS&quotes=EUR   -> 200 []
GET {base}/rates?from=1999-01-04&to=1999-01-06&base=EUR&quotes=ATS
[{"date":"1999-01-04","base":"EUR","quote":"ATS","rate":13.7865}, ...]
GET {base}/rates?base=DEM&quotes=USD,EUR                            -> 200 []
```

## 5. Consequences for stored state

- **Coverage is re-established once.** The coverage fingerprint is the ordered
  list of source slugs, so it becomes
  `euro_fixed,frankfurter_v2,yahoo_finance,yahoo_crypto` and every
  `exchange_rate_coverage` row reads as unestablished (INV-FX-005), as at the
  v2 cutover. That is needed here: the empty ATS/EUR windows already recorded
  under the old chain would otherwise be trusted. A pair with dense stored
  history plans nothing whatever its coverage row says, so the cost is one
  re-probe of the years no provider has.
- **Nothing is filled by itself for an existing ledger.** The post-upgrade
  sweep has already retired on a deployment that ran it, and the process's
  empty-window memory is cleared by the restart. A reader whose import already
  failed presses **Fill gaps** on the currency's page (or re-imports), and the
  fill reaches the new provider.
- **No schema change.** `exchange_rates.source` is `varchar(50)`, and
  `euro_fixed` joins the source guard's list.

## 6. Open questions

1. **The later members.** Answering GRD/EUR from 2001-01-01 and HRK/EUR from
   2023-01-01 needs the chain to take one window from two providers, split at
   the joining date, and to attribute each row to its own source. That is a
   change to `FxDailySeriesResult` and every caller of `dailySeries`, so it is
   a separate proposal. Until then their pre-joining history comes from
   Frankfurter (decision 1) and nothing answers after their withdrawal.
2. **A founding currency against a non-euro currency after 2002.** ATS/USD
   after 2002-02-28 is ATS/EUR (fixed) times EUR/USD (market). A cross-rate
   provider would need the chain to answer one pair from two observations.
   Rare in practice: a pre-euro balance is normally converted when the
   currency is withdrawn.
3. **Two founding currencies from 1999.** ATS/DEM from 1999-01-01 is fixed at
   1.95583 / 13.7603 (0.142135 DEM per ATS), but Frankfurter answers it with
   its floating blend (0.14208 to 0.14241 in the first week of 1999, observed
   2026-12-10) until 2001 and with nothing after. Answering the legislated
   cross rate from 1999 and Frankfurter before it has the same shape as open
   question 1: one window from two providers, split at a date.

## 7. Tests

| Case | Where |
| --- | --- |
| Each fixed rate, euro-based, for either orientation asked | `euro-fixed-fx.provider.spec.ts` |
| A series is every weekday in the window at the fixed rate, before 1999 and after 2002, and none after today | same |
| A latest or live rate on a weekend is dated the Friday before | same |
| Two founding currencies, or a later member, answered with nothing | same |
| Through the real chain: EUR/ATS from `euro_fixed`, ATS/USD and ATS/DEM from the next provider | same |
| The currency list is read with `scope=all`, and a retired code is carried | `frankfurter-v2-fx.provider.spec.ts` |
| The slug is on the guard's list | `fx-provider-source.guard.spec.ts` |
| The frontend mirror and labels | `exchange-rates.test.ts`, `currency-detail.test.ts` |
