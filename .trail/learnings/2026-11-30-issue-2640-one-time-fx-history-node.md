---
title: "Issue #2640: one-time FX history sweep over existing foreign accounts after upgrade"
author: Node
date: 2026-11-30
branch: claude/issue-2640
cost: { minutes: 20, tokens: 205373 }
touches:
  - docs/backend/securities-and-providers.md
  - docs/cron-jobs.md
  - docs/row-level-security-contract.md
  - docs/specs/fx-history-gap-fill.md
  - backend/eslint.config.mjs
  - backend/src/common/jobs/fetch-sync.service.spec.ts
  - backend/src/common/jobs/fetch-sync.service.ts
  - backend/src/currencies/rate-history-catch-up.service.spec.ts
  - backend/src/currencies/rate-history-catch-up.service.ts
  - backend/src/currencies/rate-history-upgrade-sweep.service.spec.ts
---

## Decided
- New `RateHistoryUpgradeSweepService` (backend/src/currencies/) runs `RateHistoryCatchUpService.catchUp` for every user's accounts at boot (unawaited) plus a daily retry cron `0 35 4 * * *`; log-only output.
- Run-once marker is the `fetch_sync` row `rate-history-upgrade-sweep`: `withLease` stamps `last_success_at`, new `FetchSyncService.hasSucceeded` reads it (before the claim and again under the lease). Job stays owed (body throws) when a user failed or any pair has windows left: `catchUp` reports `interrupted` (non-400 throw) and `incomplete` (rounds ran out, or last round partly unanswered, no throw). A 400 (pair no provider carries) does not hold it open. Review caught that `incomplete` case: without it a long history capped by MAX_ROUNDS retired the one-time job silently.
- `withLease` now hands the body its token; `FetchSyncService.extend` renews a live lease (token + `lease_until > now`); the sweep renews before each user with a 1 h lease, and each user runs in `resolveStoredTimezone`.
- `catchUp` returns `{ reporting, currencies, interrupted, stored }`; `fill` delegates to it.
- Registered in `NetWorthModule`, not `CurrenciesModule`: it recomputes net worth after storing rates and NetWorthModule already imports CurrenciesModule (no new cycle).

## Tried and ruled out
- `job_claims.claimOnce` per user as the marker: `sweepOldClaims` deletes every claim older than 30 days, so the "once" would expire.
- Boot-only with a lease and no retry: a replica that crashes mid-sweep leaves a live lease, and a quick restart skips; the daily retry covers that and provider outages.

## Watch out
- Backend worktree has no node_modules; `npm ci --ignore-scripts` first, and `tsc` needs `NODE_OPTIONS=--max-old-space-size=4096` or it OOMs at 2 GB.
- `test:changed` fails `budget-alert.service.spec.ts` in a non-UTC local TZ and `bond-price.service.spec.ts` on a timing bound on this slow machine; both unrelated.
- Integration suites use `Test.createTestingModule().compile()` without `init()`, so bootstrap hooks never fire there.
