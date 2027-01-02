'use client';

import { useTranslations } from 'next-intl';
import { gainLossColor } from '@/lib/format';
import type { ForecastTransaction } from '@/lib/forecast';

const SHOWN = 5;
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** What a forecast applies on the hovered day, in a chart's tooltip. */
export function ForecastTooltipTransactions({
  transactions,
  formatValue,
  accountNames = NO_NAMES,
}: {
  transactions: readonly ForecastTransaction[];
  formatValue: (value: number) => string;
  /** Names the account of each, where the chart draws several. */
  accountNames?: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('bills');
  if (transactions.length === 0) return null;
  return (
    <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700">
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{t('forecast.tooltipTransactions')}</p>
      {transactions.slice(0, SHOWN).map((tx, i) => {
        const accountName = tx.accountId ? accountNames.get(tx.accountId) : undefined;
        return (
          <p key={i} className="text-sm text-gray-700 dark:text-gray-300">
            <span className={gainLossColor(tx.amount)}>{formatValue(tx.amount)}</span>{' '}
            {tx.estimated && (
              <span className="text-xs text-gray-500 dark:text-gray-400">{t('forecast.tooltipEstimated')} </span>
            )}
            {accountName
              ? t('forecast.tooltipTransactionForAccount', { name: tx.name, account: accountName })
              : tx.name}
          </p>
        );
      })}
      {transactions.length > SHOWN && (
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {t('forecast.tooltipMore', { count: transactions.length - SHOWN })}
        </p>
      )}
    </div>
  );
}
