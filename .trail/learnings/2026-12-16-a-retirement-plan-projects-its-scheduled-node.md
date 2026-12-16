---
title: "A retirement plan projects its scheduled contributions through a module of its own, and suggests only amounts that keep a schedule's direction"
author: Node
date: 2026-12-16
branch: claude/issue-3085
cost: { minutes: 1, tokens: 2393 }
id: l-851137df
scope: repo
status: active
src: agent
touches:
  - backend/src/retirement-plans/retirement-plan-projection.ts
  - frontend/src/components/taxes/RetirementPlanScheduledContributions.tsx
  - docs/specs/retirement-accounts.md
---

## Decided
- Issue #3085: the current plan year (only) projects what Bills & Deposits schedules would still put into the plan before the window ends, on the same bar, in a Scheduled Contributions box beside Contributions by Kind, and on the dashboard widget. Each row an occurrence would post is matched to a kind with firstMatchingKind, the rule a posted row is matched by, so the projection agrees with what the plan counts once the occurrence posts.
- The occurrences are read through a separate RetirementPlanProjectionsModule that imports ScheduledTransactionsModule and exports only its read. The retirement plans guard (RA-1) bans importing the scheduled transactions module from the plans module, because its service posts occurrences; the intermediate module keeps that ban intact rather than routing around it.
- The suggested amount is (room - used - every other projected row on the limit) / the occurrences that follow the schedule's own amount, rounded down at the plan currency's places. An override that states its own amount, or an estimated occurrence, keeps its figure and counts on the "other" side. The client writes it with PATCH /scheduled-transactions/:id { amount }.
- A foreign leg converts at the rate of the day the plan is read, because an occurrence is priced at what it would post on that day.

## Tried and ruled out
- Offering a positive amount to a counted transfer out of the plan: it would have turned a withdrawal into a contribution. Such a schedule reads TAKES_OUT.

## Watch out
- Not projected: a split booked on a plan account itself, investment schedules, transfers between two accounts of the same plan (spec section 16.1).

In the code: backend/src/retirement-plan-projections/, backend/src/retirement-plans/retirement-plan-projection.ts, frontend/src/components/taxes/RetirementPlanScheduledContributions.tsx, docs/specs/retirement-accounts.md section 16.
