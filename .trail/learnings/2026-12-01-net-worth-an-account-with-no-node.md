---
title: "Net worth: an account with no rows starts on its owner's day of created_at (#2649)"
author: Node
date: 2026-12-01
branch: claude/issue-2649
cost: { minutes: 29, tokens: 158983 }
touches:
  - backend/src/common/users-by-timezone.util.spec.ts
  - backend/src/common/users-by-timezone.util.ts
  - backend/src/currencies/exchange-rate-history.service.spec.ts
  - backend/src/currencies/exchange-rate-history.service.ts
  - backend/src/net-worth/net-worth.service.spec.ts
  - backend/src/net-worth/net-worth.service.ts
  - docs/time-series-contract.md
  - backend/test/integration/user-today-bounds.integration.spec.ts
---

## Decided
- The creation fallback dates `accounts.created_at` in `userDayTimezone` (backend/src/common/users-by-timezone.util.ts), the zone `userTodayYMD` uses: request zone for the ambient user, else stored, else UTC. Same calendar as `userToday`, so an account can never start after its owner's today.
- Raw queries select `created_at` as `TO_CHAR(col, UTC_INSTANT_TEXT_FORMAT)` and fold rows through `earliestOwnerDay`; used by `resolveInvestmentInception` (net-worth) and `firstUseOfCurrency` (exchange-rate-history), which must not start its rate backfill a day after the series.
- Rule written in docs/time-series-contract.md section 2.5.

## Tried and ruled out
- Computing the day in SQL with `AT TIME ZONE $zone`: a zone Intl accepts but PostgreSQL's tzdata does not would fail the query; done in JS instead.
- Reading `created_at` as a Date from a raw query: it is TIMESTAMP (no tz) and only a UTC instant when main.ts's OID 1114 parser is registered; integration specs do not register it.

## Watch out
- `created_at` columns are TIMESTAMP, a UTC wall clock. Integration specs hydrate entities in the process TZ, so run them with TZ=UTC.
- The firstUseOfCurrency doc claimed parity with resolveInvestmentInception; grep `created_at::DATE` for any further copies.
- Because the request zone wins, a traveller's request-triggered recompute and the cron's can differ by a day; accepted deliberately.
