---
title: Tax year start day picker is month-aware
author: Node
date: 2026-12-13
branch: claude/issue-3023
cost: { minutes: 7, tokens: 72977 }
touches:
  - frontend/src/components/settings/PreferencesSection.test.tsx
  - frontend/src/components/settings/PreferencesSection.tsx
  - frontend/src/components/settings/TaxYearStartField.tsx
  - frontend/src/lib/tax-summary.test.ts
  - frontend/src/lib/tax-summary.ts
  - website/docs/search-index.json
  - website/docs/settings-and-security.html
  - website/docs/settings-and-security.md
---

## Decided
- The Settings tax-year-start day list is `lastTaxYearStartDay(month)` (`frontend/src/lib/tax-summary.ts`): the month's length in a leap year, so February offers 29 (the server clamps to the 28th in a common year) and 31 Feb / 31 Apr cannot be picked (#3023).
- The month and day live in one `TaxYearStartField` state, not two `useSavedPreference` fields: switching to a shorter month with a later day selected clamps the day and saves both in ONE patch, reverting both on failure.
- Backend DTO left at 1-31 per field: stored rows may already hold a day past the month's end and the server reads that as the last day; the UI displays such a row clamped without writing.

## Watch out
- `useSavedPreference` writes exactly one key per change; two fields that must move together need their own combined state.
