---
title: "A What If plan on bills is only simulated by the forecast's own code, and Apply is judged against what was reviewed"
author: Ken
date: 2026-12-30
branch: feat/bills-what-if
id: l-a34d20de
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-what-if.service.ts
  - docs/specs/bills-what-if.md
---

## Decided
- The scenario line is never adjusted from the baseline. The plan changes copies of the schedules and both go through the same projection, so the two lines cannot disagree for a reason other than the plan.
- Applying is one transaction. The request carries the figures the person reviewed, and any difference refuses all of it, because half a stored plan is worse than none.
- A new total for a split bill or a scheduled trade opens the normal editor instead of being stored directly: only the person can say how the lines share it.
- The plan stays in the browser, per person, and closing the bar always gives the normal chart back.

## Tried and ruled out
- Reading a refusal and a lost answer the same way: without a response the plan may have been stored, so the page says so and reads the schedules again.
- Taking an unknown amount as zero in the scenario: the line is withheld with the reason instead.
- Keeping a filled-in total only when the editor opens: switching to an account in another currency and back converted over it, so it is put back when the rate returns.

## Watch out
- An override lookup for a payment that was never edited answers 200 with an empty body, not null. That made the payment editor fail only against a real server.
- A bill keeps its earlier payments when a change starts later, so a new first date among them would draw payments twice. It is refused.
- The server removes only edits that are off the new pattern. Edits past the end date or the remaining count stay.
- The fresh documentation stack needs the demo seed before the pictures are taken.

In the code: `frontend/src/lib/what-if/`, `backend/src/scheduled-transactions/scheduled-what-if.service.ts`, `docs/specs/bills-what-if.md`, INV-WHATIF-001 to INV-WHATIF-003, issue #3404.
