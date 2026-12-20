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

The maintainer records it in Money Plus with fictional data, in a new file:
one brokerage account with a cash account, a stock `TSTK` priced 50.00, a
call `TSTK 12/17/2027 Call $60.00` and a put `TSTK 12/17/2027 Put $50.00`,
then one row each:

1. Buy to Open 2 calls at 3.50, commission 1.30.
2. Sell to Close 1 call at 5.00, commission 0.65.
3. Exercise the remaining call.
4. Sell to Open 1 put at 2.00, commission 0.65.
5. Buy to Close it at 1.00 (opens and closes one written put).
6. Sell to Open 1 put at 2.00 again, then Exercise (assignment) it.
7. Buy to Open 1 put at 1.00, then Expire it.
8. Short Sell 10 `TSTK` at 50.00, Buy to Cover 10 at 45.00, and one short
   transfer in and out between two accounts.
9. An employee option grant of 100 at strike 20 with a one-year cliff, and
   an Exercise of the vested part.

Then Money's account list (cash and holdings per account) is noted as the
ground truth. The phase measures, per row: `act`, `TRN.amt`, `TRN_INV.qty`
and `dPrice`, `LOT` open/close, `TRN_XFER` pairs, and the option `SEC`
fields (`fCall`, `dPriceStrike`, `dtExpire`, `hsecLink`, `iBaseUnit`).

## How to verify a phase

Per `AGENTS.md`: the layer gates plus `test:changed`, `build` and
`test:integration` when an entity, a query or a migration changed, and
`migration:lint`, `scripts/verify-schema.sh` and
`node scripts/check-migration-prefixes.mjs` when a migration changed.
Each phase's tasks list the focused specs to run and what to observe.
