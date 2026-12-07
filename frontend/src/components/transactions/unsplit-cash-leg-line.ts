import type { useTranslations } from 'next-intl';
import type { UnsplitCashLegLine } from '@/types/transaction';

type TransactionsTranslator = ReturnType<typeof useTranslations<'transactions'>>;

/** A line an un-split removes, as the app's dialog and the assistant's card both list it. */
export type UnsplitLineInput = Omit<UnsplitCashLegLine, 'splitId'>;

/**
 * One removed line in words: its category, or for a transfer line the other
 * account (whose transaction goes with it), with its amount and memo. The
 * punctuation lives in the catalog, so each locale writes its own.
 */
export function unsplitCashLegLineText(
  line: UnsplitLineInput,
  t: TransactionsTranslator,
  formatAmount: (amount: number) => string,
): string {
  const amount = formatAmount(line.amount);
  const text = line.transferAccountName
    ? t('unsplitCashLeg.transferLine', { account: line.transferAccountName, amount })
    : t('unsplitCashLeg.categoryLine', {
        category: line.categoryName || t('unsplitCashLeg.uncategorized'),
        amount,
      });
  return line.memo ? t('unsplitCashLeg.lineWithMemo', { line: text, memo: line.memo }) : text;
}

/** Whether any removed line is a transfer, whose transaction in another account goes too. */
export function removesTransferLegs(lines: readonly UnsplitLineInput[]): boolean {
  return lines.some((line) => line.transferAccountName !== null && line.transferAccountName !== '');
}
