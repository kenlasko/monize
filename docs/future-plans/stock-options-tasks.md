# Tasks: stock options

Task list for `docs/future-plans/stock-options.md`. Check a box only when its
gate passes and is quoted in the commit or PR. Before starting an unticked
task, check `git log --oneline --all` for work that shipped without its box.

## Before phase 1

- [x] The maintainer approves `docs/specs/stock-options.md`, with each choice
      of its section 14 confirmed or changed; the spec and this plan are
      edited to match and committed before any code.

## Phase 1 -- schema and the security model

- [ ] Migration: the seven `investment_action` values; the `securities`
      option columns and their CHECK; `investment_transactions.basis_adjustment`;
      the data migration of spec section 6.5. `database/schema.sql` in the
      same commit.
- [ ] `EMPLOYEE_OPTION` in `SECURITY_TYPES` and the frontend list; the
      `InvestmentAction` enum; `baseInvestmentAction` refinements for the four
      trades; `SHORT_OPENING_ACTIONS` replacing every `=== SHORT_SELL` test
      (no behaviour change yet: nothing writes the new actions).
- [ ] Security entity, DTOs (bounded, validated: strike > 0, contract size
      1 to 10,000, underlying owned by the caller and not itself an option),
      create/update service, portable backup and support-backup plumbing.
- [ ] Refusals of spec section 6.2 (action on the wrong security type), in
      the write transaction, on every entry point (form, bulk, AI, MCP).
- [ ] OCC symbol parser with a unit spec; security form option section
      (underlying picker, right, strike, expiry, contract size; grant date and
      tax kind for employee options), prefilled from the symbol.
- [ ] i18n: en, pseudo, then every locale as the last commit.
- [ ] Gates: backend and frontend lint and typechecks, `test:changed`,
      `migration:lint:test`, `migration:lint`, `scripts/verify-schema.sh`,
      `check-migration-prefixes.mjs`, `build`, `test:integration`.

## Phase 2 -- traded trades and expiry

- [ ] `EXPIRATION` in `applyActionToQuantity` and the four folds: a long
      realizes minus its basis, a written position its credit (spec table A
      and D), through a helper outside the guard's SPLIT window.
- [ ] The four trades through their bases in every fold; `SELL_TO_OPEN`
      read as a short opener everywhere `SHORT_SELL` is.
- [ ] Oversell rules of spec section 7.
- [ ] Cash impact, income and category surfaces unchanged for the new
      actions (a spec per surface proves it).
- [ ] Transaction form: the seven actions offered on an `OPTION` security
      only, a Contracts field writing units; AI and MCP tool schemas;
      split and scheduled refusals.
- [ ] Holdings and portfolio: contracts display, "Expired, still open"
      with the closing actions, a missing price named per spec section 11.
- [ ] `docs/system-invariants.md`: INV-OPTION-001 (SO-1) and -002 (SO-2)
      with `docs/verification-contract.md` rows.
- [ ] Gates: as phase 1 without the migration ones; plus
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

- [ ] Employee option fold and `GET /securities/employee-options`
      (spec section 6.4), with spec table E and the section 11 cases.
- [ ] `EMPLOYEE_OPTION` excluded from every valuation and total (SO-4); a
      spec per surface: net worth, portfolio, allocation, dashboard widgets,
      AI and MCP summaries.
- [ ] Grant form: grant, strike, expiry, tax kind, underlying, vesting
      schedule (cliff then monthly or quarterly) writing future-dated
      `OPTION_VEST` rows.
- [ ] Exercise form: hold, same-day sale, sell to cover (spec section 8),
      refusing more than the vested outstanding before a write.
- [ ] Employee options panel on the investment account and portfolio pages.
- [ ] INV-OPTION-005 (SO-4); i18n; gates as phase 3.

## Phase 5 -- Money import

- [ ] 5a: Money Plus `act` 17, 18, 20 (and 19, unconfirmed) mapped;
      `SEC.sct` 8 to `EMPLOYEE_OPTION` with `hsecLink` as underlying and the
      Grant row's `dPrice` as strike; Money 2000's employee option type to
      `EMPLOYEE_OPTION`. The maintainer's file previews with no skipped
      employee row.
- [ ] 5b: the sample file recorded and measured (plan section "The Money
      sample file"), committed as a fixture with its README entry; 36 to 42
      and the option SEC fields mapped; holdings and cash equal to Money's
      account list in `mny-parser.service.spec.ts` and the integration suite.
- [ ] Spec sections 2 and 15 updated with what was measured.
- [ ] Gates: as phase 3, plus `test:unit -- mny`.

## Phase 6 -- documentation and retirement of the plan

- [ ] Website investments page: options section, screenshots.
- [ ] Demo seed: one traded call and one employee grant.
- [ ] End-to-end spec: buy to open, sell to close, record a grant, exercise.
- [ ] This plan and its tasks deleted; the spec's status set to built.
