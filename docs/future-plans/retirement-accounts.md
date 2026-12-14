# Plan: retirement accounts (Taxes tool)

Executes `docs/specs/retirement-accounts.md`. Read the spec first; this plan
says what to edit, what to run and what to observe, and restates the
assumptions so a fresh session can pick up any phase. The task list is
`docs/future-plans/retirement-accounts-tasks.md`.

Nothing here starts until the maintainer has approved the spec, including the
nine choices of its section 15. Where a choice changes, the phase it reaches
is named under "If a section 15 choice changes" below.

## Assumptions (verified against `origin/main` at `9fb04e00f`, 2026-12-14)

- The Taxes section exists: `frontend/src/app/taxes/page.tsx` lists the tools
  as cards, `/taxes/payroll-deductions` and `/taxes/forms` are the two tools,
  and the Tools menu entry is in `frontend/src/lib/nav-links.ts`, owner-only.
- A Taxes tool's backend is one feature module: `backend/src/payroll-deductions/`
  and `backend/src/tax-forms/` are the patterns (entities, DTOs, pure helper
  files, service, controller, module). Neither records an undo entry.
- The Tax Summary is `getTaxSummary` in
  `backend/src/built-in-reports/tax-recurring-reports.service.ts`. Its read
  returns `RawTaxRow`s; `summarizeTaxRows` (`tax-summary-query.ts`) admits and
  converts them and `buildSections` (`tax-summary-sections.ts`) folds them by
  treatment, form and copy, line, category. The response is
  `TaxSummaryResponse` in `backend/src/built-in-reports/dto/tax-summary.dto.ts`; the assistant and MCP read
  it through `tax-summary-llm.ts`. The tax year is `taxYearRange`
  (`tax-year.ts`) over `user_preferences.tax_year_start_month` / `_day`.
- A DEDUCTIBLE or CREDIT transfer counts in the Tax Summary on its outgoing
  leg, only from an unflagged account into one of the owner's
  `is_tax_advantaged` accounts (CT-7, INV-TAXSUM-001); the rule is inline in
  the read's two transfer arms.
- A transfer row is `is_transfer = true` with `linked_transaction_id`, or a
  split line with `transfer_account_id`; a transfer can carry a category
  (`docs/specs/transfer-categories.md`). A transaction carries `payee_id`.
- An investment pair is an `INVESTMENT_BROKERAGE` account and its
  `INVESTMENT_CASH` partner joined by `accounts.linked_account_id`.
- A foreign key to a category, a payee or an account must be classified in
  `backend/src/categories/category-references.ts`,
  `backend/src/payees/payee-references.ts` and
  `backend/src/accounts/account-references.ts`; each has a spec that reads
  `database/schema.sql` in both directions. A `currency_code` column must be
  in the currency-reference SQL functions, checked by
  `backend/src/currencies/currency-references.spec.ts`.
- A new table is classified in the portable backup
  (`backend/src/backup/export-table-queries.ts`, `backup-format.ts`,
  `restore-plan.ts`, `restore-references.ts`, `restore-wipe.ts`), the support
  backup (`backend/src/backup/support-backup/support-backup-rules.ts`,
  `support-backup-integrity.ts`), `backend/src/database/demo-clear.ts` and the
  RLS buckets of `backend/test/integration/rls-enforcement.integration.spec.ts`.
  `demo-clear.spec.ts` and the other specs that read `schema.sql` are not
  selected by `test:changed`.
- Amounts convert through `ReportCurrencyService.buildConverter` and fold
  through `FxAggregate`; a missing rate is `null` with a known subtotal
  (INV-FX-001).
- `backend/src/common/doc-paths.spec.ts` does not scan `docs/specs/`; a path
  in the spec is checked by hand.

## Phases (one pull request each, in this order)

Every backend phase ends with `npm run lint && npx tsc --noEmit && npm run
typecheck` and `npm run test:changed` in `backend/`; every frontend phase with
`npm run lint && npm run type-check && npm run i18n:check`, `npm run
test:changed` and `npm run build` in `frontend/`. New files are staged
(`git add -N`) before the guards run. Extra gates are named per phase.

### Phase 1 -- schema, plan CRUD and the plumbing

- One migration and `database/schema.sql`: the six tables of spec section 6
  with their CHECKs, same-owner composite foreign keys, `updated_at` triggers,
  RLS policy and `ENABLE ROW LEVEL SECURITY` per table. Expand only.
- A second migration redefining the currency-reference functions to read
  `retirement_plans.currency_code`.
- `backend/src/retirement-plans/`: six entities, the plan DTO (accounts,
  limits and kinds nested, bounded lists) and the year DTO, the service
  (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, `PUT /:id/years/:taxYear`),
  controller, module, registration in `app.module.ts`.
- Pure helpers: `retirement-plan-window.ts` (deadline, window, plan year of a
  date, the RA-3 check, the weekend suggestion) and the account-overlap
  check. Every refusal of spec section 6.7 runs before the first write in the
  one `withScopedDb` transaction, the plan row locked.
- Reference lists: the kind's category and payee as `clear`, the plan
  account as its list requires; backup export, restore order and wipe;
  support-backup rules; demo clear; RLS buckets; error keys in the backend
  `errors` catalog.
- Gates: `npm run migration:lint:test && npm run migration:lint`,
  `scripts/verify-schema.sh`, `node scripts/check-migration-prefixes.mjs`,
  `npm run build && npm run test:integration`, and by name the specs
  `test:changed` skips: `npm run test:unit -- demo-clear category-references
  payee-references account-references currency-references`.

### Phase 2 -- the summary

- `retirement-plan-rows.ts`: the one query that returns a plan's candidate
  rows for a date range (spec decision 8 and table C), each with its matched
  kind or none, built from the existing investment-exclusion and VOID
  helpers. This is the function RA-4 names; phase 4 calls it too.
- `retirement-plan-summary.ts`: pure assembly of `RetirementPlanSummary`
  (kinds, limits in both room modes, unmatched transfers in), converting
  through `FxAggregate`.
- `GET /retirement-plans/summary?taxYear=`.
- The RA-1 source guard beside `payroll-deductions.guard.spec.ts`.
- `docs/system-invariants.md` entries for RA-1 to RA-4 and RA-6 with their
  honest status, and their `docs/verification-contract.md` matrix rows.
- Integration spec: table C row for row over a whole transfer and a split's
  transfer line; a foreign-currency row with and without a rate.
- Gates: `npm run build && npm run test:integration`,
  `npm run test:unit -- invariant-catalog-parity retirement`.

### Phase 3 -- the page

- `frontend/src/types/retirement-plan.ts`, `frontend/src/lib/retirement-plans.ts`
  (the API client and the client-side window helper for the form's preview).
- `frontend/src/app/taxes/retirement-accounts/` (the page) and
  `frontend/src/components/taxes/RetirementPlan*.tsx`: the plan cards with
  limit bars and kind rows, the year stepper, the plan form, the year form,
  the states of spec section 7.
- The Taxes landing card, and the nav link's owner-only handling if the
  route needs its own entry.
- `frontend/src/i18n/messages/en/taxes.json` keys, `npm run i18n:pseudo`, then every other locale as the
  last commit.
- `website/docs/taxes.md`: a Retirement Accounts section with screenshots,
  then `npm run docs:build`.
- Demo seed: an RRSP plan over the demo RRSP pair with a limit for the
  current year, so the demo page is not empty.
- `e2e/tests/retirement-accounts.spec.ts`: landing to the tool, create a
  plan, enter a year, read the bar.

### Phase 4 -- the Tax Summary

- `getTaxSummary`: load the owner's plans; drop from the category read both
  legs of every row a treated kind counts (RA-5); add each treated kind's
  figure for plan year N as a plan node, read through phase 2's row query.
- `TaxSummaryLine.plans` and `TaxSummaryPlan` in `backend/src/built-in-reports/dto/tax-summary.dto.ts`;
  `buildSections` folds a plan node into its line, form and section once;
  `tax-summary-llm.ts` carries the nodes.
- `frontend/src/components/reports/TaxSummaryReport.tsx` and
  `TaxSummarySectionCard.tsx`: the plan node with its window, the note, the
  register drill, the CSV columns; `frontend/src/lib/tax-summary.ts` types.
- `docs/specs/category-tax-groups.md` section 8.3 and CT-7's row gain a
  pointer to the plan rule; INV-TAXSUM-001's entry names RA-5, and RA-5 gets
  its own catalog entry and matrix row.
- Integration spec: table E row for row, added to
  `backend/test/integration/tax-summary-v2.integration.spec.ts` or beside it.
- `reports.json` keys, pseudo-locale, every other locale last;
  `website/docs/` report page and `npm run docs:build`.
- Extend the e2e spec: a contribution posted the following February appears
  on the earlier year's Tax Summary.
- Gates: `npm run build && npm run test:integration` and the Tax Summary
  specs by name: `npm run test:unit -- tax-summary tax-recurring-reports`.

### Phase 5 -- retire the plan

- When every box is ticked: give the spec a shipped header, delete this plan
  and its task list, and repoint every citation of either (grep the bare
  basenames too).

## What should be observed

- Phase 1: creating "Ken's RRSP" with the RRSP pair, deadline 1 March offset
  1, then `PUT .../years/2025` with deadline 2026-03-02 succeeds; a second
  plan naming the same account over overlapping dates is refused with no row
  written; a 2026 deadline on or before 2026-03-02 is refused.
- Phase 2: with the rows of spec section 10, the 2026 summary reads counted
  9,900, room 18,400, remaining 8,500, one unmatched transfer in of 2,000;
  2025 holds the 5,000 and the 1,000; with no 2026 figure entered the limit
  reads `null` and `used` still 9,900.
- Phase 3: the card shows "3 Mar 2026 to 1 Mar 2027" and the bar at 9,900 of
  18,400; stepping to 2027 shows "Not entered" and 700 used.
- Phase 4: the 2026 Tax Summary shows 9,900 on T1 line 20800 as a plan node
  with its window, where `main` shows 11,900 under the category; the 2027
  report no longer shows the 4,000 of February 2027; a user with no plan gets
  a byte-identical response apart from the empty `plans` arrays.
- Throughout: no posted transaction changes when a plan is created, edited
  or deleted.

## If a section 15 choice changes

| Choice | Reaches |
|---|---|
| 1, one limit and one matcher instead of lists | Phase 1 tables and DTOs, phase 2 assembly, phase 3 forms |
| 2, `TOTAL` only | Phase 1 column, phase 2 room, phase 3 year form |
| 3, shift the category's line instead of a kind's own | Phase 1 kind columns, all of phase 4 |
| 4, count the outgoing leg | Phase 2 row query, phase 4 drop rule |
| 5, category without descendants | Phase 2 row query |
| 6, start date instead of deadline | Phase 1 columns and window helper |
| 7, carry a missing year's limit | Phase 2 room, phase 3 states |
| 8, no conversion | Phase 2 assembly, phase 3 states |
| 9, holder as a record | Phase 1 schema; out of this plan's size |

## Out of scope

Everything in spec section 14, and the fork's superannuation code itself: it
is the source of several rules, not of any file here.
