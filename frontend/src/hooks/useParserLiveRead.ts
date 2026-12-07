'use client';

import { useEffect, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { getErrorMessage } from '@/lib/errors';
import type { EmailReceiptParserReadResult, ReceiptLinesSource, ReceiptParserDefinition } from '@/types/email-receipts';

/** How long typing must pause before the email is read again with what is on the form. */
export const LIVE_READ_DELAY_MS = 400;

/** How long to wait before the one retry of a read the server's rate limit refused, when it names no wait itself. */
export const LIVE_READ_RETRY_MS = 10_000;
const MAX_RETRY_MS = 60_000;

/** What a read of the form's definition answered: kept with the request it answers, and the lines it read. */
interface Answer {
  key: string;
  result: EmailReceiptParserReadResult;
  source: ReceiptLinesSource;
}

interface Failure {
  key: string;
  message: string;
  /** The server refused the definition (400): its problems are the form's, not the network's. */
  refused: boolean;
}

export interface ParserLiveRead {
  /** The newest reading that arrived, which may be of an earlier version of the form (`current`). */
  result: EmailReceiptParserReadResult | null;
  /**
   * The lines that reading read (the definition's `source` when it was asked
   * for): its line numbers are numbers of these lines, whatever the form says now.
   */
  source: ReceiptLinesSource | null;
  /** The reading is of the form as it is now. */
  current: boolean;
  /** A read of the form as it is now is waiting for typing to pause or for its answer. */
  pending: boolean;
  /** Why the form as it is now could not be read; null when it was, or has not been asked. */
  failure: Failure | null;
}

/**
 * The editor's live preview: reads `receiptId` with `definition`, saved or not
 * (`POST /email-receipt-parsers/read`, which writes nothing and searches no
 * transaction), `LIVE_READ_DELAY_MS` after the last change. A request a newer
 * change overtakes is aborted, and an answer is adopted only while it is still
 * the answer to the form as it is: an older answer arriving late never
 * replaces a newer one. A refused definition or a failed request is reported
 * as such and the last reading is kept, marked as not current, never shown as
 * "nothing was read". A read the rate limit refuses (429) is retried once,
 * after the wait the server names; only a second refusal is a failure.
 * `paused` (the preview is folded away) asks nothing until it is shown again.
 */
export function useParserLiveRead(
  definition: ReceiptParserDefinition | null,
  receiptId: string,
  payeeId: string,
  paused = false,
): ParserLiveRead {
  const key = receiptId === '' || definition === null ? '' : `${receiptId}\u0000${payeeId}\u0000${JSON.stringify(definition)}`;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const latestKey = useRef(key);

  useEffect(() => {
    latestKey.current = key;
    if (key === '' || definition === null || paused) return;
    const controller = new AbortController();
    const source: ReceiptLinesSource = definition.source === 'html' ? 'html' : 'text';
    // A failure is about one attempt: a new attempt for the same key (the form typed away and back) clears it.
    const clearFailure = () => setFailure((previous) => (previous !== null && previous.key === key ? null : previous));
    let timer: ReturnType<typeof setTimeout>;
    const send = (retried: boolean) => {
      clearFailure();
      emailReceiptsApi.parsers
        .read({ definition, receiptId, ...(payeeId !== '' ? { payeeId } : {}) }, controller.signal)
        .then((result) => {
          if (latestKey.current !== key) return;
          clearFailure();
          setAnswer({ key, result, source });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || latestKey.current !== key) return;
          const status = error instanceof AxiosError ? error.response?.status : undefined;
          if (status === 429 && !retried) {
            timer = setTimeout(() => send(true), retryDelay(error as AxiosError));
            return;
          }
          setFailure({ key, message: getErrorMessage(error, ''), refused: status === 400 });
        });
    };
    timer = setTimeout(() => send(false), LIVE_READ_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `key` carries the definition, the email and the payee: the effect runs when one of them changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, paused]);

  // A reading of another email is no reading of this one.
  const sameEmail = answer !== null && answer.key.startsWith(`${receiptId}\u0000`);
  const result = sameEmail ? answer.result : null;
  const current = answer !== null && answer.key === key;
  const failed = failure !== null && failure.key === key ? failure : null;
  return {
    result,
    source: sameEmail ? answer.source : null,
    current,
    pending: key !== '' && !paused && !current && failed === null,
    failure: failed,
  };
}

/** The wait a 429 names in `Retry-After` (seconds), bounded; `LIVE_READ_RETRY_MS` when it names none. */
function retryDelay(error: AxiosError): number {
  const header = Number(error.response?.headers?.['retry-after']);
  return Number.isFinite(header) && header > 0 ? Math.min(header * 1000, MAX_RETRY_MS) : LIVE_READ_RETRY_MS;
}
