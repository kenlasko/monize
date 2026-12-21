# Tasks: stock options

Task list for `docs/future-plans/stock-options.md`. Check a box only when its
gate passes and is quoted in the commit or PR. Before starting an unticked
task, check `git log --oneline --all` for work that shipped without its box.

## Before phase 1

- [x] The maintainer approves `docs/specs/stock-options.md`, with each choice
      of its section 14 confirmed or changed; the spec and this plan are
      edited to match and committed before any code.

## Phase 1 -- schema and the security model

- [x] Migrations: the four trade values of `investment_action` (the three
      base actions follow with their behaviour, phases 2 and 3, in a later
      migration on this branch); their charges; the `securities` option
      columns with value CHECKs and the same-owner foreign key; the data
      migration of spec section 6.5. `database/schema.sql` alongside.
- [x] `EMPLOYEE_OPTION` in `SECURITY_TYPES` and the frontend list; the four
      trades in `InvestmentAction` and `baseInvestmentAction`;
      `SHORT_OPENING_ACTIONS` replacing every short-sale test.
- [x] Security entity, DTOs, the option-terms rules in the write
      transaction, portable and support backup, action history, AI and MCP.
- [x] OCC symbol parser; security form option section; About card.
- [x] i18n: en and pseudo (other locales in the PR's last commit).
- [x] Gates (2026-12-20): backend `tsc`, `typecheck`, `lint`,
      `test:changed` 857/857 files; tree guards 69/69; 25 integration
      suites (support-backup and backup-restore re-run 61/61 after the
      exception fix); `verify-schema.sh`, `migration:lint`,
      `migration:lint:test`, `check-migration-prefixes.mjs` OK. Frontend
      `lint`, `type-check`, `i18n:check` clean; focused vitest 1855/1855.

## Phase 2 -- traded trades and expiry

- [x] `EXPIRATION` in `applyActionToQuantity` and the four folds: a long
      realizes minus its basis, a written position its credit (spec table A
      and D), through a helper outside the guard's SPLIT window.
- [x] The four trades through their bases in every fold; `SELL_TO_OPEN`
      read as a short opener everywhere `SHORT_SELL` is.
- [x] Oversell rules of spec section 7.
- [x] Migration adding `EXPIRATION` (and, in phase 3, `EXERCISE` and
      `ASSIGNMENT`) to `investment_action`.
- [x] Refusals of spec section 6.2 for `EXPIRATION` (only on an `OPTION`
      security), in the write transaction, on every entry point (form, bulk,
      AI, MCP); `EXERCISE` and `ASSIGNMENT` get theirs with their writer in
      phase 3.
- [x] Cash impact, income and category surfaces unchanged for the new
      actions (a spec per surface proves it).
- [x] Transaction form: the seven actions offered on an `OPTION` security
      only, a Contracts field writing units; AI and MCP tool schemas;
      split and scheduled refusals.
- [x] Holdings and portfolio: contracts display, "Expired, still open"
      with the closing actions, a missing price named per spec section 11.
- [x] `docs/system-invariants.md`: INV-OPTION-001 (SO-1) and -002 (SO-2)
      with `docs/verification-contract.md` rows.
- [x] Gates: as phase 1 without the migration ones; plus
      `test:unit -- position-basis-replay holdings investment-replay
      investment-report-data`.

## Phase 3 -- exercise and assignment

- [ ] `EXERCISE` / `ASSIGNMENT` writer: option row plus linked stock leg in
      one transaction, settling account chosen, `basis_adjustment` from the
      option's relieved basis or credit (spec section 6.3).
- [ ] `acquisitionCost` and the proceeds side of the four folds read
      `basis_adjustment`; spec tables B and C row for row.
- [ ] SO-6: any write to an option security's rows on or before an exercise
      re-derives the linked legs' adjustment in the same transaction; edit
      and delete cascade between the legs.
- [ ] Form, AI, MCP.
- [ ] INV-OPTION-003 (SO-3) and -004 (SO-6) in the catalog.
- [ ] Gates: as phase 2, plus `test:integration`.

## Phase 4 -- employee options

- [x] Employee option fold and `GET /securities/employee-options`
      (spec section 6.4), with spec table E and the section 11 cases.
- [x] Refusal of the four `OPTION_*` actions on a security that is not
      `EMPLOYEE_OPTION`, with the QIF and Money importers typing the security
      they write option events on.
- [x] `EMPLOYEE_OPTION` excluded from every valuation and total (SO-4); a
      spec per surface: net worth, portfolio, allocation, dashboard widgets,
      AI and MCP summaries.
- [x] Grant form: grant, strike, expiry, tax kind, underlying, vesting
      schedule (cliff then monthly or quarterly) writing future-dated
      `OPTION_VEST` rows: the grant route
      (`POST /securities/employee-options/grants`), the schedule generator,
      and the form with its tranche preview (percentages to ten places, so a
      monthly 75% over 36 months is 2.0833333333).
- [x] Exercise form: hold, same-day sale, sell to cover (spec section 8),
      refusing more than the vested outstanding before a write; the form and `POST /securities/employee-options/:securityId/exercise`, the
      group's delete, edit and VOID rules and its undo.
- [x] Employee options panel on the investment account and portfolio pages.
- [x] INV-OPTION-005 (SO-4); i18n; gates as phase 3:
      INV-OPTION-005 with its verification row, the `en` keys and
      pseudo-locales of both layers, the gates of both layers.

## Phase 5 -- Money import

- [x] 5a: Money Plus `act` 17, 18, 20 (and 19, unconfirmed) mapped. A
      security an employee option event acts on imports as `EMPLOYEE_OPTION`
      in every Money version (read from the events, not `SEC.sct`, whose
      codes move between releases), with `hsecLink` as underlying (imported
      even when never traded), the earliest Grant row's date and `dPrice` as
      grant date and strike, the latest Expire row's date as expiry, contract
      size 1 and tax kind NSO. Gate: `test:unit -- src/import/mny` 61 suites,
      1577 tests; eslint and tsc clean on the import files.
- [x] 5a check: the maintainer's file previews with no skipped employee
      option row (`mny:inspect`), and the German Money 2000 fixture's
      integration import passes with the option columns. Measured
      2026-12-20: 4,502 investment rows, none skipped, no traded option,
      holdings equal to the lots on all 13 positions.
- [x] 5b measure: the sample recorded (2026-12-20). Money Plus `act` 36 Buy
      to Open, 37 Sell to Close, 38 Sell to Open, 39 Buy to Close, 41 Expire
      (a held option), 42 Expire (a written one), 21 Short Sell, 22 Cover
      Short, 34 / 35 Transfer In / Out Short, 19 employee "Exercise & Sell"
      (the only employee exercise Money offers: `dPrice` the sale price, cash
      in `qty x (dPrice - strike)` through `TRN_XFER`); 40 unseen. Units are
      shares (2 contracts stored as 200). A traded option is `SEC.sct` 6 with
      `hsecLink`, `dPriceStrike`, `fCall` (absent on a put), `dtExpire`;
      `iBaseUnit` -1. A traded exercise has no code: an ordinary close (37 /
      39) at the option's per-share basis plus an `act` 1 / 2 of the
      underlying at strike +/- that price, same date and account, no
      `TRN_XFER` or `LOT` link. A trade with no cash link moves no cash in
      Money (Test Brokerage A (Cash) 19,798.05).
- [x] 5b map (maintainer decisions 2026-12-20): the codes above; option terms
      from `sct` 6 (contract size 100); `act` 19 as the same-day-sale
      employee exercise (phase 4) with its cash; an exercise pair recognised
      by shape (not by the localized memo) and rebuilt as `EXERCISE` /
      `ASSIGNMENT` with the linked stock leg at the strike and
      `basis_adjustment`, one warning per rebuilt pair naming where it differs
      from Money (Money adds a written put's premium to the stock's cost), a
      pair that does not match falling back to the two rows as written.
- [x] 5b fix in this PR (maintainer, 2026-12-20): a Money trade with no cash
      link (`hacctLink` empty, no `TRN_XFER`) writes no cash leg; today the
      importer charges it to the brokerage sleeve. The maintainer's file has
      26 such Buy / Sell rows (CIBC Self Directed RRSP 20, net 32.10; CIBC
      Investment 6, net 0). Confirmed 2026-12-20: Money shows 0.00 for "CIBC
      Self Directed RRSP (Contributions)", the balance the fix produces.
- [x] 5b fixture: the sample committed with its README entry; holdings and
      cash equal to Money's account list in `mny-parser.service.spec.ts` and
      the integration suite.
- [x] Spec sections 2 and 15 updated with what was measured (section 2.1).
- [x] Gates: as phase 3, plus `test:unit -- mny`. 2026-12-20: lint, tsc and
      typecheck clean; `test:unit -- src/import/mny` 62 suites, 1620 tests;
      `test:changed` 877/877 (97 guards); integration `mny-import` 52,
      `mny-import-job`, `mny-import-order`, `mny-import-category-attributes`,
      `mny-staging`, `investment-transactions`, `employee-options` 122.
      The frontend's `import.mnyWarnings.optionExerciseRebuilt` sentence is
      still to add.

## Phase 6 -- documentation and retirement of the plan

- [ ] Follow-up in the release after this one ships (its own PR): the
      contract migration adding `chk_securities_option_fields_type` and
      `chk_securities_grant_fields_type`, marked `-- contract-after:` this
      feature's release, with `database/schema.sql`.

- [ ] Website investments page: options section, screenshots.
- [ ] Demo seed: one traded call and one employee grant.
- [ ] End-to-end spec: buy to open, sell to close, record a grant, exercise.
- [ ] This plan and its tasks deleted; the spec's status set to built.
