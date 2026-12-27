# Asset Allocation report, phase 1: task list

> Companion to [`asset-allocation-report.md`](./asset-allocation-report.md) (the
> plan) and `docs/specs/asset-allocation-report.md` (the spec). "Plan" and "spec"
> below mean those two.

## How to use this list (read first, every session)

- Two PRs. Each task is at least one commit; do them in order within a PR.
- Read `AGENTS.md`, the spec and the plan first. Check the plan's section 2
  still holds.
- Write the failing test before the change it covers.
- A task that needs a file it does not list stops and says so.
- Every figure is the server's. The frontend formats; it does not sum or divide
  money.
- Ask Dan before a push, a force-push, a rebase of a pushed branch, or a
  database change. Dan opens the PRs.

**Definition of done for every task**

- `backend/`: `npm run lint && npx tsc --noEmit && npm run typecheck` and
  `npm run test:changed`; `npm run build && npm run test:integration` when a
  query or access rule changed.
- `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`,
  `npm run test:changed` and `npm run build`.
- Stage new files before running a guard (`git add -N` is enough).
- New wording goes in the English catalogue first, then `npm run i18n:pseudo`.
  All locales are translated before the PR is opened.

## Tasks

| ID | Task | PR | Depends on | Status |
|---|---|---|---|---|
| A0 | Commit the spec, plan and this list | 1 | -- | [x] |
| A1 | Live rate in the shared calculation | 1 | A0 | [x] |
| A2 | Cash in By country, backend | 1 | A1 | [x] |
| A3 | Readers of the country figures | 1 | A2 | [x] |
| A4 | User guide, translations, acceptance | 1 | A3 | [x] built; Dan to test |
| B1 | Record contributions in the shared calculation | 2 | PR 1 merged | [ ] |
| B2 | Breakdown service and endpoint | 2 | B1 | [ ] |
| B3 | Shared access and integration tests | 2 | B2 | [ ] |
| B4 | Slice ids on existing responses | 2 | B1 | [ ] |
| F1 | Client, types and address handling | 2 | B2 | [ ] |
| F2 | The report | 2 | F1 | [ ] |
| F3 | CSV and PDF | 2 | F2 | [ ] |
| F4 | Links from the Investments page | 2 | B4, F2 | [ ] |
| F5 | Registration, user guide, translations, acceptance | 2 | F3, F4, B3 | [ ] |

## PR 1: existing charts

### A1. Live rate in the shared calculation

**Files:** `backend/src/securities/sector-weighting.service.ts` and its spec.

- Call `primeLiveRates` in `computeLookThrough` before the first conversion.
- Remove the comment about foreign cash using the stored rate.
- Find out whether the provider client caches live rates, and record the answer
  in the PR description.
- Tests: a foreign holding and foreign cash both use the live rate; no live rate
  falls back to the stored one; neither gives a withheld total and a named pair.

### A2. Cash in By country, backend

**Files:** `backend/src/securities/sector-weighting.service.ts` and its spec,
`backend/src/securities/portfolio.controller.ts` (API description).

- Plan 3.2: the cash bucket, the `cash` key, `countryKey`, and removal of
  `withLinkedPairs`.
- Correct the comments that say country covers securities only.
- Tests: positive cash; net debt gives no slice; one overdrawn account; missing
  rate; named by either half; `securityIds` leaves cash out; a user's own "Cash"
  merges; countries, regions and "Fixed" stay separate.
- For a portfolio with no short position, the country total equals the asset
  class total.

### A3. Readers of the country figures

**Files:** those in the plan's section 3.3 with their tests,
`frontend/src/types/investment.ts`, `backend/src/mcp/tool-output-schemas.ts` if
the payload is described there, and the English catalogue.

- Translate the cash slice wherever `countryKey` is `cash`.
- Correct the AI and MCP text.
- Tests: each reader shows the Cash slice; the AI sentence names the right base.

### A4. User guide, translations, acceptance

**Files:** `website/docs/investments.md`, `website/docs/dashboard.md`,
`website/docs/reports.md`, the built pages, and every locale.

- Run `npm run docs:build` in `frontend/`.
- Three code review passes, because this changes money figures.
- PR description: say plainly that existing By country and By asset class numbers
  change and why (requested by the maintainer), and give the two limits in plan
  3.1. Link #3280.
- Dan runs the PR 1 checks in plan section 6.

## PR 2: the report

### B1. Record contributions in the shared calculation

**Files:** `backend/src/securities/sector-weighting.service.ts`,
`backend/src/securities/portfolio-calculation.service.ts`, and their specs.

- Plan 4.1 steps 1 to 3.
- The reasons are the five in spec section 3.2.
- Tests: each slice equals the sum of its contributions; two names for one class
  give one row; an "Other" line and a shortfall are unclassified with the right
  reason. The existing suites pass unedited.

### B2. Breakdown service and endpoint

**Files:** `allocation-breakdown.service.ts` and its spec (new, in
`backend/src/securities/`), `backend/src/securities/securities.module.ts`,
`backend/src/securities/portfolio.controller.ts` and its spec.

- The response in spec section 7, items apportioned to their slice.
- Tests: spec examples A to D; the property test and the parity test in plan
  section 5; no price; no rate; empty portfolio; short position; weights above
  100%; invalid `by` and invalid id refused.

### B3. Shared access and integration tests

**Files:** a new integration spec beside
`backend/test/integration/delegate-linked-half.integration.spec.ts`.

- The Shared access row in spec section 9: securities half only, cash half only,
  both, and an id the person cannot open.
- Check items, totals, shares, full values and notes, not only the total.
- Another user's account returns nothing.

### B4. Slice ids on existing responses

**Files:** `backend/src/securities/sector-weighting.service.ts`,
`backend/src/securities/portfolio-calculation.service.ts`,
`backend/src/securities/portfolio.service.ts`,
`frontend/src/types/investment.ts`.

- Add `id` and `securityId`. Change nothing else.
- Check that the AI and MCP payloads do not grow because of it.

### F1. Client, types and address handling

**Files:** `frontend/src/lib/investments.ts`, `frontend/src/types/investment.ts`,
a new address module in `frontend/src/lib/`, and tests.

- Tests: each view; `other`; `accounts=all`; an unknown slice; an invalid view
  falls back to the default.

### F2. The report

**Files:** `AssetAllocationReport.tsx` and its tests (new, in
`frontend/src/components/reports/`), the English catalogue.

- Spec 8.1, with the notes in spec section 5.
- Accounts from a link do not replace the remembered filter.
- Tests: opening from the donut and from the table; Other in two groups;
  overdraft note; partial result; failed request; a late response does not
  replace a newer choice; phone layout; keyboard.

### F3. CSV and PDF

**Files:** the report component, using `frontend/src/lib/csv-export.ts` and
`frontend/src/lib/pdf-export.ts`.

- Tests: CSV items add up to their slice; a partial result is labelled in both.

### F4. Links from the Investments page

**Files:** `frontend/src/components/investments/AssetAllocationChart.tsx`,
`frontend/src/lib/look-through-allocation.ts`,
`frontend/src/components/investments/allocation-callout-slices.ts`, and tests.

- `DonutCalloutChart` already takes `onClick` per slice.
- Always send `accounts`, including `all`.
- Tests: the three views link to the right slice; Other links to `other`; tag
  views are inert.

### F5. Registration, user guide, translations, acceptance

**Files:** `frontend/src/components/reports/report-definitions.tsx`,
`frontend/src/app/reports/[reportId]/page.tsx`,
`frontend/src/lib/money-related-reports.ts`, `website/docs/reports.md`,
`website/docs/investments.md`, the built pages, every locale, and an end-to-end
case in `e2e/tests/reports.spec.ts`.

- Reports go from 13 to 14 investment reports in the user guide.
- Add screenshots.
- Three code review passes.
- PR description: say that existing figures do not change. Link #3280.
- Dan runs the PR 2 checks in plan section 6.
- Mark this list done and note both PRs.
