---
title: "Budget wizard names its amounts as monthly, and claims no period on an income-linked budget"
author: Node
date: 2026-12-29
branch: claude/issue-3400
cost: { minutes: 51, tokens: 281633 }
id: l-0cc17368
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/budgets/BudgetWizardAmounts.tsx
  - frontend/src/components/budgets/BudgetWizardReview.test.tsx
  - frontend/src/components/budgets/BudgetWizardReview.tsx
  - frontend/src/components/budgets/BudgetWizardStrategy.test.tsx
  - website/docs/budgets.html
  - website/docs/budgets.md
  - website/docs/images/budget-wizard-float.light.png
  - website/docs/images/budget-wizard-float.png
  - website/docs/images/budget-wizard-step2.light.png
  - website/docs/images/budget-wizard-step2.png
---

## Decided
- Issue #3400: the wizard keeps monthly entry for every budget type and says so; an Annual budget shows what it will save (twelve months of each amount) in the configure and review steps. No annual entry mode, because the issue asked for clarity without changing the model.
- On an income-linked budget the labels stay plain "Amount" with no yearly figure, because the expense amounts there are percentages of income.

## Tried and ruled out
- A separate annual column on phones: it is cut off at 320px, and page-level overflow checks do not see it because the card clips it. The yearly figure goes under the monthly one instead.

## Watch out
- The yearly figure comes from the unrounded suggestion, so it can differ by a few cents from twelve times the monthly amount shown. It is the amount that is saved.
- The review step still prints income-linked percentages with a currency symbol and adds them to income. That was there before and was left alone.
- Building both e2e images at once crashed the Docker daemon and wiped its images. Build frontend, then backend. The spending analysis endpoint is rate limited, so a script walking the wizard many times gets a 429.

In the code: frontend/src/components/budgets/BudgetWizardAmounts.tsx, utils/wizard-period-amount.ts, docker-compose.e2e.yml.
