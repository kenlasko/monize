---
title: "Demo seed: net worth from the first month, tags, rules and a closed-month budget"
author: Node
date: 2026-12-09
branch: claude/issue-2945
cost: { minutes: 76, tokens: 499312 }
touches:
  - backend/src/database/demo-seed-data/ledger-window.spec.ts
  - backend/src/database/demo-seed-data/transactions.ts
  - backend/src/database/demo-seed.service.spec.ts
  - backend/src/database/demo-seed.service.ts
  - e2e/readme/seed-tags-rules.ts
  - backend/src/database/demo-seed-budget.ts
  - backend/src/securities/investment-cash-payee.guard.spec.ts
  - e2e/readme/01-seed.spec.ts
  - backend/src/database/demo-seed-budget.spec.ts
  - backend/src/database/demo-seed-data/budgets.ts
---

## Decided
- The demo ledger opens on the 1st of the month twelve months back (`demoLedgerStart`) and runs through today. Accounts are created at noon UTC on that day: net worth snapshots read the day in the owner's timezone (Toronto), and midnight UTC put accounts with no rows of their own into the previous month without liabilities.
- Seeded BUYs and dividends post cash legs in the pair's `_cash` account via `resolveInvestmentCashLegText`, with an atomic balance delta; otherwise net worth steps up at each buy round.
- Tags on rows are derived from the demo rules (`demoRuleApplications`); `rules.spec.ts` holds each rule's JS `matches` equal to `evaluateRuleCondition` over `buildRuleFacts`.
- Budget months are closed through `BudgetPeriodService.closePeriod` (DatabaseModule imports BudgetsModule), after `seedSecurities`, so frozen actuals come from the finished ledger.

## Tried and ruled out
- Hand-writing closed `budget_periods` actuals: would disagree with live reads; use the service.
- Rollover on Shopping and the float: a year of splurges carried a growing deficit and the float piled up surplus.

## Watch out
- Ledger dates are local midnights; read them with `formatDateYMDLocal`, never `toISOString()` (a day early east of UTC).
- The pair's key maps to the brokerage in accountMap; `demoAccountOpeningBalance` gives `<key>_cash` the opening balance and the brokerage 0.
- New demo writers trip guards: `investment-cash-payee.guard.spec.ts` PRODUCERS (needs maintainer OK) and `income-flag-ok:` for `budget_categories.is_income`.
- `e2e/readme` showcase seed is idempotent by name; it now merges tags rather than replacing them.
- Verify end to end with the e2e compose override running `dist/database/seed.js` under DEMO_MODE (no frontend build needed).
