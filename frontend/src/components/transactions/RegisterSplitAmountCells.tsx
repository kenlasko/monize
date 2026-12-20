'use client';

import { useTranslations } from 'next-intl';
import { ProvisionalAmountBadge } from '@/components/transactions/ProvisionalAmountBadge';
import { useLocalizedAmount } from '@/hooks/useLocalizedAmount';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import type { Transaction } from '@/types/transaction';

/**
 * One signed amount drawn as the Payment and Deposit cells of the Folio and
 * Money registers: the figure sits in the column its sign names, the other
 * stays empty. A filtered split shows its visible lines' total, starred, with
 * the full amount in the star's title.
 */
export function RegisterSplitAmountCells({
  transaction,
  displayAmount,
  cellPadding,
  isVoid,
}: {
  transaction: Transaction;
  displayAmount?: number;
  cellPadding: string;
  isVoid: boolean;
}) {
  const t = useTranslations('transactions');
  const { formatCurrency } = useNumberFormat();
  const formatAmountLocal = useLocalizedAmount();
  const signed = displayAmount ?? Number(transaction.amount);
  return (
    <>
      {[false, true].map((isDeposit) => {
        const here = isDeposit ? signed >= 0 : signed < 0;
        return (
          <td
            key={isDeposit ? 'deposit' : 'payment'}
            className={`${cellPadding} ui-register-money ${isDeposit ? 'ui-register-deposit' : 'ui-register-payment'} whitespace-nowrap text-sm text-right ${isVoid ? 'line-through' : ''}`}
          >
            {here && (
              <>
                {formatCurrency(Math.abs(signed), transaction.currencyCode)}
                {displayAmount !== undefined && (
                  <span
                    className="ml-0.5 text-xs font-normal"
                    title={t('list.row.filteredAmountTitle', { amount: formatAmountLocal(Math.abs(transaction.amount), getDecimalPlacesForCurrency(transaction.currencyCode)) })}
                  >
                    *
                  </span>
                )}
                <ProvisionalAmountBadge transaction={transaction} />
              </>
            )}
          </td>
        );
      })}
    </>
  );
}
