'use client';

import { useEffect, useMemo, useState } from 'react';
import { accountsApi } from '@/lib/accounts';
import { createLogger } from '@/lib/logger';
import type { Account } from '@/types/account';

const logger = createLogger('RunAccounts');

export type RunAccountsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; accounts: readonly Account[] };

/**
 * The accounts a run can be limited to: the caller's own, since a rule may not
 * act on a shared one. The editor already holds them and passes `provided`;
 * the list page has nothing loaded and fetches them. A failed load is an
 * error with a retry, never an empty picker that would read as "all accounts".
 */
export function useRunAccounts(provided?: readonly Account[]): {
  state: RunAccountsState;
  reload: () => void;
} {
  const [loaded, setLoaded] = useState<RunAccountsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const needsFetch = provided === undefined;

  useEffect(() => {
    if (!needsFetch) return;
    let cancelled = false;
    accountsApi
      .getAll(true)
      .then((accounts) => {
        if (!cancelled) setLoaded({ status: 'ready', accounts: accounts.filter((a) => !a.isJoint) });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setLoaded({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [needsFetch, attempt]);

  const state = useMemo<RunAccountsState>(
    () => (provided ? { status: 'ready', accounts: provided } : loaded),
    [provided, loaded],
  );

  return {
    state,
    reload: () => {
      setLoaded({ status: 'loading' });
      setAttempt((n) => n + 1);
    },
  };
}
