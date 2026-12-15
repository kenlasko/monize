# Tasks: retirement accounts

Task list for `docs/future-plans/retirement-accounts.md`. Check a box only
when its gate passes and is quoted in the commit or PR. Before starting an
unticked task, check `git log --oneline --all` for work that shipped without
its box.

## Before phase 1

- [x] The maintainer approves `docs/specs/retirement-accounts.md`, with each
      choice of its section 15 confirmed or changed; the spec and this plan
      are edited to match and committed before any code.
      Approved 2026-12-14, all nine choices as written.

## Phase 1 -- schema, plan CRUD and the plumbing

- [x] Migration for `retirement_plans`, `retirement_plan_accounts`,
      `retirement_plan_limits`, `retirement_plan_kinds`,
      `retirement_plan_years`, `retirement_plan_limit_years` +
      `database/schema.sql` + RLS policy and enable per table.
- [x] Migration redefining the currency-reference functions for
      `retirement_plans.currency_code`; `currency-references.spec.ts` green.
- [x] Entities, plan DTO (nested accounts, limits, kinds) and year DTO.
- [x] `retirement-plan-window.ts`: deadline, window, plan year of a date, the
      RA-3 check, the weekend suggestion; unit spec over spec tables A and B.
- [x] Service and controller: `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`,
      `PUT /:id/years/:taxYear`; module; `app.module.ts`.
- [x] Every section 6.7 refusal runs before the first write, under the plan
      lock: ownership, account overlap across plans, a line not of its form,
      a kind with nothing to match on, a foreign limit, RA-3. A spec per
      refusal asserts nothing was written.
- [x] Naming either half of an investment pair names the pair.
- [x] Category, payee and account reference lists; their three specs green.
- [x] Portable backup (export, format, restore plan, references, wipe) and
      support-backup rules and integrity.
- [x] `demo-clear.ts` and the RLS buckets.
- [x] Error keys in the backend `errors` catalog, pseudo-locale regenerated,
      other locales translated.
- [x] Gates: lint, both typechecks, `test:changed`, `migration:lint:test`,
      `migration:lint`, `scripts/verify-schema.sh`,
      `check-migration-prefixes.mjs`, `build`, `test:integration`, and
      `test:unit -- demo-clear category-references payee-references
      account-references currency-references`.
      Locally: the integration specs phase 1 touches (retirement-plans,
      rls-enforcement, backup-restore, support-backup, schema-entity-parity);
      the full `test:integration` suite is CI's.

## Phase 2 -- the summary

- [x] `retirement-plan-rows.ts`: candidate rows and their matched kind
      (decision 8, first match wins), VOID and investment cash sides left
      out, `valid_from`/`valid_to` honoured.
- [x] `retirement-plan-summary.ts`: kinds, limits in `TOTAL` and
      `CUMULATIVE`, `missingYears`, unmatched transfers in, conversion with
      `null` totals and known subtotals; unit spec over spec table D and
      section 11.
- [x] `GET /retirement-plans/summary?taxYear=`, defaulting per plan to the
      plan year today falls in.
- [x] RA-1 source guard.
- [x] Integration spec: spec table C row for row (whole transfer and split
      transfer line), the section 10 example, a foreign-currency row with and
      without a rate.
- [x] `docs/system-invariants.md` entries for RA-1, RA-2, RA-3, RA-4 and RA-6
      and their `docs/verification-contract.md` rows;
      `test:unit -- invariant-catalog-parity`.
- [x] Gates: lint, both typechecks, `test:changed`, `build`,
      `test:integration`.
      Locally: the five retirement integration specs (retirement-plans,
      rows, summary, delegate-deletes, links-undo); the full
      `test:integration` suite is CI's. The integration spec IDs are
      INV-RETIRE-001 to -004 and -006 (spec RA-1 to RA-4 and RA-6).

## Phase 3 -- the page

- [x] `frontend/src/types/retirement-plan.ts`, `frontend/src/lib/retirement-plans.ts`.
- [x] `/taxes/retirement-accounts` page: plan cards, limit bars, kind rows
      with the register drill, year stepper, the "Not entered", "Not
      tracked", over-limit, unknown-rate and no-account states, the
      transfers-not-counted link.
- [x] Plan form (accounts with dates, deadline, limits, kinds with category,
      payee, transfers-in, limit, treatment and tax line) and year form
      (deadline with the weekend suggestion, one amount per limit).
- [x] Taxes landing card; nav handling; `nav-links` test.
- [x] Component tests for each state above and both forms.
- [x] `frontend/src/i18n/messages/en/taxes.json`, `i18n:pseudo`, every other locale as the last commit.
- [x] `website/docs/taxes.md` section, screenshots, `docs:build`.
- [x] Demo seed: an RRSP plan over the demo RRSP pair with this year's limit.
- [x] `e2e/tests/retirement-accounts.spec.ts`: create a plan, enter a year,
      read the bar.
- [x] Gates: `lint`, `type-check`, `i18n:check`, `test:changed`, `build`.

## Phase 4 -- the Tax Summary

- [x] `getTaxSummary` drops both legs of every row a treated kind counts from
      the category read, in every tax year (RA-5).
- [x] Plan nodes: each treated kind's plan-year figure under its form, copy
      and line, read through `retirement-plan-rows.ts`; a kind with no form
      in Unassigned; an untreated kind changes nothing.
- [x] `TaxSummaryPlan`, `TaxSummaryLine.plans`; `buildSections` folds a node
      once per line, form and section; `tax-summary-llm.ts`.
- [x] Report UI: the node with its window when not aligned, the note, the
      drill, the CSV columns; component tests.
- [x] Integration spec: spec table E row for row; a user with no plan gets
      the response `main` gives, plus empty `plans`.
- [x] `docs/specs/category-tax-groups.md` pointers; RA-5 catalog entry and
      matrix row; INV-TAXSUM-001's entry updated;
      `test:unit -- invariant-catalog-parity`.
- [x] `reports.json` keys, `i18n:pseudo`, every other locale last; report
      docs page and `docs:build`.
- [x] E2E: a contribution posted the following February shows on the earlier
      year's Tax Summary.
- [x] Gates: backend lint, both typechecks, `test:changed`, `build`,
      `test:integration`, `test:unit -- tax-summary tax-recurring-reports`;
      frontend `lint`, `type-check`, `i18n:check`, `test:changed`, `build`.

## Phase 5 -- retire the plan

- [ ] Spec given its shipped header; this file and the plan deleted; every
      citation of either repointed, bare basenames included.
