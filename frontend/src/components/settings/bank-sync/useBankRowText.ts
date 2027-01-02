'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { previewAmount } from '@/lib/bank-sync-preview';
import { KNOWN_REFUSAL_REASONS } from '@/lib/bank-sync-summary';
import { gainLossColor } from '@/lib/format';

/** What a bank row says about itself, the same in a preview and in the list of the last download. */
interface BankRow {
  outcome: string;
  refusalReason: string | null;
  transactionDate: string | null;
  amount: string | null;
  currencyCode: string | null;
}

/** The date, the amount and the refusal of a bank row, in the reader's formats. */
export function useBankRowText(row: BankRow, accountCurrency: string) {
  const t = useTranslations('settings.bankSync.preview');
  const { formatDate } = useDateFormat();
  const { formatCurrency, formatNumber } = useNumberFormat();

  const amount = previewAmount(row.amount);
  // A row is shown in the currency the bank sent it in; one without a currency
  // is a bare number, never labelled with the account's.
  const currency = row.currencyCode ?? (row.outcome === 'refused' ? null : accountCurrency);
  const amountText =
    amount === null
      ? t('amountUnknown')
      : currency
        ? formatCurrency(amount, currency)
        : formatNumber(amount, 2);
  const refusal =
    row.refusalReason !== null &&
    (KNOWN_REFUSAL_REASONS as readonly string[]).includes(row.refusalReason)
      ? row.refusalReason
      : 'other';

  return {
    dateText: row.transactionDate ? formatDate(row.transactionDate) : t('dateUnknown'),
    amountText,
    // An unreadable amount is unknown, so it takes no sign colour.
    amountClass: amount === null ? '' : gainLossColor(amount),
    refusalText: t(`refusal.${refusal}`),
  };
}
