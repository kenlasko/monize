---
title: "Fake-Date integration specs: created_at comes from the real DB clock"
author: Node
date: 2026-12-01
branch: claude/issue-2647
cost: { minutes: 3, tokens: 39643 }
touches:
  - backend/test/integration/user-today-bounds.integration.spec.ts
---

## Decided
- `user-today-bounds.integration.spec.ts` fakes only `Date`; `accounts.created_at` comes from PostgreSQL's real `now()`. An account with no transactions starts its net-worth snapshots at `createdAt` (`resolveStartDate` / `resolveInvestmentInception` in net-worth.service.ts), so once the real date passed the faked user's today the funding and brokerage accounts dropped out (netWorth 750 instead of 1000750, `recalculateAccount` called twice). Fixed by backdating the fixture accounts 30 days before the faked instant.

## Watch out
- Any spec that fakes `Date` and relies on a DB-defaulted timestamp is a time bomb: green the day it merges, red once the real calendar crosses the faked month or day.
- Possible product edge (not fixed): `resolveStartDate` takes `createdAt.toISOString()` (a UTC day). A user behind UTC who creates an account in their evening after UTC midnight gets a start date after their own today until their day catches up.
- Running one integration spec locally: `postgres:18-alpine` with `--tmpfs /var/lib/postgresql` on a spare port, plus the DATABASE_* env vars from ci.yml.
