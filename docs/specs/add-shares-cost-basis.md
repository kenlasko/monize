# Add Shares can carry a cost basis

Specification of a priced Add Shares: an `ADD_SHARES` row that states what its
shares cost, and how every replay, write path and the Microsoft Money importer
treat it. Raised by issue #2962, it shipped in release 1.23.0 as three PRs:
the basis rule in PR #2969 (merge 7396a0190, task T1), the transaction form's
optional cost per share in PR #2970 (merge b13470727, T2), and the Money
`act` 12 mapping in PR #2973 (merge 414520136, T3). The one predicate is
`isUnknownCostShareMovement` beside `isPricedShareAddition` in
`backend/src/securities/investment-replay.util.ts`, and the one-off refresh of
stored holdings is `backend/src/securities/add-shares-basis-refresh.service.ts`.
It touches INV-HOLDING-002. The plan is retired and this document is kept as
the specification the code is held to; the scope cuts below were deliberate
and nothing from the task list was left open.

## Goal

An `ADD_SHARES` row may state what its shares cost. With a positive per-share
`price` its basis is known (`quantity * price`); without one it stays unknown,
exactly as today. Nothing else about the action changes: no cash moves, no
income is recorded, and returns treat it as money put in.

## Why

Money's "Add Shares" activity (`act` 12) credits units with a cost basis and no
cash: an employer's match into a plan account, a gift, shares brought in from
outside. Monize has no action for that. `ADD_SHARES` records units of unknown
cost, so the Money importer maps `act` 12 to `REINVEST` instead, the only action
that adds shares at a stated value without cash. That keeps the basis but counts
the value as reinvested dividend income in the investment reports, and leaves it
out of capital put in, so a contribution reads as return. Issue #2962's reporter
had 82 such rows. An Add Shares that can carry a basis removes the trade-off for
the importer and for anyone entering a gift or a transfer from another broker by
hand.

## Maintainer decisions (2026-12-09)

| # | Question | Decision |
| --- | --- | --- |
| 1 | Existing `ADD_SHARES` rows that already store a price (Money `act` 15 and QIF `ShrsIn` / `Grant` / `Vest` imports, API, assistant and MCP writes) | **The price becomes their basis.** Accepted as a behaviour change, called out in the release notes. |
| 2 | How a priced Add Shares counts in returns and period capital gain | **At the market price on its date**, as a capital inflow: the treatment `ADD_SHARES` already has in returns and `TRANSFER_IN` has in the period flows. The stated cost is basis, not the inflow. |
| 3 | `act` 12 rows already imported as `REINVEST` | **Unchanged.** Only a new import maps them to `ADD_SHARES`. |
| 4 | Refreshing stored `holdings.average_cost` for existing priced rows | **A one-off server task, run once after upgrade**, rebuilds every account holding a priced `ADD_SHARES` row. No page offers a manual rebuild: `rebuildHoldings` in `frontend/src/lib/investments.ts` has no caller, so a release note cannot tell users to run one. T1 owns it. |
| 5 | QIF `Grant`, which maps to `ADD_SHARES` and whose price may be an option's strike | **Kept as basis**, per decision 1. |

## What exists

The table records the code as it stood before the change; its "Today" column
is the behaviour the change replaced.

| Surface | Today | File |
| --- | --- | --- |
| The unknown-cost predicate | `isQuantityOnlyAction` is true for every `ADD_SHARES` / `REMOVE_SHARES` | `backend/src/securities/investment-replay.util.ts` |
| What an acquisition cost | `acquisitionCost` already returns `quantity * price` for a row with a positive price and a zero total, and `null` with no price | same file |
| Holdings rebuild and the as-of replay | hold `totalCost` fixed across `ADD_SHARES` (the average falls) | `backend/src/securities/holdings.service.ts` |
| Shared basis fold (realized gains, lots, capital gains by period) | `ADD_SHARES` sets `basisGap = "quantity_only_action"`; `BUY` / `REINVEST` and an own-row `TRANSFER_IN` call `acquire()` | `backend/src/securities/position-basis-replay.ts` |
| Period flows | `ADD_SHARES` makes `flowsComplete` false; `TRANSFER_IN` is a flow at the market price on its date | `backend/src/securities/portfolio-calculation.service.ts` |
| Investment report | `ADD_SHARES` sets `basisKnown = false` | `backend/src/investment-reports/investment-report-data.service.ts` |
| Returns | `ADD_SHARES` is already `capitalIn` | `INVESTED_FLOW_KIND_BY_BASE_ACTION` |
| Writes | `create()` stores a given price as-is on `ADD_SHARES`; the form sends none | `backend/src/securities/investment-transactions.service.ts`, `frontend/src/components/investments/InvestmentTransactionForm.tsx` |
| Bonds | `acquisitionCostText` reads `total_amount`, which is 0 on `ADD_SHARES` | `backend/src/bonds/bond-ledger.ts` |
| Importers | Money `act` 15 and QIF already store a price on `ADD_SHARES`; KMyMoney stores none and warns `sharesAddedWithoutCost` | `backend/src/import/mny/map/map-investments.ts`, `backend/src/import/import-investment-processor.service.ts`, `backend/src/import/kmy/map/kmy-map-investments.ts` |

## The rule

- **Priced** means `price > 0`. A null price, and a stored `0` (the legacy blank
  the acquisition guard documents), stay unknown, never free.
- A priced `ADD_SHARES` is an acquisition: basis `acquisitionCost(row)`, in the
  security's currency, through the same path as an own-row `TRANSFER_IN`
  (`acquire()` in the fold, `acquiredBasis` in the holdings rebuild).
- `totalAmount` stays `0` and no cash leg is written. Charges stay refused.
- An unpriced `ADD_SHARES` behaves exactly as today. `REMOVE_SHARES` is not
  touched: it still marks the basis unknown.
- One predicate decides it. `isQuantityOnlyAction(action)` became the row-level
  `isUnknownCostShareMovement(row)` so no replay restates the price test; a
  source scan in the style of the existing replay guards holds it.

## Invariants

- INV-HOLDING-002 (every view replays the ledger the same way) is the one at
  risk: the holdings rebuild, the basis fold, the period flows and the investment
  report must all switch on the same predicate in the same release.
- `docs/specs/realized-gain-basis-and-currency.md` gains a priced example beside
  example 1, and its missing-data section narrows "`ADD_SHARES` / `REMOVE_SHARES`
  lot" to "an unpriced `ADD_SHARES` or a `REMOVE_SHARES`".

## Numerical examples

| # | History | Today | After |
| --- | --- | --- | --- |
| 1 | `ADD_SHARES` 100 (no price), `BUY` 100 @ 50, `SELL` 100 @ 60 | realized `null`, `quantity_only_action` | unchanged |
| 2 | `ADD_SHARES` 100 @ 40, `BUY` 100 @ 50, `SELL` 100 @ 60 | realized `null` | average cost 45, realized gain 1,500; no income recorded |
| 3 | `ADD_SHARES` 10 @ 100 on a day the market closes at 120 | period flows incomplete | basis 1,000; period inflow 1,200 (decision 2), so the period's capital gain starts from 1,200 |
| 4 | Money `act` 12, `amt` 392.99, `qty` 37.706223 | `REINVEST` 392.99: income 392.99 | `ADD_SHARES` at 10.422481: basis 392.99, income 0 |
| 5 | Money `act` 12 with `amt` 0 and `dPrice` 0 | `REINVEST` with no value | `ADD_SHARES` unpriced: basis unknown |

## Existing data

Decision 1 changes figures for rows already in users' ledgers, with nothing for
the user to do. Every replay that runs live (gains, lots, reports, returns) picks
it up on the next read. The stored `holdings.average_cost` changes only when the
holdings rebuild runs for that account, so until then the holdings page and the
live replays disagree. Decision 4 closes that gap.

## Scope cuts

- `REMOVE_SHARES` relieving basis at average cost (the unpaired `TRANSFER_OUT`
  behaviour). Today a removal marks the basis unknown; that stays.
- Bond basis. `acquisitionCostText` keeps reading `total_amount`, so a priced
  Add Shares of a program-linked bond keeps an unknown bond basis.
- Scheduled Add Shares stays quantity-only.
- Rewriting `act` 12 rows already imported (decision 3).

## Open questions

None. Both were settled as decisions 4 and 5.
