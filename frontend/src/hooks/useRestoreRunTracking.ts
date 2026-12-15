import { useCallback, useEffect, useRef, useState } from 'react';
import { backupApi, RestoreRun } from '@/lib/backupApi';
import { clearAllCache } from '@/lib/apiCache';
import { RestoreRunLostError, waitForRestoreRun } from '@/lib/restore-run';

/** How a tracked restore ended, as far as this page could tell. */
export type RestoreRunOutcome =
  | { kind: 'finished'; run: RestoreRun }
  /** The server no longer has the run (purged, or never this user's). */
  | { kind: 'lost' };

/**
 * Follow a restore on the server until it ends (issue #3077).
 *
 * `track` polls a run the page started; on mount the hook also looks up the
 * user's latest restore and follows it when it is still running, so a reload
 * or a second tab shows the restore in progress instead of an idle form that
 * would answer a new attempt with a 409. `trackingRun` is the run being
 * followed, or null. `onFinished` is called once per tracked run, never after
 * the page unmounted.
 */
export function useRestoreRunTracking(
  onFinished: (outcome: RestoreRunOutcome) => void,
): { trackingRun: RestoreRun | null; track: (run: RestoreRun) => Promise<void> } {
  const [trackingRun, setTrackingRun] = useState<RestoreRun | null>(null);
  const onFinishedRef = useRef(onFinished);
  const activeRef = useRef<{ id: string; controller: AbortController } | null>(null);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const track = useCallback(async (run: RestoreRun) => {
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
        return;
      }
      outcome = { kind: 'lost' };
    }
    if (activeRef.current?.id !== run.id) return;
    activeRef.current = null;
    // A restore replaces the whole dataset, and one that failed may have been
    // cut short after an earlier read: nothing cached is known to be true.
    clearAllCache();
    setTrackingRun(null);
    onFinishedRef.current(outcome);
  }, []);

  useEffect(() => {
    let cancelled = false;
    backupApi
      .getLatestRestoreRun()
      .then((run) => {
        if (!cancelled && run?.status === 'running' && !activeRef.current) {
          void track(run);
        }
      })
      .catch(() => {
        // No answer is not "no restore"; the form's own start still meets
        // the server's 409 if one is running.
      });
    return () => {
      cancelled = true;
      activeRef.current?.controller.abort();
      activeRef.current = null;
    };
  }, [track]);

  return { trackingRun, track };
}
