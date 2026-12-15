import { useCallback, useEffect, useRef, useState } from 'react';
import { backupApi, RestoreRun } from '@/lib/backupApi';
import { clearAllCache } from '@/lib/apiCache';
import { RestoreRunLostError, waitForRestoreRun } from '@/lib/restore-run';
import {
  forgetRestoreRun,
  readRememberedRestoreRun,
  RememberedRestoreRun,
  rememberRestoreRun,
} from '@/lib/restore-run-memory';

/** How a tracked restore ended, as far as this page could tell. */
export type RestoreRunOutcome =
  | { kind: 'finished'; run: RestoreRun }
  /** The server no longer has the run (purged, or never this user's). */
  | { kind: 'lost' };

/**
 * Whether `latest` is the restore this tab started or followed: the run it
 * remembers, or, when the answer to the upload was lost, the first run newer
 * than the one before the upload.
 */
function isRememberedRun(
  remembered: RememberedRestoreRun | null,
  latest: RestoreRun,
): boolean {
  if (remembered === null) return false;
  return remembered.kind === 'run'
    ? latest.id === remembered.id
    : latest.id !== remembered.previousId;
}

/**
 * Follow a restore on the server until it ends (issue #3077).
 *
 * `track` polls a run the page started or followed, and remembers it
 * (`lib/restore-run-memory.ts`) until its outcome is reported. On mount the
 * hook looks up the user's latest restore and follows it when it is still
 * running, so a reload or a second tab shows the restore in progress instead
 * of an idle form that would answer a new attempt with a 409; when that run has
 * finished, its outcome is reported once if it is the one this tab remembers,
 * so a restore that ended while the page was closed is not left unsaid. A
 * finished run this tab never followed is not shown. `trackingRun` is the run
 * being followed, or null. `onFinished` is called once per tracked run, never
 * after the page unmounted.
 */
export function useRestoreRunTracking(
  onFinished: (outcome: RestoreRunOutcome) => void,
): { trackingRun: RestoreRun | null; track: (run: RestoreRun) => Promise<void> } {
  const [trackingRun, setTrackingRun] = useState<RestoreRun | null>(null);
  const onFinishedRef = useRef(onFinished);
  const activeRef = useRef<{ id: string; controller: AbortController } | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const track = useCallback(async (run: RestoreRun) => {
    rememberRestoreRun({ kind: 'run', id: run.id });
    // Left before the upload was answered: the next visit reports it.
    if (!mountedRef.current) return;
    if (activeRef.current?.id === run.id) return;
    activeRef.current?.controller.abort();
    const controller = new AbortController();
    activeRef.current = { id: run.id, controller };
    setTrackingRun(run);

    let outcome: RestoreRunOutcome;
    try {
      outcome = {
        kind: 'finished',
        run: await waitForRestoreRun(run, { signal: controller.signal }),
      };
    } catch (error) {
      if (!(error instanceof RestoreRunLostError)) {
        // Aborted: the page unmounted, or it is following another run now.
        // The run stays remembered for the next visit.
        return;
      }
      outcome = { kind: 'lost' };
    }
    if (activeRef.current?.id !== run.id) return;
    activeRef.current = null;
    forgetRestoreRun();
    // A restore replaces the whole dataset, and one that failed may have been
    // cut short after an earlier read: nothing cached is known to be true.
    clearAllCache();
    setTrackingRun(null);
    onFinishedRef.current(outcome);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    backupApi
      .getLatestRestoreRun()
      .then((latest) => {
        if (cancelled || activeRef.current) return;
        const remembered = readRememberedRestoreRun();
        if (
          latest !== null &&
          (latest.status === 'running' || isRememberedRun(remembered, latest))
        ) {
          // A finished run is reported at once by the first poll.
          void track(latest);
        } else if (remembered !== null) {
          // The remembered restore never started, or a newer one replaced it.
          forgetRestoreRun();
        }
      })
      .catch(() => {
        // No answer is not "no restore": the form's own start still meets the
        // server's 409 if one is running, and the remembered run waits for an
        // answer on the next visit.
      });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      activeRef.current?.controller.abort();
      activeRef.current = null;
    };
  }, [track]);

  return { trackingRun, track };
}
