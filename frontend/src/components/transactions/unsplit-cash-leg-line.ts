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
  // A transfer line is one by the server's flag, never by whether its
  // account's name could be read: its transaction there is deleted either way.
  const text = line.isTransfer
    ? t('unsplitCashLeg.transferLine', {
        account: line.transferAccountName || t('unsplitCashLeg.otherAccount'),
        amount,
      })
    : t('unsplitCashLeg.categoryLine', {
        category: line.categoryName || t('unsplitCashLeg.uncategorized'),
        amount,
      });
  return line.memo ? t('unsplitCashLeg.lineWithMemo', { line: text, memo: line.memo }) : text;
}

/** Whether any removed line is a transfer, whose transaction in another account goes too. */
export function removesTransferLegs(lines: readonly UnsplitLineInput[]): boolean {
  return lines.some((line) => line.isTransfer);
}

/**
 * The accounts whose transaction an un-split deletes while it is reconciled,
 * once each, so the confirmation warns that a completed reconciliation there
 * changes. "another account" stands in for a name the server could not read.
 */
export function reconciledLegAccounts(
  lines: readonly UnsplitLineInput[],
  t: TransactionsTranslator,
): string[] {
  return [
    ...new Set(
      lines
        .filter((line) => line.isTransfer && line.transferLegReconciled === true)
        .map((line) => line.transferAccountName || t('unsplitCashLeg.otherAccount')),
    ),
  ];
}
