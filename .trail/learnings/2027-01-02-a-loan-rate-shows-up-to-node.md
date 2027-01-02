---
title: "A loan rate shows up to four decimals, but a rate estimated from the interest charged stays at two"
author: Node
date: 2027-01-02
branch: claude/issue-3529
cost: { minutes: 8, tokens: 151508 }
id: l-fa19a42a
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/format.ts
  - frontend/src/lib/loan-history.ts
---

## Decided
Issue #3529: loan rate fields accept the four decimals the database and DTOs already hold, and the schedule shows at least two and up to four. A past row on a loan with no recorded rate history has no stated rate, only one reconstructed from the interest charged, so that estimate is rounded to two decimals where it is produced, matching the server's detector.

In the code: `INTEREST_RATE_DECIMALS` in `frontend/src/lib/format.ts`; `OBSERVED_RATE_DECIMALS` in `frontend/src/lib/loan-history.ts`.

## Tried and ruled out
Only widening the schedule cell: reconstructed rates carry cent-rounding and day-count noise, so every past row would have read like 5.4973%.

## Watch out
Clicking a past row's rate pre-fills the rate-change form with that row's value. Unrounded, it had more than four decimals, which the rate-change DTO refuses.
