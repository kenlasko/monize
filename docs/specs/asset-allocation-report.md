# Asset Allocation report, phase 1: drill-down

Status: **direction agreed by the maintainer on 2026-12-26**, with D5 changed to
his answer. No decision is open. Built.
Discussion: [#3280](https://github.com/kenlasko/monize/discussions/3280)
(`approved-to-build`; standalone report agreed there).
Builds on: [#3282](https://github.com/kenlasko/monize/pull/3282) (account cash
in the Cash asset class), merged 2026-12-24, and
[#3333](https://github.com/kenlasko/monize/pull/3333) (shared access to one half
of an investment pair), merged 2026-12-27.

Section 10 records each decision. D3 and D8 change existing charts, and the PR
description must say so, because people will see different numbers.

Read first: `docs/financial-calculation-contract.md` section 1 (missing data)
and `docs/specs/report-rounding-and-aggregation.md` (rules 2, 4, 6 and 8).

## 1. Scope

A new built-in report, id `asset-allocation`, in the Investment category. It
shows the current portfolio three ways: **By security**, **By asset class** and
**By country**.

- Clicking a slice lists what makes it up, with each item's value and share.
- A fund is listed with only the portion that counts toward that slice.
- The items add up to the slice.
- Clicking a slice on the Investments page chart opens the report on that slice.

Not in phase 1:

- targets and rebalancing (phase 2, its own spec). The author would like targets
  per country or region as well as per asset class, with slices that are off
  target flagged. Slice ids (section 8.2) are kept stable so that a target can
  refer to one;
- the By tag and By key views, whose slices overlap and stay inert on the
  Investments page chart;
- clicks on the dashboard widgets;
- allocation on a past date;
- any new AI assistant or MCP tool;
- changes to the Security Type and Geographic reports, other than the figures D3
  and D8 change (section 7.1).

No database change is needed.

## 2. What exists today

- `SectorWeightingService.computeLookThrough`
  (`backend/src/securities/sector-weighting.service.ts`) builds the asset class
  and country views. It returns each slice's direct and fund totals, not which
  securities they came from.
- The By security view comes from the portfolio summary: `buildAllocation` in
  `backend/src/securities/portfolio-calculation.service.ts`. Its items carry a
  name and symbol but no security id, so a link cannot identify one.
- `frontend/src/components/investments/AssetAllocationChart.tsx` draws the ten
  largest slices plus Other, through `collapseLookThrough`
  (`frontend/src/lib/look-through-allocation.ts`) for asset class and country,
  and `foldAllocationSlices` for security.
- `DonutCalloutChart` already accepts an `onClick` per slice, covering the
  donut, its labels and the legend.

## 3. What each slice contains

| View | Slice | Items listed |
|---|---|---|
| By security | a security | one row per account holding it |
| By security | Cash | one row per cash account |
| By asset class | a class | one row per security that contributes; in Cash, also one row per cash account |
| By country | a country or region | one row per security that contributes |
| By country | Cash | one row per cash account |
| any | Other | see section 3.2 |

A security held in several accounts is one row in the asset class and country
views, as it is one slice in the By security view.

### 3.1 A security's portion

The classification rules are the ones `computeLookThrough` applies today. This
report adds no second set.

| Case | Portion that counts toward the slice |
|---|---|
| Placed directly (a stock in Equities, or in its listing country) | its whole value |
| Split by saved weights | value x the weight for that slice |
| Two saved names meaning one class ("Stocks" and "Equity") | one row, both weights added |

Each row shows the **portion**, the **security's full value**, and the
**percentage of the security** that counts. A stock reads 100%.

**Country and region names are the user's own.** A fund's country split is free
text, so a portfolio can mix countries ("Canada"), regions ("Global",
"Emerging") and groupings such as "Fixed" for fixed income. Each is a slice in
its own right. The report does not regroup them, translate them, or treat one it
does not recognise as unclassified. Names differing only in capitals or
surrounding spaces are one slice, as today, and "Other" still means
unclassified. Account cash joins a "Cash" name if the user already has one.

### 3.2 Other

Other on the chart combines two different things, and the drill-down keeps them
apart:

1. **Smaller slices**: each slice ranked below the ten largest, as a row that
   opens like any other slice.
2. **Not classified** (asset class and country only): one row per security with
   a portion that belongs to no class or country, with the reason.

| Reason | When | What the reader can do |
|---|---|---|
| No breakdown | a fund with no saved split; in the asset class view, also a GIC or Other security | add one on the security's form |
| Breakdown below 100% | saved weights leave a remainder, or include an "Other" line | complete the split |
| Type has no class | for example an option | nothing; it is stated, not flagged as an error |
| No country for the exchange | a stock whose exchange is missing or not mapped | set the exchange |
| Type has no country | a bond, GIC or Other security in the country view: only funds can hold a country split | nothing |

## 4. Rules

- **R1. One response.** The slices and their items come from one valuation in one
  response, so a price change between two requests cannot make them disagree.
- **R2. Items add up to the slice.** The slice is the single rounding of its
  exact sum. The items are apportioned from it with `FxAggregate.apportionUnits`
  (rule 6 of the rounding spec), so the displayed items sum exactly to the
  displayed slice. An item can therefore sit one cent from its own rounding.
- **R3. The report and the Investments page agree.** For the same accounts, prices
  and rates, each slice's value and share equal what the existing endpoints
  return. Both come from one calculation, not two copies. Section 4.2 covers
  rates.
- **R4. Shares come from unrounded sums** (`shareOf`), never from displayed
  figures. Each item shows its share of the slice and of the portfolio. Shares
  are not apportioned, so a column can add to 99.9% or 100.1%.
- **R5. A partial sum is never captioned as a total** (section 5).
- **R6. The reporting currency** is used throughout, whatever the accounts'
  currencies, and the report names it.
- **R7. A person with shared access sees only accounts they can open** (section
  4.3). The user always comes from the JWT.

### 4.1 What each view's total covers

| View | Account cash today | Account cash in this change | Short positions |
|---|---|---|---|
| By security | counted when the net is positive | the same | left out |
| By asset class | counted when the net is positive (#3282) | the same | netted against the slice |
| By country | not counted | a Cash slice when the net is positive | netted against the slice |

The three views then cover the same money unless there is a short
position. Every country's percentage falls for a user who holds cash.

The Cash slice goes into the country calculation, so the report and the
Investments page chart both show it. As in the asset class view, naming one half
of a linked pair then brings in the other, and a `securityIds` filter leaves
cash out. Every other reader of the country figures is listed in section 7.1.

### 4.2 One exchange rate for the whole report

Today the portfolio summary, which feeds By security, prefers a live rate. The
asset class and country views use the latest stored rate, so one foreign holding
can differ slightly between views.

The report values all three views at the live rate, falling back to the stored
one, as the portfolio summary does (D7). The existing By asset class and By
country figures move to the same rate (D8), so a clicked slice opens on the same
figure.

### 4.3 Shared access

The maintainer's rule (D5): someone with shared access sees only items and
totals from accounts they can already open, and nothing hints at the others.

An investment account can be a linked pair, one half holding securities and the
other cash. The two halves are granted separately. For a person with shared
access:

- The other half of a pair is included only if they can open that half too.
- Every figure is worked out from their accounts alone: slices, items, totals,
  shares, and a security's full value.
- So are the notes. A missing price or rate, a short position or a net cash debt
  is reported only when it is in an account they can open.
- An account id they cannot open, in a link or a request, is treated like one
  that does not exist. No message says that something was left out.
- If none of the requested accounts can be opened, they see the normal empty
  state.

The owner still gets both halves by naming one.

**How it is enforced.** #3333 put this rule into the existing figures as
INV-DELEGATION-002. The accounts a person can open travel with the request, and
`missingLinkedHalves` in `backend/src/securities/investment-scope.util.ts` adds a
linked half only when the reader can open it. The report uses that helper and
does not widen accounts by hand, which
`backend/src/securities/linked-pair-widening.guard.spec.ts` checks. The accounts
named in a request are narrowed separately, by `scopeIds`. If a response is ever
cached on the server, its key includes `readableAccountsKey`.

## 5. Missing data

| Situation | Behaviour |
|---|---|
| A security has no price | Left out of every slice. The total is withheld (`null`), the known part is labelled as partial, and the security is named. |
| A security or cash balance has no exchange rate | The same, naming the currency pair. |
| Missing item belongs to the open slice | It cannot be valued, so it is not a row. The note above the table names it. |
| Everything is unpriced | No donut; the note names what is missing. Not shown as an empty portfolio. |
| No holdings and no cash | The normal empty state. Zero is known here, not missing. |
| The request fails | `ReportError` with a retry, never an empty report. |

The note is the existing `WeightingPartialNote`, and the total uses
`PartialTotal`.

### 5.1 Negative amounts

- **One overdrawn account among several.** It appears as a negative row, so the
  rows still add up to the Cash slice.
- **Net account cash below zero.** Account cash draws no slice, as today. A note
  under the chart gives the amount: "Account cash is a net debt of X and is not
  shown." Any cash held inside funds still forms the Cash class.
- **A short position** in the asset class or country view is a negative row. In
  the By security view it is left out, and a note names it.
- **A slice whose sum is zero or less** is listed in the table and not drawn.

### 5.2 Saved weights above 100%

The security form refuses a split above 100%. A split fetched from the price
provider is stored without that check. If one adds up to more than 100%, its
portions add up to more than the security is worth, and today's slices already
include that excess. Phase 1 keeps the slices as they are (R3) and shows the
true percentage. Correcting the stored weights is a separate change.

## 6. Worked examples

All in one currency. The slice values in A and C, and the rounding in B, match
what the code on the #3282 branch returned when run on 2026-12-24. The item rows
do not exist yet, so they and example D are worked by hand.

**A. Asset classes.** BAL, a fund worth 10,000, is 60% stocks and 35% bonds. STK
is a stock worth 4,000. EQF is an ETF worth 1,000 with no saved split. Account
cash is 5,000. The total is 20,000.

| Slice | Value | Share | Items |
|---|---|---|---|
| Equities | 10,000 | 50.0% | BAL 6,000 (60% of 10,000); STK 4,000 (100%) |
| Cash | 5,000 | 25.0% | the cash account 5,000 |
| Fixed Income | 3,500 | 17.5% | BAL 3,500 (35% of 10,000) |
| Other | 1,500 | 7.5% | EQF 1,000 (no breakdown); BAL 500 (breakdown below 100%) |

BAL's three portions add back to 10,000.

**B. Rounding.** Three items of 33.335 make a slice of 100.005, shown as 100.01.
Rounded separately they would be 33.34 each and add to 100.02. Apportioned they
are 33.34, 33.34 and 33.33, which add to 100.01.

**C. Overdraft.** A cash ETF is worth 1,000 and account cash is -500. The Cash
class is 1,000, the total is 1,000, and the note reports a net debt of 500.

**D. Mixed cash accounts.** Balances of 10,000 and -2,000 give a Cash slice of
8,000 with rows of 10,000 and -2,000.

## 7. Backend

One new endpoint beside the existing ones in
`backend/src/securities/portfolio.controller.ts`, with the same guards and the
shared access rule of section 4.3:

```text
GET /portfolio/allocation-breakdown?by=security|assetClass|country&accountIds=...
```

```typescript
interface AllocationBreakdown extends WeightingCompleteness {
  by: "security" | "assetClass" | "country";
  currencyCode: string;
  /** null while anything could not be valued. */
  totalPortfolioValue: number | null;
  slices: AllocationSlice[];          // every slice, largest first, not folded
  unclassified: AllocationSlice | null;
  /** Net account cash when negative, else null. */
  undrawnCashDebt: number | null;
  /** Short positions the security view leaves out. */
  undrawnSymbols: string[];
}

interface AllocationSlice {
  id: string;                         // section 8.2
  name: string;
  symbol: string | null;              // by security only
  key: string | null;                 // canonical class to translate; "cash"
  value: number;
  percentage: number;                 // of the portfolio
  items: AllocationItemDetail[];      // apportioned to `value`
}

interface AllocationItemDetail {
  kind: "security" | "account" | "cashAccount";
  id: string;
  symbol: string | null;
  name: string;
  value: number;                      // the portion in this slice
  fullValue: number;                  // the whole security or balance
  weightPercent: number;              // of fullValue
  percentageOfSlice: number | null;   // null when the slice is zero or less
  percentageOfPortfolio: number;
  reason?: "noBreakdown" | "partialBreakdown" | "typeHasNoClass"
    | "noCountryForExchange" | "typeHasNoCountry";
}
```

- `knownSubtotal` in this response is the sum of the slices and `unclassified`,
  the base of every percentage. It excludes net cash debt.
- `computeLookThrough` records each contribution as it folds it into a slice.
  The slice becomes the sum of its contributions, and the existing endpoints
  leave the contributions out.
- `computeTotalCashValue` also returns each account's converted balance, so the
  cash rows and the cash total share one conversion.
- The By security view uses the same valuation and applies `buildAllocation`'s
  existing rule of leaving out positions at or below zero.
- The live rates are loaded once per request with the portfolio summary's own
  `primeLiveRates`.
- `sector-weighting.service.ts` is already over the 800-line limit, so shaping
  the response goes in a new service.
- Existing responses gain fields and change none: an `id` on country and asset
  class items, and a `securityId` on By security items.

### 7.1 Existing screens that D3 and D8 change

The country figures come from one endpoint with several readers. The Cash slice
(D3) and the live rate (D8) reach all of them, so that two By country views
cannot disagree.

| Reader | D3 | D8 |
|---|---|---|
| Investments page chart, By country | Cash slice | live rate |
| Dashboard Geographic Allocation widget, Country view | Cash slice | live rate |
| Geographic/Exchange Allocation report, Country view | Cash slice, unless filtered to named securities | live rate |
| AI assistant and MCP country breakdown | Cash entry; the text that says country covers securities only is corrected | live rate |
| Investments page chart and dashboard widget, By asset class | none | live rate |

These go in their own PR before the report (section 11).

## 8. Frontend

### 8.1 The report

- **Toolbar**: view selector, account filter (remembered, as in the other
  reports), refresh prices, and CSV and PDF export.
- **Donut**: the ten largest slices plus Other, folded by the same two functions
  the Investments page uses, so both show the same slices.
- **Table**: one row per drawn slice. A row opens to show its items, as in
  `frontend/src/components/reports/SecurityTypeAllocationReport.tsx`. Clicking
  the donut opens the matching row and scrolls to it.
- **Item columns**: name, portion, share of slice, share of portfolio, full
  value, percentage counted. By security leaves out the last two, which are the
  portion again and always 100%. On a phone each row wraps into a card.
- **CSV**: one line per item, with its slice, for every slice and not only the
  open one. The PDF has the donut, the slice table and the open slice's items.
- All three views are always offered. A view with nothing classified says what
  to add and where.

### 8.2 Opening from the Investments page

```text
/reports/asset-allocation?view=assetClass&slice=canonical:equity&accounts=<ids or all>
```

- The slice id comes from the server: the class or country key
  `computeLookThrough` already uses, a security id, `cash`, or `other`.
- `accounts` is always sent, including `all`. Without it the report would open on
  its own remembered filter and could show different accounts from the chart.
- Accounts from a link apply to that visit and do not replace the remembered
  filter. Accounts then picked in the report are remembered, and the link's
  leave the address.
- View and slice stay in the address, so refresh and Back work.
- A slice that no longer exists opens the view with nothing expanded and says so.
- Slices are clickable by mouse, touch and keyboard.
- With one foreign-currency account selected, the Investments page By security
  chart is in that account's currency. The report is in the reporting currency
  and says so (R6).

The Investments page chart can lag its own summary after a price update, because
it fetches on page load and account change. Until that is fixed, the report can
open on a slightly newer figure than the slice that was clicked.

### 8.3 Registration, wording and documentation

- Register in `frontend/src/components/reports/report-definitions.tsx`, the
  report page's component map, and `/investments` in
  `frontend/src/lib/money-related-reports.ts`.
- Translate every string in every locale.
- Correct the country descriptions in
  `website/docs/investments.md`, `website/docs/dashboard.md` and
  `website/docs/reports.md`.
- Update `website/docs/reports.md` (13 investment reports become 14) and
  `website/docs/investments.md`, with screenshots, in the same PR.

## 9. Tests

| Area | Cases |
|---|---|
| Adding up (R2) | examples A, B and D; a currency with no decimals; a negative row |
| Unchanged slices (R3) | the existing weighting suite passes with only the country Cash cases changed; for one fixture, all three views equal the current endpoints, and By security equals the portfolio summary at equal rates |
| Portions | direct; split; two names for one class; remainder; "Other" line; weights above 100% |
| Reasons | one case per row of section 3.2 |
| Cash | in all three views: positive; mixed; net debt; linked pair named by either half; standalone; closed account; left out under a `securityIds` filter |
| Names | countries and regions side by side; an unrecognised name kept as its own slice; capitals and spaces merged; a user's own "Cash" |
| Rates | all three views value one foreign holding the same; no live rate falls back to the stored one |
| Shorts | negative row in asset class and country; left out and named in security |
| Missing data | no price; no rate on a security; no rate on cash; all unpriced; empty portfolio |
| Access | another user's account id returns nothing of theirs; invalid id and invalid `by` are refused |
| Shared access | with only the securities half granted, and with only the cash half: no item, total, share, full value or note reflects the other half; both halves granted; an id they cannot open gives the same answer as an unknown id; the owner is unchanged; the same cases on the existing asset class and country endpoints and the portfolio summary |
| Links | each view; `other`; `accounts=all` over a remembered filter; unknown slice; filter not overwritten |
| Interface | mouse and keyboard; phone layout; tag views inert; a late response does not replace a newer selection; failed request is not an empty report |
| Exports | CSV items add up to their slice; a partial result is labelled |

Invariants touched: INV-REPORT-005, INV-FX-001 and INV-DELEGATION-002. This
feature adds none.

## 10. Decisions

The maintainer replied on 2026-12-26 that the direction is right, and answered
D3, D5, D6 and D8 directly. D1, D2, D4 and D7 stand as proposed.

| # | Question | Decision |
|---|---|---|
| D1 | What does clicking a security show, in the By security view? | The accounts holding it |
| D2 | Should Other open? | Yes, split into smaller slices and Not classified |
| D3 | Should By country include account cash? | Yes, a Cash slice everywhere the country figures appear |
| D4 | How is net cash debt shown? | A note with the amount, no slice |
| D5 | What does a person with shared access see? | Only items and totals from accounts they can open, with no hint of the others. This replaces the draft's proposal to list the linked cash account. |
| D6 | One endpoint, or items added to the existing ones? | Either, provided the report and the existing charts use the same calculation. One new endpoint is used, over the shared calculation. |
| D7 | Which exchange rate should the report use? | The live rate the portfolio summary prefers, in all three views |
| D8 | Should the existing By asset class and By country charts use the live rate too? | Yes, one rate throughout |

## 11. Delivery

Two PRs, one concern each:

1. The Cash slice in By country and the live rate on existing charts (section
   7.1).
2. The report.

Because the work spans the backend and the frontend, a plan and task list in
`docs/future-plans/` come before any code.
