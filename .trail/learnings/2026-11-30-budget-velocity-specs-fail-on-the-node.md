---
title: Budget velocity specs fail on the last day of a month
author: Node
date: 2026-11-30
branch: claude/issue-2595
cost: { minutes: 4, tokens: 29711 }
touches:
  - backend/src/budgets/budgets.service.spec.ts
---

## Decided
- `budgets.service.spec.ts` "scheduled transfers and excluded accounts" built bills due `addDaysYMD(todayYMD(), 1)` on the real clock. `getVelocity` counts only bills due in the budget's current period, so on a month's last day (CI on 2026-11-30) the bill fell into the next month and `upcomingBills` came back empty. The describe block now pins `jest.useFakeTimers({ now: 2026-11-15T12:00Z, doNotFake: [nextTick, setImmediate, queueMicrotask] })` and builds its dates from that constant.
- `safeDailySpend` is `roundMoney`'d by the service; the assertion now compares with `roundMoney(384.01 / daysRemaining)` instead of `toBeCloseTo(..., 6)` on the raw quotient.

## Tried and ruled out
- Only faking timers in beforeEach: the fixtures (`netflix`, `schedule`) are built when the describe body runs at collection, before any fake clock, so their dates still came from the real one. They have to be built from a constant.

## Watch out
- Any spec that builds a date relative to the real "today" and asserts membership in the current month fails on month-end days only. CI hit it here from an unrelated frontend PR.
- `toBeCloseTo(x, 6)` against a value the service rounds to 4 places passes only on days whose quotient happens to be short; compare with the same rounding helper.
