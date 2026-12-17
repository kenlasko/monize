---
title: A delegate sees a split schedule on a hidden account only as the lines that pay an account they can read
author: Ken
date: 2026-12-17
branch: fix/2365-leftovers
cost: { minutes: 32, tokens: 356204 }
id: l-d01f03d5
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/reports.json
  - frontend/src/i18n/messages/it/reports.json
  - frontend/src/i18n/messages/ja/reports.json
  - frontend/src/i18n/messages/ko/reports.json
  - frontend/src/i18n/messages/nl/reports.json
  - frontend/src/i18n/messages/pl/reports.json
---

## Decided
Issue #2365: a delegate who can read only the account a split schedule's transfer line pays now sees that schedule, but as a view built from an allowlist: only the readable transfer lines, the amount as their sum, the paying account masked, payee and name kept, everything else (description, category, tags, estimate, payroll, original amount) blanked. Overrides and occurrences are narrowed the same way.

## Tried and ruled out
Widening the delegate filter to "any line pays a readable account" and returning the row: it leaks the hidden account's full record (with balance) and the rest of the split, e.g. a pay cheque's gross salary. The transfer mask interceptor does not help: it only masks a transfer's counterpart and returns early on a split parent.

## Watch out
Occurrence narrowing lives in the service, not the controller, because only the service holds each occurrence's transfer lines. A loan line nobody could price is unknown (null), never the template amount.

In the code: backend/src/scheduled-transactions/delegate-schedule-view.util.ts (delegateScheduleView, delegateOccurrenceAmount), ScheduledTransactionsController.filterForDelegate, ScheduledTransactionsService.findEffectiveOccurrences(delegateReadable).
