---
title: "Budget velocity specs fail on a month's last day unless the clock is pinned"
author: Node
date: 2026-11-30
branch: claude/issue-2596
cost: { minutes: 5, tokens: 31108 }
touches:
  - backend/src/budgets/budgets.service.spec.ts
---

## Decided
- A `getVelocity` spec that dates a bill relative to the real clock runs under a pinned mid-period instant (`jest.useFakeTimers({ now, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] })`, as `velocityAt` does) and asserts the exact money-rounded `safeDailySpend`.
## Tried and ruled out
- Re-dating the bill `todayYMD()` alone: the bill then counts, but on the last day `daysRemaining` is 0 and `safeDailySpend` is 0 by design (pinned by "leaves none remaining on the last day"), so `384.01 / daysRemaining` is Infinity.
## Watch out
- `tomorrow()` is next period on a month's last day, and velocity only counts bills through period end. CI runs in UTC, so this fails a few hours before the month ends in America/Toronto.
- `safeDailySpend` is `roundMoney`ed (4 places); `toBeCloseTo(x, 6)` passes only on days the division is exact.
