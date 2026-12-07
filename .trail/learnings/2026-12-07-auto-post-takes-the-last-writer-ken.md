---
title: "Auto-post takes as its actor whoever last changed what a schedule posts, not whoever last touched it"
author: Ken
date: 2026-12-07
branch: fix/inv-rule-001-auto-post-delegate-schedule
cost: { minutes: 1, tokens: 15537 }
id: l-e0c0e545
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/src/scheduled-transactions/scheduled-transaction-override.service.ts
  - backend/src/scheduled-transactions/schedule-posting-content.ts
  - database/migrations/20261207044438_scheduled_written_by_delegate.sql
---

decided: written_by_delegate on scheduled_transactions and scheduled_transaction_overrides records who last changed WHAT the row posts. A create sets it from req.user.isActing. An edit (update, updateOverride) sets it, true for an acting delegate and false for the owner, only when the row's posting content differs before and after the write, compared inside the write's transaction with readSchedulePostingContent / readOverridePostingContent (schedule-posting-content.ts: every column except SCHEDULE_TIMING_COLUMNS / OVERRIDE_TIMING_COLUMNS, plus split lines with their tags and the investment charges). Internal writes pass nothing and leave it. post() reads both under its schedule and override row locks and, only when requireActiveAutoPost (the cron), passes actorIsNotOwner if either is set. A person's manual post stays the poster's. The undo of a schedule edit restores the column (allowlist in action-history.service.ts), and the cursor rewind's pruned-override snapshot carries it.
ruled out: setting it on every edit (the first version). Forms resend every field, so a delegate who only paused the owner's loan schedule switched the owner's convert_to_transfer rule off for good, and the owner pausing a delegate's schedule switched it back on. Also ruled out: a sticky marker that is never cleared, because the owner could then never get their structural rules back on that schedule. A field-by-field diff in update() was ruled out too: splits are rewritten with new ids on every save, so only a before/after read of the stored content is reliable.
watch out: rows written before the migration read false and cannot be backfilled, because action_history records no actor. INV-RULE-001 stays partial for that reason. A new column on scheduled_transactions counts as content until it is added to SCHEDULE_TIMING_COLUMNS; schedule-posting-content.spec.ts holds both lists to schema.sql. updateOverride still saves an override entity it read before its transaction (a pre-existing race); the content check now reads the marker inside the transaction so that save cannot write back a stale one.
