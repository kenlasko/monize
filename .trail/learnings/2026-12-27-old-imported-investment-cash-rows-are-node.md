---
title: "Old imported investment cash rows are repaired on every restore, judged by their shape and not by the backup's age"
author: Node
date: 2026-12-27
branch: claude/issue-3318
cost: { minutes: 18, tokens: 131856 }
id: l-db7858f5
scope: repo
status: active
replaces: l-77810c
src: agent
touches:
  - backend/src/backup/restore-imported-cash-legs.ts
  - backend/test/integration/backup-restore.integration.spec.ts
  - backend/test/integration/heal-imported-investment-cash-legs.integration.spec.ts
  - database/migrations/20261226235838_heal_restored_investment_cash_legs.sql
  - database/schema.sql
  - docs/backend/transactions-and-money.md
  - docs/backup-restore-contract.md
  - frontend/src/components/settings/BackupRestoreSection.test.tsx
  - frontend/src/components/settings/BackupRestoreSection.tsx
  - frontend/src/i18n/messages/de/settings.json
---

## Decided
- The repair of the pre-#2436 imported investment cash rows is now the SQL function `heal_imported_investment_cash_legs(user)`, defined once in `database/schema.sql` and its migration. A migration runs it for every user on upgrade; every restore runs it for the restoring user, after the deferred foreign keys are back (#3318). Ken chose "1a, 2a, 3a" on the issue: repair existing databases, repair already-doubled entries, show unrepaired ones on screen and in the log.
- It judges a row by its shape, never by the backup's age: a backup taken after an old one was restored has a current marker and still holds old rows.
- A doubled entry keeps the row the investment entry names, because that row holds what the edit wrote. It may sit in the funding account rather than the linked cash account.
- Upstream keepalive is switched off in the cluster shard's load balancer (`keepalive 0`). nginx has it on by default from 1.29.7, and the pinned image is 1.29.8. Node closes an idle connection after 5 s, so a POST sent at that moment is a 502; nginx then skips that replica for 10 s, and the round-robin test sees one replica on every retry. Seen on PR #3328, which had not touched that path.

## Tried and ruled out
- A LEGACY_NORMALIZATIONS entry: those are keyed on the backup's age. (The earlier note also ruled out any restore-time repair because the links are not in place yet; running after `restoreDeferredFkColumns` removes that objection.)
- Repairing a doubled entry whose edit wrote the cash at rate 1 while the original has a real rate: only the original knows the rate, so it is left and reported as `rate`.
- Carrying `external_id` into another account: ids are unique per account only, so it can collide and abort the migration or the restore.
- Blaming the change under test: the 502 was reproduced with the shipped config and two stub Node servers.

## Watch out
- A distribution's Income category has to move to `income_category_id`; left on the cash row, the category reports miss it.
- Backfilling the investment row's own `exchange_rate` is still not done.
- The integration DB is built by TypeORM synchronize, not schema.sql: run the function against a schema.sql database too.
- One 502 plus "only one upstream" on all retries within seconds is one failed connection, not a dead replica.
- In the code: `e2e/cluster/api-lb.conf`.
