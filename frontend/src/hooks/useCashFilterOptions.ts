'use client';

import { useEffect, useRef, useState } from 'react';
import { transactionsApi } from '@/lib/transactions';
import { createLogger } from '@/lib/logger';
import type { RegisterFilterOptions } from '@/types/transaction';

const logger = createLogger('CashFilterOptions');

const NO_OPTIONS: RegisterFilterOptions = { payees: [], categories: [] };

/**
 * The payees and categories a cash register can be narrowed by: the ones its
 * own rows use, fetched when the register is on screen.
 *
 * Both halves of this were wrong before. The Investments page loaded the
 * options only when the user *clicked* through to the cash view, so landing on
 * the remembered cash view left both pickers reading "No options found" -- the
 * one path nobody takes while developing. And it asked for every payee and
 * category in the ledger, which is not a way through a brokerage cash
 * register's dozen rows.
 *
 * A failed lookup leaves the previous options standing rather than claiming
 * there is nothing to filter by, and does not latch: the next time the
 * register comes back on screen, or the account set changes, it asks again.
 */
export function useCashFilterOptions(
  enabled: boolean,
  accountIds: string[],
): RegisterFilterOptions {
  const [options, setOptions] = useState<RegisterFilterOptions>(NO_OPTIONS);
  // Which request the options on screen answered, so a re-render does not
  // re-ask and a changed account set does.
  const loadedKeyRef = useRef<string | null>(null);
  const key = [...accountIds].sort().join(',');

  useEffect(() => {
    if (!enabled || loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    transactionsApi
      .getRegisterFilterOptions(accountIds)
      .then((next) => {
        // The ref decides whether this answer is still the one being asked
        // for -- a cleanup flag cannot, because React's development StrictMode
        // mounts, unmounts and remounts, so the flag discards the only request
        // that ever ran and the pickers stay empty for the session.
        if (loadedKeyRef.current === key) setOptions(next);
      })
      .catch((error) => {
        logger.error('Failed to load cash filter options:', error);
        // Not an empty ledger: let the next attempt through.
        if (loadedKeyRef.current === key) loadedKeyRef.current = null;
      });
    // `accountIds` is a fresh array on every render; `key` is its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  return options;
}
