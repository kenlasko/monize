---
title: "A paycheque's deductions are worked out once as its editor opens, for the day it falls on"
author: Ken
date: 2026-12-30
branch: fix/moved-paycheque-deductions
id: l-c6ef9c5f
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/forecast.ts
  - backend/src/payroll-deductions/payroll-deduction-cap.ts
---

## Decided
- The register looks a paycheque up by the day it falls on, not the day it was scheduled for: what is left to deduct depends on the payments before that day.
- The figures are read once, from a fresh schedule list, as the editor opens. The editor starts over whenever it is handed a new object, even an equal one, and loses what was typed.

## Tried and ruled out
- Remembering the figures per schedule list: a background reload brings a new list, so the editor still started over.
- Sharing a category's deduction over its lines inside the editor: the figure it gets is capped at the category's first line, so it cannot tell plenty of room from just enough. That sharing belongs where the expected figure is worked out, on the server, because the forecast reads the same figure.

In the code: `ScheduledOccurrenceActions.tsx`, `projectPayrollOccurrence` in `frontend/src/lib/forecast.ts`, `resolveExpectedPerPaycheque` in `backend/src/payroll-deductions/payroll-deduction-cap.ts`.
