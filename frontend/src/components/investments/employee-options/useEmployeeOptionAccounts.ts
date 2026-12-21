'use client';

import { useEffect, useMemo, useState } from 'react';
import { accountsApi } from '@/lib/accounts';
import { createLogger } from '@/lib/logger';
import type { Account } from '@/types/account';

const logger = createLogger('EmployeeOptionAccounts');

/**
 * The accounts the employee option forms offer: the investment (brokerage)
 * accounts a grant lives in and its stock settles in, and the accounts cash can
 * come from or go to (the same ones the investment transaction form's Funds
 * From / Funds To offers). Loaded once by the form that opens.
 */
export function useEmployeeOptionAccounts(): {
  brokerageAccounts: Account[];
  fundingAccounts: Account[];
  /** Every account, to resolve a brokerage's linked cash account. */
  allAccounts: Account[];
  loaded: boolean;
} {
  const [accounts, setAccounts] = useState<Account[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    accountsApi
      .getAll()
      .then((data) => {
        if (!cancelled) setAccounts(data);
      })
      .catch((error) => {
        if (!cancelled) logger.error('Failed to load accounts:', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return useMemo(() => {
    const all = accounts ?? [];
    return {
      brokerageAccounts: all
        .filter((a) => a.accountSubType === 'INVESTMENT_BROKERAGE')
        .sort((a, b) => a.name.localeCompare(b.name)),
      fundingAccounts: all
        .filter(
          (a) =>
            a.accountSubType !== 'INVESTMENT_BROKERAGE' &&
            a.accountType !== 'CASH' &&
            a.accountType !== 'ASSET' &&
            a.accountType !== 'CRYPTO',
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
      allAccounts: all,
      loaded: accounts !== null,
    };
  }, [accounts]);
}
