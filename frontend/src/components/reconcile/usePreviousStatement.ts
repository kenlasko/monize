'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { accountStatementsApi } from '@/lib/account-statements';
import { createLogger } from '@/lib/logger';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';
import { previousStatementBefore } from './previous-statement';

const logger = createLogger('usePreviousStatement');

/**
 * What the reconcile page knows about the previous statement:
 * - `hidden`: nothing to show. No account or date is chosen yet, or the reader
 *   is a joint account's grantee or an acting delegate, whom the statements
 *   routes answer 404 (the same rule as `ReconcileStatementFiles`).
 * - `loading`: the statements are being read.
 * - `failed`: the read failed. That is unknown, never "no earlier statement".
 * - `none`: the account has no statement before this date.
 * - `found`: the statement that closed the previous period.
 */
export type PreviousStatementState =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  | { kind: 'none' }
  | { kind: 'found'; statement: AccountStatement };

/** Only the current request may supply a balance, even on a same-account refresh. */
type Loaded =
  | { request: object; rows: AccountStatement[] }
  | { request: object; failed: true };

/**
 * The statement before `statementDate` on `account`, read from the account's
 * statement list. The list is read once per account and re-read when
 * `reloadCount` changes (a finished reconciliation records a statement);
 * choosing another date picks again from the list already read.
 */
export function usePreviousStatement(
  account: Account | undefined,
  statementDate: string,
  reloadCount: number,
): PreviousStatementState {
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  const accountId = account && !account.isJoint && !isDelegateView ? account.id : null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tick, setTick] = useState(0);

  const request = useMemo(() => ({ accountId, reloadCount, tick }), [accountId, reloadCount, tick]);
  useEffect(() => {
    if (!request.accountId) return;
    let cancelled = false;
    accountStatementsApi
      .list(request.accountId)
      .then((rows) => {
        if (!cancelled) setLoaded({ request, rows });
      })
      .catch((error) => {
        logger.error('Failed to load the account statements', error);
        if (!cancelled) setLoaded({ request, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [request]);

  const retry = useCallback(() => {
    setLoaded(null);
    setTick((n) => n + 1);
  }, []);

  if (!accountId || !statementDate) return { kind: 'hidden' };
  // A response is current only for the account that asked for it.
  if (!loaded || loaded.request !== request) return { kind: 'loading' };
  if ('failed' in loaded) return { kind: 'failed', retry };
  const statement = previousStatementBefore(loaded.rows, statementDate);
  return statement ? { kind: 'found', statement } : { kind: 'none' };
}
