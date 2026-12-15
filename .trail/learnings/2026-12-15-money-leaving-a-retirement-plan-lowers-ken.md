---
title: "Money leaving a retirement plan lowers its contributions, and a plan shows only its current year until asked"
author: Ken
date: 2026-12-15
branch: feat/retirement-accounts-phase5
cost: { minutes: 6, tokens: 17478 }
id: l-0fb30732
scope: repo
status: active
replaces: l-88fef2a7
src: agent
touches:
  - backend/src/retirement-plans/retirement-plan-rows.ts
  - backend/src/built-in-reports/tax-summary-plans.ts
  - frontend/src/store/retirementPlanYearsStore.ts
  - frontend/src/components/taxes/RetirementPlanCard.tsx
  - frontend/src/lib/retirement-plan-register.ts
  - website/docs/images/taxes-retirement-plans.light.png
  - website/docs/images/taxes-retirement-form.png
---

## Decided
- Money leaving a plan account under a contribution kind's category or payee lowers that kind's total, whether it is a transfer out or a withdrawal. Ken asked for this: the plan's number must be the total its register link shows. It also lowers the plan's row on the Tax Summary.
- With "Transfers Into the Plan Only" on, only money coming in counts. That switch, or a category of its own, is how a real withdrawal is kept out of the year's contributions.
- A plan card shows only the current plan year. "Show Other Years" adds the rest, folded, with the picker for a year not listed, and the browser remembers it per plan. Ken first asked for every year listed at once, used it, then asked for this.
- Expand All shows and opens every year of every plan. Collapse All folds the years but does not hide them, so Expand All then Collapse All gives every bar at once.
- A contribution kind with a tax treatment is its own row on its tax line in the Tax Summary, for the plan's own contribution window (a February contribution lands on the earlier year). Both transfer legs of every row it counts leave the category read in every tax year.
- The plan row appears only when the kind counted something in the window. A missing exchange rate withholds at row level, like any category.
- A kind's payee, category and transfers switch sit together with no fold. Any combination works and at least one is required.

## Tried and ruled out
- Hiding transfers out from the register link so that it agreed with the plan. Ken corrected this: the register was right and the plan's number was wrong.
- Never counting a transfer out (the first approved rule): a returned contribution stayed in the total.
- A plan's year stepper with a request per year, and an "optional" section folding the payee, transfers and tax line.
- Offering 0.01 as the lower bound of the transfers-in register link: it hid small coin transfers.

## Watch out
- When a plan's number and its register link disagree, ask which of the two is right before changing either.
- A transfer from an account of a different plan counts as a contribution, and so does one from an account of the same plan outside that account's dates in the plan. Ken confirmed both.
- The Jest pattern "retirement" matches every suite in a checkout whose path holds that word.

In the code: `backend/src/retirement-plans/retirement-plan-rows.ts`, `backend/src/built-in-reports/tax-summary-plans.ts`, `frontend/src/store/retirementPlanYearsStore.ts`, `frontend/src/components/taxes/RetirementPlanCard.tsx`, `frontend/src/lib/retirement-plan-register.ts`, INV-RETIRE-004, INV-RETIRE-005.
