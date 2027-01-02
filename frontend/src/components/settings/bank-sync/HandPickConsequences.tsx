'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { daysBetweenYmd } from '@/lib/bank-sync-link-defaults';
import { previewAmount } from '@/lib/bank-sync-preview';
import { moneyDecimalsForCurrency, sumMoney } from '@/lib/format';
import type { BankSyncRegisterEntry } from '@/types/bank-sync';

/**
 * What matching a bank row to this transaction changes and what it leaves, said
 * before the person decides and beside the decision after it: two amounts that
 * differ are both shown and the register's stays, and a merge that moves the
 * date names both dates.
 */
export function HandPickConsequences({
  entry,
  bankDate,
  bankAmount,
  currencyCode,
}: {
  entry: BankSyncRegisterEntry;
  bankDate: string;
  bankAmount: string;
  /** The account's currency, which both amounts are in. */
  currencyCode: string;
}) {
  const t = useTranslations('settings.bankSync.preview.match');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();

  const bank = previewAmount(bankAmount);
  const own = previewAmount(entry.amount);
  const difference =
    bank === null || own === null ? null : sumMoney([bank, -own], moneyDecimalsForCurrency(currencyCode));
  const mergeable = entry.actions.includes('merge');
  const days = daysBetweenYmd(entry.transactionDate, bankDate) ?? 0;
  const dates = {
    from: formatDate(entry.transactionDate),
    to: formatDate(bankDate),
    days: Math.abs(days),
  };

  return (
    <ul className="space-y-1 text-sm text-gray-700 dark:text-gray-200">
      {bank !== null && own !== null && difference !== 0 && difference !== null && (
        <li>
          {t('amountDiffers', {
            bank: formatCurrency(bank, currencyCode),
            own: formatCurrency(own, currencyCode),
            difference: formatCurrency(difference, currencyCode),
          })}
        </li>
      )}
      {mergeable && days !== 0 && (
        <li>
          {entry.mergeMovesDate ? t(days > 0 ? 'movesLater' : 'movesEarlier', dates) : t('dateStays', dates)}
        </li>
      )}
      {!mergeable && (
        <li>{t(entry.status === 'RECONCILED' ? 'onlyKeepReconciled' : 'onlyKeepShared')}</li>
      )}
    </ul>
  );
}
