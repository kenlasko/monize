'use client';

import { useCallback, useEffect, useRef } from 'react';
import { payeesApi } from '@/lib/payees';
import { createLogger } from '@/lib/logger';

const logger = createLogger('LastUsedPayeeCategory');

/**
 * Asks for the category a payee was last used with (issue #2615) and hands a
 * found one to `adopt`. The form calls the returned function for a payee that
 * has no default category.
 *
 * The reply arrives after the reader may have moved on, so `adopt` is the
 * form's latest callback, not the one from the render that asked: it reads the
 * form as it stands and decides whether the answer still applies (the same
 * payee, no category chosen yet). Nothing is adopted after the form unmounts,
 * and a failed lookup leaves the field as it was: the category is a
 * convenience, never something the reader has to wait on.
 */
export function useLastUsedPayeeCategory(
  adopt: (payeeId: string, categoryId: string) => void,
): (payeeId: string) => void {
  const adoptRef = useRef(adopt);
  const mountedRef = useRef(false);
  useEffect(() => {
    adoptRef.current = adopt;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return useCallback((payeeId: string) => {
    payeesApi
      .getLastUsedCategory(payeeId)
      .then(({ categoryId }) => {
        if (categoryId && mountedRef.current) adoptRef.current(payeeId, categoryId);
      })
      .catch((error) => {
        logger.error('Failed to load the payee\'s last-used category:', error);
      });
  }, []);
}
