import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { BrokerageFilterName } from '@/lib/investment-register-filters';

/** What each filter of a brokerage register is called, wherever it is named. */
export function useBrokerageFilterLabels(): Record<BrokerageFilterName, string> {
  const t = useTranslations('investments');
  const tTx = useTranslations('transactions');
  return useMemo(
    () => ({
      review: t('transactionList.chargesColumn'),
      symbol: t('transactionList.symbolFilterLabel'),
      action: t('transactionList.actionFilterLabel'),
      date: tTx('filter.names.date'),
    }),
    [t, tTx],
  );
}
