'use client';

import { useEffect, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { getErrorMessage } from '@/lib/errors';
import type { EmailReceiptParserReadResult, ReceiptParserDefinition } from '@/types/email-receipts';

/** How long typing must pause before the email is read again with what is on the form. */
export const LIVE_READ_DELAY_MS = 400;

/** What a read of the form's definition answered: kept with the request it answers. */
interface Answer {
  key: string;
  result: EmailReceiptParserReadResult;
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
 * "nothing was read".
 */
export function useParserLiveRead(
  definition: ReceiptParserDefinition | null,
  receiptId: string,
  payeeId: string,
): ParserLiveRead {
  const key = receiptId === '' || definition === null ? '' : `${receiptId}\u0000${payeeId}\u0000${JSON.stringify(definition)}`;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const latestKey = useRef(key);

  useEffect(() => {
    latestKey.current = key;
    if (key === '' || definition === null) return;
    const controller = new AbortController();
    // A failure is about one attempt: a new attempt for the same key (the form typed away and back) clears it.
    const clearFailure = () => setFailure((previous) => (previous !== null && previous.key === key ? null : previous));
    const timer = setTimeout(() => {
      clearFailure();
      emailReceiptsApi.parsers
        .read({ definition, receiptId, ...(payeeId !== '' ? { payeeId } : {}) }, controller.signal)
        .then((result) => {
          if (latestKey.current !== key) return;
          clearFailure();
          setAnswer({ key, result });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || latestKey.current !== key) return;
          const refused = error instanceof AxiosError && error.response?.status === 400;
          setFailure({ key, message: getErrorMessage(error, ''), refused });
        });
    }, LIVE_READ_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `key` carries the definition, the email and the payee: the effect runs when one of them changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // A reading of another email is no reading of this one.
  const sameEmail = answer !== null && answer.key.startsWith(`${receiptId}\u0000`);
  const result = sameEmail ? answer.result : null;
  const current = answer !== null && answer.key === key;
  const failed = failure !== null && failure.key === key ? failure : null;
  return {
    result,
    current,
    pending: key !== '' && !current && failed === null,
    failure: failed,
  };
}
