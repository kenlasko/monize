'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  importApi,
  QIF_ALREADY_IMPORTED,
  type ImportQifMultiAccountRequest,
  type ImportResult,
  type QifImportJob,
} from '@/lib/import';
import { clearAllCache } from '@/lib/apiCache';
import { getErrorCode, getErrorMessage } from '@/lib/errors';
import {
  forgetRunningImport,
  readRunningImport,
  rememberRunningImport,
} from '@/lib/binary-import-resume';
import { useAuthStore } from '@/store/authStore';
import { isJobGone, isRequestFailure, MNY_POLL_INTERVAL_MS } from './useMnyImport';

/**
 * A full-file QIF import as the wizard follows it: started, polled until it
 * ends, and picked up again after a reload. The import runs on the server as a
 * job (issue #3520), so the page is never what decides whether it succeeded.
 *
 * Kept beside `useMnyImport` rather than in it: a QIF has no staged preview to
 * retry from and no password or options of its own, and it can be started over
 * contents already imported once the reader says so.
 */

/** Why a start did not start. `noAnswer`: the import may be running all the same. */
export type QifStartFailure =
  | { kind: 'refused'; message: string }
  | { kind: 'noAnswer' };

interface UseQifImportOptions {
  /** There is a job to show: one just started, or one from before a reload. */
  onRunning: () => void;
  onCompleted: (result: ImportResult) => void;
}

export interface UseQifImportResult {
  job: QifImportJob | null;
  /** The file's name; survives a reload, which the file itself does not. */
  fileName: string;
  /** The server's warning that this file was imported before; null when it gave none. */
  repeatWarning: string | null;
  /** Null when the job started, or when the reader is asked about a repeat first. */
  start: (
    request: ImportQifMultiAccountRequest,
    fileName: string,
  ) => Promise<QifStartFailure | null>;
  cancelRepeat: () => void;
  /** Leaves the job to the server and shows nothing of it. */
  reset: () => void;
}

/** The newest `follow` of this tab, so that one left running off screen stops. */
let newestFollow = 0;

const hasEnded = (job: QifImportJob) =>
  job.status === 'completed' || job.status === 'failed';

export function useQifImport(options: UseQifImportOptions): UseQifImportResult {
  const [job, setJob] = useState<QifImportJob | null>(null);
  const [fileName, setFileName] = useState('');
  const [repeatWarning, setRepeatWarning] = useState<string | null>(null);

  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  // Bumped by every start, reset and unmount: an answer asked for before one
  // is about a job no longer on screen.
  const generation = useRef(0);

  const abandon = useCallback(() => {
    generation.current += 1;
  }, []);

  /**
   * Shows the job and asks after it until it has ended.
   *
   * The asking goes on when the job leaves the screen: the answer that ends it
   * is what drops the cached balances and lists (`getQifImportJob`), and the
   * pages the reader went to meanwhile cached them from before the import. It
   * stops for a newer follow, which asks instead, and for a session that ended.
   *
   * @param followed the generation that asked for the job: when it has passed,
   *   the job is followed off screen from the start.
   */
  const follow = useCallback((first: QifImportJob, followed: number) => {
    const onScreen = () => generation.current === followed;
    const mine = ++newestFollow;
    const askLater = () => setTimeout(ask, MNY_POLL_INTERVAL_MS);
    const show = (latest: QifImportJob) => {
      setJob(latest);
      if (!hasEnded(latest)) {
        askLater();
        return;
      }
      forgetRunningImport();
      if (latest.status === 'completed' && latest.result) {
        callbacks.current.onCompleted(latest.result);
      }
    };
    const ask = () => {
      if (
        !onScreen() &&
        (newestFollow !== mine || !useAuthStore.getState().isAuthenticated)
      ) {
        return;
      }
      importApi
        .getQifImportJob(first.id)
        .then((latest) => {
          if (onScreen()) show(latest);
          else if (!hasEnded(latest)) askLater();
        })
        // A poll without an answer says nothing about the import: ask again.
        // A worker that died comes back as `failed` from the poll itself.
        .catch((error) => {
          if (onScreen() || !isJobGone(error)) askLater();
        });
    };
    if (!onScreen()) {
      if (!hasEnded(first)) askLater();
      return;
    }
    callbacks.current.onRunning();
    show(first);
  }, []);

  // A reload mid-import, which the backend-down banner does by itself, empties
  // the wizard while the job runs on.
  useEffect(() => {
    const saved = readRunningImport();
    if (saved?.format === 'qif') {
      const asked = generation.current;
      const resume = () => {
        if (generation.current !== asked) return;
        importApi
          .getQifImportJob(saved.jobId)
          .then((latest) => {
            if (generation.current === asked) setFileName(saved.fileName);
            follow(latest, asked);
          })
          .catch((error) => {
            if (generation.current !== asked) return;
            // The server may still be coming back from what reloaded the page.
            if (isJobGone(error)) forgetRunningImport();
            else setTimeout(resume, MNY_POLL_INTERVAL_MS);
          });
      };
      resume();
    }
    return abandon;
  }, [abandon, follow]);

  const start = useCallback(
    async (
      request: ImportQifMultiAccountRequest,
      name: string,
    ): Promise<QifStartFailure | null> => {
      abandon();
      const asked = generation.current;
      setJob(null);
      setRepeatWarning(null);
      try {
        const started = await importApi.startQifMultiAccountImport(request);
        // Remembered even when the page has moved on: the import is running.
        rememberRunningImport({
          format: 'qif',
          jobId: started.id,
          fileName: name,
          baseCurrency: request.currencyCode,
        });
        if (generation.current === asked) setFileName(name);
        follow(started, asked);
        return null;
      } catch (error) {
        // The import may be running with no id here to follow it by, so what
        // is cached is dropped now rather than when it ends.
        const noAnswer = isRequestFailure(error);
        if (noAnswer) clearAllCache();
        if (generation.current !== asked) return null;
        if (getErrorCode(error) === QIF_ALREADY_IMPORTED) {
          setRepeatWarning(getErrorMessage(error, ''));
          return null;
        }
        return noAnswer
          ? { kind: 'noAnswer' }
          : { kind: 'refused', message: getErrorMessage(error, '') };
      }
    },
    [abandon, follow],
  );

  const cancelRepeat = useCallback(() => setRepeatWarning(null), []);

  const reset = useCallback(() => {
    abandon();
    if (readRunningImport()?.format === 'qif') forgetRunningImport();
    setJob(null);
    setFileName('');
    setRepeatWarning(null);
  }, [abandon]);

  return { job, fileName, repeatWarning, start, cancelRepeat, reset };
}
