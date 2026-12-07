---
title: "Auto-post takes the last writer as its actor; future-dated writes check open under the recompute's lock"
author: Ken
date: 2026-12-07
branch: fix/inv-rule-001-manual-run-closed-target
cost: { minutes: 1, tokens: 15537 }
id: l-e0c0e545
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/src/accounts/accounts.service.ts
  - database/migrations/20261207044438_scheduled_written_by_delegate.sql
---

decided: written_by_delegate on scheduled_transactions and scheduled_transaction_overrides means who wrote the row LAST: the controller passes actorIsDelegate = req.user.isActing on create, update, createOverride and updateOverride (true or false), and internal writes pass nothing and leave it. post() reads both under its schedule and override row locks and, only when requireActiveAutoPost (the cron), passes actorIsNotOwner if either is set. A person's manual post stays the poster's. The undo of a schedule edit restores the column (allowlist in action-history.service.ts) and the cursor rewind's pruned-override snapshot carries it. Separately, recalculateCurrentBalance takes { openOnly } and refuses a closed account after its lock; every writer that ADDS a future-dated row passes it (create, an edit or transfer edit that moves a row in, transfer create, split lines, addSplit, conversion), mirroring updateBalance's is_closed predicate.
ruled out: a sticky marker (never cleared): the owner could never get their structural rules back on that schedule. openOnly on deletes, undos and the nightly fold: they only repair or remove, and a closed account must still be recomputable. A guard over every recalculateCurrentBalance call: the insert/repair distinction is not mechanical; the two-connection spec closed-account-future-write covers each write kind.
watch out: a real close takes FOR UPDATE then sets is_closed; a writer's INSERT takes FOR KEY SHARE on the account through the FK and waits behind it, then proceeds once the close commits, so an open check read before that point is stale. Race it with a single CTE statement (lock, then update) as the gate.
