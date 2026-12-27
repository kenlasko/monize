---
title: "The automatic backup default runs at 2 AM on the administrator's clock, and the screen shows the zone it runs in"
author: Node
date: 2026-12-26
branch: claude/issue-3321
cost: { minutes: 20, tokens: 243240 }
id: l-ba45ca52
scope: repo
status: active
src: agent
touches:
  - backend/src/common/users-by-timezone.util.ts
  - backend/src/backup/auto-backup.service.spec.ts
  - backend/src/backup/auto-backup.service.ts
  - docs/backend/backup.md
  - docs/backup-restore-contract.md
  - backend/test/integration/auto-backup-schedule.integration.spec.ts
---

## Decided
Issue #3321: a backup policy nobody has saved ran at 02:00 UTC while the screen labelled it with the viewer's zone. The default now takes the zone of the earliest active administrator who has one (picked or last seen by the browser), and UTC only while none is known. It is worked out on each read, not stored, so it corrects itself once an administrator signs in. The screen labels the time with the policy's own zone, a save sends that zone back, and a button switches the schedule to the viewer's zone.

In the code: `getAdministratorTimezone` (backend/src/common/users-by-timezone.util.ts), `AutoBackupService.loadPolicy`, `policyTimezone` in AutoBackupSection.tsx.
The unsaved backup policy runs in the zone the administrator's browser last reported, so the zone can change without anyone asking. When it does, the earlier of the held slot and the new one wins. Only a saved policy, where an operator chose the schedule, replaces the slot outright.

In the code: `AutoBackupService.updatePolicyColumns` (backend/src/backup/auto-backup.service.ts), `LEAST(next_backup_at, $10)`; the outcome is asserted in backend/test/integration/auto-backup-schedule.integration.spec.ts.

## Tried and ruled out
- Only fixing the label: the backup would still run mid-afternoon in New Zealand.
- Only fixing the default: policies already stored as UTC, and a second administrator in another zone, would still read a wrong label.
- Sending the viewer's zone on every save, as before: an administrator elsewhere changing retention silently moved the whole deployment's schedule.
Protecting only a slot that was already due: an administrator with two browsers reporting different zones pushed a slot a few hours away back again and again. A reviewer's simulation of that gave no backup in 30 days while the screen always showed a future one.

## Watch out
Until a policy is saved, an administrator who follows the browser's zone moves the schedule when they travel. A cron spec that rejects "the first query" must store a policy first, or it hits the zone read.
A day on which the zone changes can get two backups. That is the accepted cost.
