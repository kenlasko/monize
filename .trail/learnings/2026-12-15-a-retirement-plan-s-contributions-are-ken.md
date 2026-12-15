---
title: "A retirement plan's contributions are reported in the plan's year and leave the category figures in every year"
author: Ken
date: 2026-12-15
branch: feat/retirement-accounts-phase4
cost: { minutes: 58, tokens: 807225 }
id: l-88fef2a7
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/de/taxes.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/es/taxes.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/fr/taxes.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/hi/taxes.json
  - frontend/src/i18n/messages/id/reports.json
  - frontend/src/i18n/messages/id/taxes.json
---

## Decided
- A contribution kind with a tax treatment is its own row on its tax line in the Tax Summary, for the plan's own contribution window (a February contribution lands on the earlier year). Both transfer legs of every row it counts leave the category read in every tax year, so nothing is claimed twice and nothing goes missing between two years.
- The row appears only when the kind counted something in the window. A missing exchange rate withholds at row level, like any category.
- A plan card lists every plan year at once, from the first counted contribution to the current year, with only the current year open. Ken asked for this in place of a year stepper, and for the open years to survive leaving the page.
- Only a choice the reader made is stored, so the next plan year opens by itself when it begins.
- A kind's payee, category and transfers switch sit together with no fold. Any combination works and at least one is required.

## Tried and ruled out
- A plan's year stepper with a request per year: Ken wants all the bars visible together.
- Folding the payee, transfers and tax line under an "optional" section: Ken asked for no hidden section.
- Offering 0.01 as the lower bound of the transfers-in register link: it hid small coin transfers.

## Watch out
- "Transfers into the plan only" totals never counted money going out. The report that they did came from the register link, which listed both directions of the plan account's transfers. Check the link before the matcher.
- A transfer from an account of a different plan counts as a contribution, and so does one from an account of the same plan outside that account's dates in the plan.
- The Jest pattern "retirement" matches every suite in a checkout whose path holds that word.

In the code: `backend/src/built-in-reports/tax-summary-plans.ts`, `backend/src/retirement-plans/retirement-plan-rows.ts`, `backend/src/retirement-plans/retirement-plan-summaries.ts`, `frontend/src/lib/retirement-plan-register.ts`, `frontend/src/store/retirementPlanYearsStore.ts`, INV-RETIRE-004, INV-RETIRE-005.
