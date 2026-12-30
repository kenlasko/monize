---
title: "Two paycheque lines in one deduction category take the year's room in the figures' order, not the bill's"
author: Ken
date: 2026-12-30
branch: fix/two-line-deductions
id: l-b86bfda7
scope: repo
status: active
src: agent
touches:
  - docs/specs/payroll-deductions.md
  - frontend/src/lib/forecast.test.ts
  - frontend/src/lib/forecast.ts
  - frontend/src/types/scheduled-transaction.ts
  - backend/src/payroll-deductions/payroll-deduction-cap.ts
  - frontend/src/lib/payroll-deduction-lines.ts
---

## Decided
- What a category's lines deduct together is the expected amount; the room is then shared over the lines, refunds first and then the largest deduction, on the server's posting and in the browser's projection alike.
- The projection answers by line id, and an editor is drawn from the same read of the bill the figures came from.
- The room is worked out from the maximum and what was paid, clamped again before every paycheque.

## Tried and ruled out
- Sharing in the order the bill lists its lines: a split stores no position and its rows come back in any order, so the posting and the projection could each reduce a different line.
- Answering per category with one amount per line position: a second read of the bill may return the lines in another order.
- Matching by line id with the bill as the page first drew it: saving a bill deletes and recreates its lines with new ids, so the editor silently fell back to uncapped amounts.
- Starting from the room left alone: it is already clamped at 0, so a refund in an over-collected year opened room the server does not give.
- Counting every transfer line that carries the category as paid: within one currency the row on its other side holds the category too and cancels it.

## Watch out
- An edited transfer line to a foreign account the bill does not pay into is only known to be foreign when it states the amount received.

In the code: `applyPayrollDeductionCaps` in `backend/src/payroll-deductions/payroll-deduction-cap.ts`, `frontend/src/lib/payroll-deduction-lines.ts`, `spendPayrollDeductions` and `currentSchedule` in `frontend/src/lib/forecast.ts`.
