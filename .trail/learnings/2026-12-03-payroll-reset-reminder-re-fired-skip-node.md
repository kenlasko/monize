---
title: "Payroll reset reminder re-fired: skip when next period entered, keep dedupe row past purge"
author: Node
date: 2026-12-03
branch: claude/issue-2715
cost: { minutes: 7, tokens: 99948 }
touches:
  - backend/src/notification-center/notification-bounds.ts
  - backend/src/notification-center/notification.service.spec.ts
  - backend/src/payroll-deductions/payroll-deduction-reset-reminder.service.spec.ts
  - backend/src/payroll-deductions/payroll-deduction-reset-reminder.service.ts
  - docs/cron-jobs.md
  - docs/specs/payroll-deductions.md
  - docs/system-invariants.md
---

## Decided
- `PayrollDeductionResetReminderService.remind` skips a rule when `figuresForPeriod(rule, resetOn).fromPeriodStart === resetOn` (the next period has its own `payroll_deduction_rule_periods` row). An empty "next period" field writes no row, so that rule is still reminded.
- `pdr:reset:` added at the END of `STATE_KEYED_DEDUPE_PREFIXES` (bond code destructures the first two by position).
## Tried and ruled out
- Relying on the dedupe key alone: `NotificationService.purgeOld` deletes read/dismissed rows after 30 days (RETENTION_DAYS) unless state-keyed, and the reminder window is ~61 days, so the key was forgotten and the reminder re-raised.
## Watch out
- Any dedupe-keyed notification whose raising window is longer than 30 days must use a state-keyed prefix, or it repeats after the purge.
- `budget-alert.service.spec.ts` fails under a non-UTC local TZ; run with TZ=UTC.
