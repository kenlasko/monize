---
title: "Delegate /register claim races an owner's password reset"
author: Ken
date: 2026-12-07
branch: fix/delegate-claim-reset-race
cost: { minutes: 4, tokens: 25586 }
id: l-66e0e73f
scope: repo
status: active
src: agent
touches:
  - backend/src/auth/delegate-claim.ts
  - backend/src/auth/auth.service.ts
  - "backend/src/delegation/delegation.service.ts#isFullAccount"
---

decided: AuthService.register's claim of a delegate-only login verifies the temporary password unlocked (bcrypt, breach lookup, cost-12 hash all outside any lock), then commitDelegateClaim (backend/src/auth/delegate-claim.ts) locks the login FOR NO KEY UPDATE, re-checks claimable/locked/2FA on the locked row, compares the stored hash with the one it verified (re-running bcrypt only when it changed) and writes the claim's columns with repo.update (CONC-008). A rotated hash counts as a failed attempt, written inside the transaction and thrown after it. Proven by test/integration/delegate-claim-reset-race.integration.spec.ts, which runs the reset from the isBreached stub between check and write.
ruled out: holding the row lock across the bcrypt verification (a claim attempt would then hold the login for ~250 ms per guess); FOR UPDATE (waits on refresh-token inserts' FOR KEY SHARE).
watch out: this closes only the order where the reset commits first. If the claim commits first, the reset on main still saves its earlier snapshot over the claimed login; that half is resetDelegatePassword's locked write (PR #2877). DelegationService.isFullAccount used Promise.all over three scoped calls; asked from inside the claim's transaction those join one connection, so it now runs them in turn on one manager.
