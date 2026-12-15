---
title: "A restore answers 202 once it is past every refusal a person can act on, and its outcome is polled from a status table"
author: Node
date: 2026-12-15
branch: claude/issue-3077
cost: { minutes: 72, tokens: 709129 }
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
The restore page remembers, in sessionStorage, the restore this tab started or followed. When the page opens and the latest restore has finished, the page reports it only if it is that remembered run, and only once. Any other finished restore stays unshown. While an upload has no answer yet, the page remembers "the first run newer than the one before the upload", so a reload after "the server could not be reached" still shows the outcome. sessionStorage is the authority; the module copy is used only when the browser refuses storage, so a sign-out or a test that clears storage really clears it.
When a spec in the backup module grows past 800 lines, split it by route into a second spec file rather than adding it to the module-shape exception list, which may only shrink. Every invariant ID added to the catalog also gets a row in the verification matrix in the same commit.
A new file that writes sessionStorage keeps its own small "tab storage" accessor, even though it is token-for-token the same as the one in the binary-import resume. The duplicate-function guard flags it, so the copy carries an allow-duplicate comment giving the reason.

## Tried and ruled out
Storing any error's message on the row: only an HttpException's message (already tr'd) is stored, as failure_reason 'refused'. Anything else is 'error' with no text and is logged with its stack in RestoreRunService.track, because after the 202 no exception filter logs it.
Treating RestoreWaitAbandonedException (499) as a refusal: its English text is operator-only, so it is 'abandoned' and the client shows its own "never started" copy.
Moving the accessor into a shared helper. The sessionStorage-writer guard classifies a file by the alias it holds, so the helper would become the only "writer" and the files that actually store account data would drop out of that list.

## Watch out
The queue wait for a processing slot is still inside the request, and a disconnect there still aborts the restore (DR-F3RB-002). A proxy whose read timeout is shorter than BACKUP_RESTORE_QUEUE_WAIT_MS can still end a queued restore; the run then reads failed/abandoned.
markCommitted overwrites any status (a blocked replica reaped as stalled may still commit); markFailed never overwrites 'committed'.
The upload reservation (releaseRestoreReservation) is released when the tracked restore settles, not when the 202 goes out.

In the code: backend/src/backup/restore-run.service.ts, backend/src/backup/backup.controller.ts (restoreUpload), backend/src/backup/backup-restore.service.ts (onAccepted), database/migrations/20261215205921_restore_runs.sql, backend/test/integration/restore-runs.integration.spec.ts, frontend/src/lib/restore-run.ts, frontend/src/hooks/useRestoreRunTracking.ts, frontend/src/components/settings/BackupRestoreSection.tsx
- An upload request keeps running after the page unmounts, because axios is not aborted on navigation. Its `track` call then reaches an unmounted hook, which only remembers the run for the next visit and does not poll.
- A test that unmounts mid-restore must wait for the restore flow to end (for example the unreachable toast), not just for the memory entry. Otherwise the still-running flow re-remembers a run after the second mount has already reported and forgotten it.
- Malformed stored JSON must be dropped, not treated as "storage refused".

In the code: frontend/src/lib/restore-run-memory.ts, frontend/src/hooks/useRestoreRunTracking.ts (mountedRef, isRememberedRun), BackupRestoreSection.tsx runRestore (rememberRestoreRun / forgetRestoreRun around the upload).
Both guards only failed in CI because the round of review fixes was verified with focused specs alone. After adding an invariant ID or growing a backup spec, also run `module-shape.spec.ts` and `invariant-catalog-parity.spec.ts`. When tests move between files, grep docs/ for the old spec name: three contract documents named it.

In the code: backend/src/backup/module-shape.spec.ts (MAX_LINES 800, GRANDFATHERED shrink-only); backend/src/common/invariant-catalog-parity.spec.ts compares docs/system-invariants.md with docs/verification-contract.md; the restore route's tests live in backend/src/backup/backup.controller.restore.spec.ts.
- In hook tests, take what you need from `result.current` before `unmount()`; on CI it is null afterwards, even where it passes locally.
- A poll that waits one interval before its first request must be seen to have started (wait for the mocked call) before the test answers it, or it hangs on a slow runner.
- The duplicate-function guard runs only in the backend unit job, so a frontend-only change still has to run it.

In the code: frontend/src/lib/restore-run-memory.ts (`// allow-duplicate:` above tabStorage), frontend/src/hooks/useRestoreRunTracking.test.ts, backend/src/common/duplicate-functions.guard.spec.ts, frontend/src/lib/session-storage.guard.test.ts.
