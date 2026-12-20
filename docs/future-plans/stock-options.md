# Plan: stock options

Status: approved (2026-12-20). Builds `docs/specs/stock-options.md`
(issue #3166). Tasks and gates: `docs/future-plans/stock-options-tasks.md`.

## Assumptions a fresh session must hold

- Options live in ordinary investment accounts; no account type changes.
- Option quantities are units of the underlying (contracts x contract size),
  so no valuation path changes for traded options (spec decision 1).
- A written option is a short position: Sell to Open and Buy to Close are
  refinements of `SHORT_SELL` / `BUY_TO_COVER`, and every short behaviour of
  `docs/specs/money-investment-activities.md` sections 2.1 and 2.2 applies.
- The four basis folds are `replayPositionBasis`
  (`backend/src/securities/position-basis-replay.ts`), `computeHoldingsMap`
  and `getHoldingAt` (`backend/src/securities/holdings.service.ts`), and the
  investment report's fold
  (`backend/src/investment-reports/investment-report-data.service.ts`). A
  change to how an action folds is made in all four in the same PR, or a
  later review finds the one that was missed (it happened in #2975).
- `investment-replay.guard.spec.ts` looks only 25 lines past a SPLIT branch;
  put new fold logic in helpers, not inside the guarded window.
- Money Plus employee option codes are measured from the maintainer's file
  (2026-12-20): `act` 17 Grant (`TRN_INV.qty` options, `dPrice` strike),
  18 Vest (qty), 20 Expire (qty = vested, dated grant + 10 years). `act` 19 is
  presumed Exercise. Employee option securities are `SEC.sct` 8, linked to
  the company stock by `SEC.hsecLink`, with no symbol. No `TRN_XFER` row.
- Money Plus traded option codes: 36 Buy to Open, 37 Sell to Close, 42 Expire
  are read off the #3166 reporter's preview (amounts signed as BUY / SELL);
  38 to 41 are unknown until the sample file below is measured.
- Work happens in a worktree off `origin/main` (other sessions switch the
  shared checkout's branch). The maintainer asked for the whole feature in
  one PR (2026-12-20): every phase is a run of commits on one branch, the
  plan docs first, and the PR is opened once the phases are built. Tests run
  in the throwaway Docker container.

## Phases

| Phase | Delivers | Deploy class | Depends on |
| --- | --- | --- | --- |
| 1 | Schema and security model: option columns, `EMPLOYEE_OPTION`, the seven actions, `basis_adjustment`, data migration, security form option section, OCC symbol prefill | inert (nothing writes the new actions yet) | spec approved |
| 2 | Traded trades and expiry: the four refinements and `EXPIRATION` in every fold, contracts entry and display, the expired flag | neutral | 1 |
| 3 | Exercise and assignment: linked stock legs, `basis_adjustment` in the folds, SO-6 recompute | neutral | 2 |
| 4 | Employee options: summary endpoint, panel, grant form with schedule, the three exercises | neutral | 1, 3 |
| 5 | Money import: Money Plus 17 to 20 and `sct` 8 (from the maintainer's file); 36 to 42 and option SEC fields (from the sample); short codes if the sample settles them | neutral | 4 for employee rows, 3 and the sample for traded rows |
| 6 | Website docs and screenshots, demo seed, end-to-end spec, plan docs retired into the spec | none | 5 |

Phases are built in order on the one branch; 4's exercise flow needs 3's
stock-leg writer. Phase 5b waits for the sample file; if it is late, the PR
ships without 5b and the traded codes follow in their own PR.

## The Money sample file (phase 5b)

The maintainer records it in Money Plus (instructions given 2026-12-20). If
Money's wording or dialogs differ, what it offered instead is the finding.

- A new file, no password, fictional names only (it is committed as a
  fixture).
- Three investment accounts (Add Account, type "Investment"), each with an
  associated cash account: Test Brokerage A (cash 20,000.00 on 1/1/2025),
  Test Brokerage B (5,000.00), Test Brokerage C (5,000.00). The employee
  grant is its own account type in Money's Add Account wizard ("Employee
  Stock Option"), which creates the account "Test Employee Options" and the
  grant together: grant date, quantity, strike, then "Initial Vest x% after n
  months, Then Another y% every m months, Expire In z years".
- Stock Test Stock Corp, symbol TSTK, priced 50.00 on 1/2/2024 and 1/2/2025.
- Options created on first use, underlying TSTK, strike and expiry as named.

| # | Date | Account | Activity | Investment | Qty | Price | Commission |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1/10/2025 | A | Buy to Open | TSTK 12/17/2027 Call $60.00 | 2 contracts | 3.50 | 1.30 |
| 2 | 2/10/2025 | A | Sell to Close | the same call | 1 | 5.00 | 0.65 |
| 3 | 3/10/2025 | A | Exercise | the same call | 1 | as asked | 0 |
| 4 | 4/10/2025 | A | Sell to Open | TSTK 12/17/2027 Put $50.00 | 1 | 2.00 | 0.65 |
| 5 | 5/12/2025 | A | Buy to Close | the same put | 1 | 1.00 | 0.65 |
| 6 | 6/10/2025 | A | Sell to Open | the same put | 1 | 2.00 | 0.65 |
| 7 | 7/10/2025 | A | Exercise (assignment of row 6) | the same put | 1 | as asked | 0 |
| 8 | 1/15/2025 | A | Buy to Open | TSTK 6/20/2025 Put $45.00 | 1 | 1.00 | 0.65 |
| 9 | 6/23/2025 | A | Expire | the same put | 1 | | |
| 10 | 1/15/2025 | A | Sell to Open | TSTK 6/20/2025 Call $70.00 | 1 | 1.20 | 0.65 |
| 11 | 6/23/2025 | A | Expire | the same call | 1 | | |
| 12 | 8/1/2025 | B | Short Sell | TSTK | 10 | 50.00 | 1.00 |
| 13 | 9/2/2025 | B | Buy to Cover | TSTK | 5 | 45.00 | 1.00 |
| 14 | 9/15/2025 | B | Transfer Out Short, to C | TSTK | 5 | | |
| 15 | 10/1/2025 | C | Buy to Cover | TSTK | 5 | 40.00 | 1.00 |
| 16 | 1/2/2024 | Employee | Add Account > Employee Stock Option on TSTK: quantity 100, strike 20.00, Initial Vest 25% after 12 months, Then Another 25% every 12 months, Expire In 10 years | | 100 | 20.00 | |
| 17 | 3/3/2025 | Employee | Exercise and hold into A, market 50.00 | the grant | 25 | | |

Recorded alongside: whether Money asked for contracts or shares; every
question rows 3, 7, 14 and 17 asked and every row they generated; a
screenshot of each register and of the portfolio (quantities and cash per
account) as the ground truth. The phase measures, per row: `act`,
`TRN.amt`, `TRN_INV.qty` and `dPrice`, `LOT` open/close, `TRN_XFER` pairs,
and the option `SEC` fields (`fCall`, `dPriceStrike`, `dtExpire`,
`hsecLink`, `iBaseUnit`).

## How to verify a phase

Per `AGENTS.md`: the layer gates plus `test:changed`, `build` and
`test:integration` when an entity, a query or a migration changed, and
`migration:lint`, `scripts/verify-schema.sh` and
`node scripts/check-migration-prefixes.mjs` when a migration changed.
Each phase's tasks list the focused specs to run and what to observe.
