---
title: "Stock options ship as one pull request for every phase, not one per phase"
author: Ken
date: 2026-12-20
branch: feat/stock-options
cost: { minutes: 345, tokens: 1210181 }
id: l-82eb3f7e
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/stock-options-tasks.md
  - docs/future-plans/stock-options.md
  - docs/specs/stock-options.md
  - frontend/src/app/import/import-utils.test.ts
  - frontend/src/app/import/import-utils.ts
  - "frontend/src/app/securities/[id]/page.tsx"
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - frontend/src/components/investments/InvestmentTransactionList.tsx
  - frontend/src/components/investments/InvestmentTransactionListParts.tsx
  - frontend/src/components/reports/InvestmentTransactionHistoryReport.tsx
---

## Decided
- On 2026-12-20 Ken approved the stock options spec (issue #3166) with every section 14 choice as written, and asked for the whole feature in a single PR: the plan docs are the branch's first commit, not a [skip ci] commit to main, and each phase is a run of commits on the same branch.
- Because nothing merges between phases, the feature's migration stays editable: phase 1 adds only the four trade actions (refinements that classify through their base), and phases 2 and 3 add EXERCISE, ASSIGNMENT and EXPIRATION to the same unmerged migration along with their fold behaviour.
- The traded-option Money import (phase 5b) waits for a sample file the maintainer records; if it is late, the PR ships without 5b and the codes follow in their own PR.
- On 2026-12-20 Ken approved raising the MCP tools/list caps by the measured 754 bytes for stock options phase 1: manage_securities +634 (seven option-term fields and EMPLOYEE_OPTION in the type enum, no prose), list_investment_transactions and manage_investment_transactions +60 each (the four option trade names), TOTAL +754.
- The option terms stay on manage_securities so an AI client can set an option's underlying, strike, expiry and contract size, rather than leaving that to the security form.
- Money Plus's Add Account offers Employee Stock Option, Investment, Retirement and Watch. Employee Stock Option is a wizard that makes the grant's account and the grant together: grant date, quantity, strike, then "Initial Vest x% after n months", "Then Another y% every m months", "Expire In z years from the grant date". Money writes the future-dated vest and expire rows from those fields (act 18 and 20; the expiry at grant + 10 years in the maintainer's file).
- Monize's grant form (stock options phase 4) takes the same three vesting fields instead of a "cliff then monthly or quarterly" choice, so a Money user sees the shape they know.
- On 2026-12-20 Ken approved raising the MCP tools/list caps by the measured 26 bytes for stock options phase 2 (issue #3166): list_investment_transactions 2,950 -> 2,963 and manage_investment_transactions 5,150 -> 5,163, +13 each for the EXPIRATION action name in the enum, no prose. TOTAL +26.
- This sits on top of the phase 1 raise of 754 bytes, which was its own decision.
Ken approved the phase 3 MCP cap raise on 2026-12-20: +106 bytes. EXERCISE and ASSIGNMENT joined the action enum of both investment tools (+24 each), and manage_investment_transactions items took settlementAccountName with no description (+58), so the assistant can settle an exercise in another account.

In the code: backend/src/mcp/tools-list-budget.spec.ts, list_investment_transactions 2,963 -> 2,987, manage_investment_transactions 5,163 -> 5,245, total 82,134 -> 82,240.
- A Money investment row moves cash only when it is one side of a TRN_XFER pair with a row in a cash account. A row with no pair moves no cash, on every action, and the importer writes no cash leg for it. Ken confirmed this on 2026-12-20 against Money Plus itself: the sample's "Test Brokerage A (Cash)" shows 19,798.05, which only the two paired trades explain, and his real RRSP's cash account shows 0.00 where the importer used to write 32.10 from 20 unpaired 1996-1998 trades.
- Money Plus writes a traded option exercise or assignment with no activity code of its own: an ordinary option close (37 Sell to Close for a long option, 39 Buy to Close for a written one) at the option's per-share basis, plus an act 1 / 2 of the underlying at the strike plus or minus that price, same date and account, neither row paired to cash. The importer recognises the pair by that shape, never by Money's localized memo, and rebuilds it as EXERCISE / ASSIGNMENT with one warning per pair. Money adds a written put's premium to the stock's cost; Monize subtracts it.
- Act 19 is the employee "Exercise & Sell", the only employee exercise Money Plus offers: dPrice is the sale price and the paired cash is qty x (dPrice - strike). It is rebuilt as the same-day-sale employee exercise.
- A BUY, SELL or MISC_EXPENSE is an option exercise's stock leg only when
  `investment_transactions.exercise_leg` is true (and it still has a link).
  Every writer of a stock leg sets it; the paths that clear the link clear it.
- The employee over-exercise guard refuses only a write that leaves MORE
  options exercised beyond the vests on some day than before the write,
  compared day by day, not by the first over-exercised date alone (a second
  exercise on a later day would slip through). Imports (QIF, Money) record a
  grant's history as the file has it, so a grant can arrive over-exercised
  and must stay editable.

## Tried and ruled out
- One PR per phase off main (the retirement accounts precedent): Ken asked for a single PR this time.
- Dropping the seven option fields from manage_securities to keep the raise to the action names alone: offered, not chosen.
- Reading "linked BUY/SELL" as a stock leg: main's KMyMoney import links a
  bond BUY/SELL to its accrued-interest INTEREST companion, so those rows
  read their NULL basis_adjustment as an unknown option basis (unknown cost,
  read-only form) on data users already had.
- A post-write "never more exercised than vested" check on every write: it
  locked an imported over-exercised grant against a description edit, a
  VOID or a partial vest.

## Watch out
- Do not open the PR until the phases are built; ask before splitting it.

In the code: docs/future-plans/stock-options.md (assumptions), docs/future-plans/stock-options-tasks.md, branch feat/stock-options.
- The approval covers these measured numbers only. Later enum names (EXPIRATION, EXERCISE, ASSIGNMENT) grow the action tools again; bring their measured bytes to the maintainer.

In the code: backend/src/mcp/tools-list-budget.spec.ts, backend/src/mcp/tools/investments.tool.ts, backend/src/securities/security-option-terms.tool-schema.ts, commit df1d1aed9.
- An employee option grant is not created from an Investment account's activity list, so a sample-file recipe has to send the person through Add Account for it.

In the code: docs/future-plans/stock-options.md ("The Money sample file"), docs/specs/stock-options.md section 8 and section 14 choice 3.
- The approval covers these measured numbers only. EXERCISE and ASSIGNMENT (phase 3), and the settlement account field, grow the action tools again; bring their measured bytes to the maintainer per cap.

In the code: backend/src/mcp/tools-list-budget.spec.ts
- `hacctLink` agreed with TRN_XFER membership row for row in every file measured, but the pair is the rule.
- Traded options are `SEC.sct` 6 with `hsecLink` only in Money Plus numbering; in Money 2001/2002 sct 6 is an index.

In the code: backend/src/import/mny/map/map-investments.ts, map/option-exercise-pairs.ts, map/employee-exercise.ts, map/investment-cash.ts; fixture backend/src/import/mny/__fixtures__/sample-moneyplus-options.mny.
- The self-FK is ON DELETE SET NULL, so a database-side unlink cannot clear
  exercise_leg: the predicates keep the link check beside the flag.

In the code: `isExerciseStockLeg` (backend/src/securities/investment-replay.util.ts),
`notExerciseStockLegSql` (backend/src/securities/option-exercise.util.ts),
`isOptionStockLegRow` (frontend/src/lib/option-position.ts), migration
database/migrations/20261221063754_investment_exercise_leg.sql,
`beginGrantExerciseGuard` (backend/src/securities/employee-option-over-exercise.ts).
