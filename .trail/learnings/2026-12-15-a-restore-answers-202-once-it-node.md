---
title: "A restore answers 202 once it is past every refusal a person can act on, and its outcome is polled from a status table"
author: Node
date: 2026-12-15
branch: claude/issue-3077
cost: { minutes: 49, tokens: 466057 }
id: l-596ca527
scope: repo
status: active
src: agent
touches:
  - backend/src/backup/entities/restore-run.entity.ts
  - backend/src/backup/restore-run.service.spec.ts
  - backend/src/backup/restore-run.service.ts
  - database/migrations/20261215205921_restore_runs.sql
  - database/schema.sql
  - docs/backup-restore-contract.md
  - frontend/src/components/settings/BackupRestoreSection.test.tsx
  - frontend/src/components/settings/BackupRestoreSection.tsx
  - frontend/src/lib/backupApi.ts
  - backend/test/integration/restore-runs.integration.spec.ts
---

## Decided
Issue #3077 (Ken: status in a DB table, purged after a day, keep streaming the upload, interrupted message becomes "Lost connection, checking status..."). The restore route opens a restore_runs row (one running per user by a partial unique index, 409), starts restoreData, and answers 202 when restoreData calls `onAccepted`, right after re-authentication. Every refusal the frontend branches on (BACKUP_PASSWORD_REQUIRED, a wrong password, the OIDC artifact, a damaged file, the queue's 503 with Retry-After) is therefore still the request's own HTTP answer. Answering 202 as soon as the body arrived would have turned all of those into polled failures and broken the password prompts.
A dead replica is detected by heartbeat (30 s beat, stale after 5 min), not by a boot-time "mark running as failed": with several replicas a booting one cannot tell another replica's live restore from a dead one. The stale reap runs on the user's next read or start, plus an hourly sweep that also purges finished rows after a day.
The client tells its own lost restore apart from an earlier one by reading the latest run's id before uploading, and taking a newer one after the answer was lost.

## Tried and ruled out
Storing any error's message on the row: only an HttpException's message (already tr'd) is stored, as failure_reason 'refused'. Anything else is 'error' with no text and is logged with its stack in RestoreRunService.track, because after the 202 no exception filter logs it.
Treating RestoreWaitAbandonedException (499) as a refusal: its English text is operator-only, so it is 'abandoned' and the client shows its own "never started" copy.

## Watch out
The queue wait for a processing slot is still inside the request, and a disconnect there still aborts the restore (DR-F3RB-002). A proxy whose read timeout is shorter than BACKUP_RESTORE_QUEUE_WAIT_MS can still end a queued restore; the run then reads failed/abandoned.
markCommitted overwrites any status (a blocked replica reaped as stalled may still commit); markFailed never overwrites 'committed'.
The upload reservation (releaseRestoreReservation) is released when the tracked restore settles, not when the 202 goes out.

In the code: backend/src/backup/restore-run.service.ts, backend/src/backup/backup.controller.ts (restoreUpload), backend/src/backup/backup-restore.service.ts (onAccepted), database/migrations/20261215205921_restore_runs.sql, backend/test/integration/restore-runs.integration.spec.ts, frontend/src/lib/restore-run.ts, frontend/src/hooks/useRestoreRunTracking.ts, frontend/src/components/settings/BackupRestoreSection.tsx
