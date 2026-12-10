# Add Shares cost basis: task list

The task graph for `docs/future-plans/add-shares-cost-basis.md`. The maintainer's
decisions are the table in the plan; read it first.

## How to use this list

- One task per PR. Each task names the files it may touch; anything outside
  that is its own task.
- Name INV-HOLDING-002 in every PR and link the task's issue.
- T2 and T3 start only once T1 has merged.

## Definition of done for every task

- Backend: `npm run lint && npx tsc --noEmit && npm run typecheck` and
  `npm run test:changed` clean.
- Frontend: `lint`, `type-check`, `i18n:check`, `test:changed`.
- A user-visible change updates its page under `website/docs/` and the
  regenerated pages (`npm run docs:build` in `frontend/`).
- New files staged (`git add -N`) before the tree-walking guards run.

## Task graph

| ID | Task | Depends on | Deploy impact | Status |
| --- | --- | --- | --- | --- |
| T1 | The basis rule: one predicate, every replay, writes and the assistant | none | changes basis, gains and average cost for existing priced Add Shares rows | [ ] |
| T2 | The transaction form takes an optional cost per share on Add Shares | T1 | none | [ ] |
| T3 | The Money importer maps `act` 12 to a priced Add Shares | T1 | new imports only | [ ] |

## T1: the basis rule

**Files:** `backend/src/securities/investment-replay.util.ts`,
`backend/src/securities/holdings.service.ts`,
`backend/src/securities/position-basis-replay.ts`,
`backend/src/securities/portfolio-calculation.service.ts`,
`backend/src/investment-reports/investment-report-data.service.ts`,
`backend/src/securities/investment-transactions.service.ts`,
`backend/src/ai/query/tool-definitions.ts`, their specs,
`docs/specs/realized-gain-basis-and-currency.md`, `docs/system-invariants.md`
(INV-HOLDING-002 mechanism text), and the next unreleased file in
`docs/release-notes/`.

**Change:**

- Replace `isQuantityOnlyAction(action)` with a row-level predicate that is true
  for `REMOVE_SHARES` and for an `ADD_SHARES` without a positive price. Every
  caller moves to it; no replay restates the price test.
- Holdings rebuild and as-of replay: a priced `ADD_SHARES` adds
  `acquiredBasis(tx, undefined)` to `totalCost`.
- Basis fold: a priced `ADD_SHARES` calls `acquire()`; an unpriced one keeps
  `quantity_only_action`.
- Period flows: a priced `ADD_SHARES` takes the `TRANSFER_IN` branch (a flow at
  the market price on its date, decision 2); an unpriced one stays incomplete.
- Investment report: a priced `ADD_SHARES` adds its cost to `costBasis` and
  leaves `basisKnown` alone. Its inflow is unchanged (`capitalIn`).
- Writes: create, update and preview accept an optional positive `price` on
  `ADD_SHARES`; `0` is stored as null. `totalAmount` stays `0`; charges stay
  refused. The bulk, assistant and MCP write paths take the same rule.
- Assistant tool text: `ADD_SHARES` may carry `price` as the per-share cost
  basis.
- Release note: existing Add Shares rows that carry a price (Money and QIF
  imports, API and assistant writes) now count it as cost basis, changing their
  gains and average cost.
- Stored holdings: a one-off rebuild, after upgrade, of every account holding a
  priced `ADD_SHARES` row (decision 4). It must run once per deployment and be
  safe to repeat.

**Acceptance:**

- Plan examples 1 to 3 as unit tests, through the holdings rebuild, realized
  gains, lots and the investment report, agreeing with each other.
- An `ADD_SHARES` with price `0` replays exactly as one with a null price.
- `REMOVE_SHARES` replays unchanged.
- After the refresh, an account holding a priced `ADD_SHARES` row stores the
  same average cost the live replays compute (INV-HOLDING-002).

## T2: the form

**Files:** `frontend/src/components/investments/InvestmentTransactionForm.tsx`,
its tests, `frontend/src/i18n/messages/en/*.json` plus every locale,
`website/docs/investments.md` and its regenerated page.

**Change:** Add Shares shows an optional "Cost per share" field (not Remove
Shares). Blank sends no price. The help text says that a blank cost leaves the
gains on those shares unknown. The investment-actions table in the user guide
says Add Shares can carry a cost basis.

**Acceptance:** blank saves an unpriced row; a value saves it as `price`;
editing an existing priced row shows its cost; Remove Shares shows no field.

## T3: Money `act` 12

**Files:** `backend/src/import/mny/model/mny-actions.ts`,
`backend/src/import/mny/map/map-investments.ts`, their specs,
`docs/ms-money-data-model.md`, `docs/specs/mny-import.md`,
`website/docs/importing-from-microsoft-money.md` and its regenerated page.

**Change:** `act` 12 maps to `ADD_SHARES`. A non-zero `amt` gives the price
(`|amt| / qty`); a zero `amt` leaves it unpriced. `act` 12 leaves
`MNY_UNCONFIRMED_ACTIONS`. Rows already imported are not touched (decision 3).

**Acceptance:** plan examples 4 and 5 as mapper tests, with no cash leg and no
income category; `unconfirmedInvestmentAction` no longer raised for `act` 12;
the `act` 12 section of the data-model document rewritten to match.
