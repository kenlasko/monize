import { useEffect, useState } from 'react';
import { createLogger } from '@/lib/logger';
import { transactionsApi } from '@/lib/transactions';

const logger = createLogger('OriginalCurrencyCodes');

/**
 * The currencies some transaction was paid in other than its account's. Empty
 * until known, and where no row has one: a filter by them is then no use.
 */
export function useOriginalCurrencyCodes(): string[] {
  const [codes, setCodes] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    transactionsApi.getRegisterFilterOptions().then(
      ({ originalCurrencyCodes }) => {
        // Absent from an older server mid rolling deploy.
        if (!cancelled) setCodes(originalCurrencyCodes ?? []);
      },
      // The filter then offers only the codes already chosen.
      (error) => logger.warn('Failed to load the currencies transactions were paid in:', error),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return codes;
}
