---
title: "Budget wizard names its amounts as monthly, and on an income-linked budget only the income lines have a period"
author: Node
date: 2026-12-29
branch: claude/issue-3400
cost: { minutes: 3, tokens: 28320 }
id: l-b846a6e1
scope: repo
status: active
replaces: l-0cc17368
src: agent
touches:
  - frontend/src/components/budgets/BudgetWizardAmounts.tsx
  - docker-compose.e2e.yml
---

## Decided
- Issue #3400: the wizard keeps monthly entry for every budget type and says so; an Annual budget shows what it will save (twelve months of each amount) in the configure and review steps. No annual entry mode, because the issue asked for clarity without changing the model.
- On an income-linked budget only the outgoing lines and the float are percentages. Income lines stay monthly money and are still multiplied by twelve for an Annual budget, so they show both figures; the percentages and the mixed totals name no period.

## Tried and ruled out
- Dropping the period from the whole wizard once a budget is income-linked: it hid the yearly income that was being saved, which review caught.
- A separate annual column on phones: it is cut off at 320px, and page-level overflow checks do not see it because the card clips it. The yearly figure goes under the monthly one instead.
- Putting the "/mo" form inside a sentence that ends in a full stop: Polish, Russian and Ukrainian abbreviate it with a dot, giving two dots.

## Watch out
- The yearly figure comes from the unrounded suggestion, so it can differ by a few cents from twelve times the monthly amount shown. It is the amount that is saved.
- The review step still prints income-linked percentages with a currency symbol and subtracts them from income. That was there before and was left alone.
- Building both e2e images at once crashed the Docker daemon and wiped its images. Build frontend, then backend. The spending analysis endpoint is rate limited, so a script walking the wizard many times gets a 429.

In the code: frontend/src/components/budgets/BudgetWizardAmounts.tsx, BudgetWizardReview.tsx, utils/wizard-period-amount.ts, docker-compose.e2e.yml.
