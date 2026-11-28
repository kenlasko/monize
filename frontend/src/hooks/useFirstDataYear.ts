import { useCallback, useRef, useState } from 'react';
import { transactionsApi } from '@/lib/transactions';
import { createLogger } from '@/lib/logger';

const logger = createLogger('useFirstDataYear');

/**
 * The year of the user's first transaction, which a report's list of earlier
 * years reaches back to. Asked on demand -- `request()` when a yearly period
 * list first opens -- so a report that is only looked at never pays for it.
 * `null` until it answers, and after a failure (the list keeps its default
 * length then, and the next open asks again).
 */
export function useFirstDataYear(): { firstYear: number | null; request: () => void } {
  const [firstYear, setFirstYear] = useState<number | null>(null);
  const asked = useRef(false);

  const request = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    transactionsApi
      .getFirstTransactionDate()
      .then((date) => {
        if (date) setFirstYear(Number(date.slice(0, 4)));
      })
      .catch((error) => {
        asked.current = false;
        logger.warn('Could not read the first transaction date:', error);
      });
  }, []);

  return { firstYear, request };
}
