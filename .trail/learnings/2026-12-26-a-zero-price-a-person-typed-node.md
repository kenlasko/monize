---
title: A zero price a person typed is a real price for a worthless security; every other old zero still means no price
author: Node
date: 2026-12-26
branch: claude/issue-3316
cost: { minutes: 6, tokens: 21586 }
id: l-4f00768e
scope: repo
status: active
src: agent
touches:
  - backend/src/common/time-series/written-off-close.ts
  - frontend/src/lib/security-value.ts
---

## Decided
A zero close that a person recorded is a known value with no age limit, until a newer real close replaces it. What marks it is the price row being a manual entry, not the security being inactive or having price updates switched off: those flags describe the security now, not on the day of the price, and the 401(k) valuation bug already established that the fetch switch must not decide a valuation.
It is answered before the provider fetch and the closest-price fallback, so it is neither fetched nor reported as approximated. The server decides it once and the securities list receives a flag.

In the code: `writtenOffSecurities` in `backend/src/common/time-series/written-off-close.ts`, `isWrittenOff` on the securities list, `securityPositionValue` in `frontend/src/lib/security-value.ts`.

## Tried and ruled out
Letting the closest-price fallback accept a manual zero: the holding would be marked as priced from another date forever, and a positive close after the report date could win by being nearer.
Checking the source of the newest row only: a sale at 0 or a provider zero recorded later hides the write-off.
An explicit worthless status on the security: it needs a migration and a control, and the manual price already carries the date.

## Watch out
Inside its 14-day window the balances report accepts a zero from any source, and the portfolio always does; only older zeros without a write-off read as missing.
