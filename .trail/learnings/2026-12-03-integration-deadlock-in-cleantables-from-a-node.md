---
title: Integration deadlock in cleanTables from a debounced net-worth recalc timer
author: Node
date: 2026-12-03
branch: claude/issue-2724
cost: { minutes: 12, tokens: 48666 }
touches:
  - backend/src/net-worth/net-worth.service.spec.ts
  - backend/src/net-worth/net-worth.service.ts
---

## Decided
- `settlePendingAccountRecalcs` (backend/src/net-worth/net-worth.service.ts) now also fires every `triggerDebouncedRecalc` timer still waiting, bound with `AsyncResource.bind` to the context it was scheduled from, and waits for it. The balance-threshold evaluation the timer starts is tracked in the same set. Production timing is unchanged; only teardowns call settle.

## Tried and ruled out
- Treating the CI failure (`transaction-rules-run`, "deadlock detected" in `cleanTables`) as a plain flake: it passed 3/3 locally, but the cause was real. The previous test's transfer scheduled a 2 s debounced recalc, and settle only waited for recalcs already started, so the timer could fire inside the next TRUNCATE.

## Watch out
- Firing a deferred callback from a teardown loses the request's AsyncLocalStorage (identity, escaped scoped manager) unless it was bound when it was scheduled; `withScopedDb` would throw without an identity.
- Any new fire-and-forget work that touches tables the integration specs truncate needs registering in one of the settle sets that `cleanTables` drains.
