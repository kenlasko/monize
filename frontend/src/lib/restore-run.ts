import { isAxiosError } from 'axios';
import { backupApi, RestoreRun } from './backupApi';

/**
 * How often a running restore is asked how it is doing. Well inside the API's
 * general rate limit, and short enough that the result appears soon after the
 * commit.
 */
export const RESTORE_POLL_INTERVAL_MS = 3000;

/** How many times a lost restore is looked for before the client gives up. */
export const RESTORE_LOOKUP_ATTEMPTS = 5;

/** The restore is gone: purged, or never this user's. */
export class RestoreRunLostError extends Error {
  constructor() {
    super('restore run not found');
    this.name = 'RestoreRunLostError';
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** True for an error the server answered with a 404. */
function isNotFound(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 404;
}

/**
 * Poll a restore until it is no longer running, and return how it ended.
 *
 * A failed poll (a dropped connection, a proxy error, a server restarting) is
 * not an outcome: the restore may still be running, so the poll is repeated
 * until the server answers. Only a 404 ends the wait without an outcome, as a
 * `RestoreRunLostError`. Rejects with an `AbortError` when `signal` aborts.
 */
export async function waitForRestoreRun(
  run: RestoreRun,
  options: { signal?: AbortSignal; intervalMs?: number } = {},
): Promise<RestoreRun> {
  const intervalMs = options.intervalMs ?? RESTORE_POLL_INTERVAL_MS;
  let current = run;
  while (current.status === 'running') {
    await sleep(intervalMs, options.signal);
    try {
      current = await backupApi.getRestoreRun(run.id);
    } catch (error) {
      if (isNotFound(error)) throw new RestoreRunLostError();
      // Anything else is a question unanswered, not an answer: ask again.
    }
  }
  return current;
}

/**
 * Find the restore a request started after its answer was lost.
 *
 * `previousId` is the id of the newest restore before the request was sent:
 * a newer one is this request's. `undefined` means that was never learned, and
 * then only a running restore is taken, never a finished one from earlier.
 * Returns null when the server answers but holds no such restore (the request
 * never reached it), and `'unreachable'` when the server never answered.
 */
export async function findRestoreRunAfterInterruption(
  previousId: string | null | undefined,
  options: { signal?: AbortSignal; intervalMs?: number; attempts?: number } = {},
): Promise<RestoreRun | null | 'unreachable'> {
  const intervalMs = options.intervalMs ?? RESTORE_POLL_INTERVAL_MS;
  const attempts = options.attempts ?? RESTORE_LOOKUP_ATTEMPTS;
  let answered = false;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await sleep(intervalMs, options.signal);
    try {
      const latest = await backupApi.getLatestRestoreRun();
      answered = true;
      if (latest) {
        const isNewer =
          previousId === undefined
            ? latest.status === 'running'
            : latest.id !== previousId;
        if (isNewer) return latest;
      }
    } catch {
      // Unanswered; try again.
    }
  }
  return answered ? null : 'unreachable';
}
