# Asset Allocation report, phase 1: plan

How to build `docs/specs/asset-allocation-report.md`. That spec holds the rules,
examples and decisions; this plan holds the order of work and the code it
touches. The task list is
[`asset-allocation-report-tasks.md`](./asset-allocation-report-tasks.md).

Status: **approved to build; PR 1 built, PR 2 not started.** Discussion
[#3280](https://github.com/kenlasko/monize/discussions/3280). Written against
`main` at f265571e on 2026-12-27. Re-locate code by symbol, never by line.

## 1. What is built

| PR | Contents | What people see |
|---|---|---|
| 1. Existing charts | Cash in By country; one live exchange rate for the asset class and country figures | Different numbers on existing charts, for anyone with investment cash or foreign holdings |
| 2. The report | Drill-down endpoint, report page, links from the Investments page | A new report; existing figures unchanged |

PR 1 goes first so that the report opens on figures that already agree with the
chart that was clicked. Neither PR changes the database.

## 2. Assumptions, checked in the code on 2026-12-27

- `SectorWeightingService.computeLookThrough`
  (`backend/src/securities/sector-weighting.service.ts`) is the one calculation
  behind the country and asset class figures, for the charts, the widgets, the
  Geographic report, and the AI assistant and MCP.
- It already counts account cash when given `accountCashBucket`. Only the asset
  class view passes one.
- It resolves rates through `conversionToDefault`, which uses the stored rate
  unless the rate cache already holds one. `PortfolioService` fills that cache
  first with `primeLiveRates`; `computeLookThrough` does not.
- `primeLiveRates` falls back to the stored rate when no live one is available.
- Account cash is `currentBalance` in both paths, which already leaves out
  future-dated transactions.
- A linked half is added only when the reader may open it
  (`missingLinkedHalves`, INV-DELEGATION-002).
- `FxAggregate.apportionUnits` splits a slice's displayed value over its items so
  that they add up, in whole units of the currency.
- The three portfolio endpoints carry `@AllowDelegate()` and
  `@DelegateRequiresSection("investments")`.
- No report reads its state from the address today, so the link handling is new.

If one of these no longer holds, stop and correct the plan before coding.

## 3. PR 1: existing charts

### 3.1 One exchange rate

`computeLookThrough` calls `primeLiveRates` with its own rate cache once the
accounts and the reporting currency are known, before the first conversion.
Holdings and cash then share that cache. The comment there that says foreign cash
can differ from the portfolio summary is removed.

Two limits to state in the PR description:

- Requests more than ten seconds apart can use different live rates, so two charts
  can differ by a rate movement. Within one response there is one rate.
- `getSectorWeightings`, behind the Sector Weightings report and widget, keeps
  the stored rate. It is a separate calculation and outside the agreed scope.

**Cost.** The Investments page now needs a live rate in three requests where it
needed it in one: the summary, the country figures and the asset class figures.
On the maintainer's review of PR 1, `getLiveRate` shares one provider quote per
pair for ten seconds, so those requests cost one lookup per foreign currency
between them. A failed lookup is not kept. A portfolio in one currency asks
nothing.

### 3.2 Cash in By country

`countryLookThrough` passes a cash bucket, and a `canonical` function that
recognises only the name "Cash". A country named "Cash" by the user and the
account cash are then one slice with the key `cash`, which the frontend can
translate. Every other name stays the user's own.

With a cash bucket, naming one half of a pair already brings in the other, so
the `withLinkedPairs` argument has no caller left and is removed. A `securityIds`
filter still leaves cash out.

`CountryWeightingItem` gains `countryKey: "cash" | null`. Nothing is renamed.

### 3.3 Who reads the country figures

| Reader | Change |
|---|---|
| `frontend/src/components/investments/AssetAllocationChart.tsx` | translate the cash key |
| `frontend/src/components/dashboard/GeographicAllocationWidget.tsx` | the same, Country view only |
| `frontend/src/components/reports/GeographicAllocationReport.tsx` | the same; its total can now differ between Region and Country, so say what Country covers |
| `backend/src/ai/query/tool-definitions.ts` | the description says country covers securities only; correct it |
| `backend/src/ai/query/tool-executor.service.ts` | the incomplete-data sentence says the same; correct it |
| `backend/src/mcp/tools/investments.tool.ts` | check its text and correct it if needed, within the size budget |

## 4. PR 2: the report

### 4.1 Backend

1. `computeLookThrough` records each contribution as it adds it to a slice:
   slice key, holding, account, exact value, full value, and a reason when
   unclassified. The slice is the sum of its contributions. Existing responses
   drop the contributions and stay the same.
2. `computeTotalCashValue` also returns each account's converted balance. Its
   total is the sum of those.
3. The By security view runs through the same calculation, with one slice per
   security. It leaves out positions at or below zero, as `buildAllocation` does.
4. A new service, `allocation-breakdown.service.ts` in
   `backend/src/securities/`, turns contributions into the response in section 7
   of the spec: merges a security held in several accounts, apportions items to
   their slice, and works out shares.
5. `GET /portfolio/allocation-breakdown` in
   `backend/src/securities/portfolio.controller.ts`, with the same decorators
   and `scopeIds` call as its neighbours, and `by` checked against the three
   allowed values.
6. The existing items gain `id` (country and asset class) and `securityId` (By
   security), so a chart slice can name itself in a link.

Account names come only from the accounts the calculation resolved. The endpoint
never looks an account up by an id that the reader may not open.

### 4.2 Frontend

1. Types and `investmentsApi.getAllocationBreakdown`, deduplicated under the
   `investments:` cache prefix, so that a balance change clears it.
2. The report component, `AssetAllocationReport.tsx` in
   `frontend/src/components/reports/`: view selector, account filter, donut,
   table with rows that open, notes, CSV and PDF.
3. Address handling, in one small module with its own tests: read and write
   `view`, `slice` and `accounts`.
4. Clickable slices on the Investments page chart for the three views. The tag
   views stay inert.
5. Registration, wording in every locale, and the user guide.

The report folds slices with `collapseLookThrough` and `foldAllocationSlices`,
the same two functions as the chart. The comment in
`frontend/src/lib/look-through-allocation.ts` that says no drill-down can open
Other is corrected.

## 5. Risks

| Risk | Guard |
|---|---|
| An existing figure changes in PR 2 | A parity test compares the breakdown with the existing endpoints and the portfolio summary at equal rates; the existing suites pass unedited |
| Items do not add up to their slice | Property test over random holdings, weights and currencies, including one with no decimals |
| A shared user learns of an account they cannot open | Integration cases beside `backend/test/integration/delegate-linked-half.integration.spec.ts`, for items, totals, notes and links |
| A partial result reads as complete | Tests for no price and no rate in each view, and in the CSV and PDF |
| A user's own country and region names are regrouped | A test with countries, regions and "Fixed" side by side |

## 6. Testing by hand

The author tests each PR on a Docker setup before opening it. The test data differs
from production, so check relationships rather than exact amounts.

**PR 1**

1. Note the By country total and slices on the Investments page before switching
   branch.
2. Afterwards there is a Cash slice, and By security, By asset class and By
   country show the same total. They can differ if a short position is held, or
   by a few dollars on foreign holdings between page loads.
3. The dashboard Geographic Allocation widget shows the same Cash slice in its
   Country view.

**PR 2**

1. Click a slice in each view on the Investments page. The report opens on that
   slice, with the same accounts.
2. The items add up to the slice, to the cent.
3. A split fund shows only its portion, with its full value beside it.
4. Other opens into smaller slices and unclassified holdings, with reasons.
5. Refresh and Back keep the view and slice.
6. Repeat on a phone.
7. With a second login that has only one half of a pair, nothing from the other
   half appears.

## 7. Out of scope

Targets, variance and notifications (phase 2), clicks on dashboard widgets, past
dates, new AI or MCP tools, sector figures, and correcting stored fund weights
above 100%.
