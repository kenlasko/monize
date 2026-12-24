'use client';

import { useEffect, useState } from 'react';
import { createLogger } from '@/lib/logger';

const logger = createLogger('useTransactionItems');

/**
 * One transaction's list, held with the request that produced it so a slow
 * reply for the row read before cannot paint over this one's. The key carries
 * the row's count, so an edit that adds a file refetches; `retry` starts the
 * same request again after a failure.
 */
type ListState<T> = { key: string; items: T[] } | { key: string; failed: true };

export interface TransactionItems<T> {
  /** Null while loading, after a failure, and when the count says there is nothing to load. */
  items: T[] | null;
  failed: boolean;
  retry: () => void;
}

/**
 * What a register row's count says it has (its attachments, its warranties),
 * fetched only when that count is above zero. `load` must keep its identity
 * between renders.
 */
export function useTransactionItems<T>(
  transactionId: string,
  count: number,
  load: (transactionId: string) => Promise<T[]>,
): TransactionItems<T> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ListState<T> | null>(null);
  const key = count > 0 ? `${transactionId}:${count}:${attempt}` : null;

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    load(transactionId)
      .then((items) => {
        if (!cancelled) setState({ key, items });
      })
      .catch((error) => {
        logger.error('Failed to load the transaction list:', error);
        if (!cancelled) setState({ key, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [key, transactionId, load]);

  const current = key !== null && state?.key === key ? state : null;
  return {
    items: current !== null && 'items' in current ? current.items : null,
    failed: current !== null && 'failed' in current,
    retry: () => setAttempt((n) => n + 1),
  };
}
