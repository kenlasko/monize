import type { useTranslations } from 'next-intl';
import type { ReferenceDataCard } from '@/components/ai/reference-data-card';
import type { BankRowEntry } from '@/types/bank-row-decisions';
import type { PendingActionPreview } from '@/types/ai';

export interface BankRowCardText {
  t: ReturnType<typeof useTranslations<'ai'>>;
  /** The register's own names for a transaction's status. */
  tTx: ReturnType<typeof useTranslations<'transactions'>>;
  formatCurrency: (amount: number, currencyCode?: string) => string;
  formatDate: (date: string) => string;
}

const STATUS_KEY = {
  UNRECONCILED: 'list.status.unreconciled',
  CLEARED: 'list.status.cleared',
  RECONCILED: 'list.status.reconciled',
  VOID: 'list.status.void',
} as const satisfies Record<BankRowEntry['status'], string>;

/** Where the entry's money went: a transfer and a split have no one category. */
function entryCategory(entry: BankRowEntry, { t }: BankRowCardText): string {
  if (entry.isTransfer)
    return entry.transferAccount
      ? t('confirmAction.bankRow.transferWith', { account: entry.transferAccount })
      : t('confirmAction.bankRow.transfer');
  if (entry.isSplit) return t('confirmAction.bankRow.split');
  return entry.category ?? t('confirmAction.uncategorized');
}

/**
 * The card of a `decide_bank_row` action: the bank's row, the transaction it
 * looks like, and what approving does to each. Null without its preview (a
 * newer server), so the card falls back to its generic title.
 */
export function bankRowCard(
  preview: PendingActionPreview,
  text: BankRowCardText,
): ReferenceDataCard | null {
  const card = preview.bankRow;
  if (!card) return null;
  const { t, tTx, formatCurrency, formatDate } = text;
  const { bank, entry, decision } = card;
  const none = t('confirmAction.none');
  const lines = (...parts: Array<string | null>) => parts.filter(Boolean).join('\n');
  const reference = (value: string | null) =>
    value ? `${t('confirmAction.referenceNumber')}: ${value}` : null;
  return {
    title: t(`confirmAction.bankRow.title.${decision}`),
    rows: [
      ...(preview.accountName
        ? [{ label: t('confirmAction.account'), value: preview.accountName }]
        : []),
      {
        label: t('confirmAction.amount'),
        value: formatCurrency(Number(bank.amount), bank.currencyCode),
      },
      {
        label: t('confirmAction.bankRow.bank'),
        value: lines(formatDate(bank.date), bank.payee ?? none, bank.description, reference(bank.reference)),
      },
      {
        label: t('confirmAction.bankRow.entry'),
        value: lines(
          formatDate(entry.date),
          entry.payee ?? none,
          entryCategory(entry, text),
          entry.description,
          reference(entry.reference),
          tTx(STATUS_KEY[entry.status]),
        ),
      },
      {
        label: t('confirmAction.bankRow.effect'),
        value:
          decision === 'merge' && !card.movesDate
            ? t('confirmAction.bankRow.effects.mergeKeepsDate')
            : t(`confirmAction.bankRow.effects.${decision}`),
      },
      {
        label: t('confirmAction.bankRow.proposedBy'),
        value:
          card.assistantName ??
          t(`confirmAction.bankRow.${card.assistantSource === 'monize' ? 'monizeAssistant' : 'unnamedConnection'}`),
      },
    ],
    done: t(`confirmAction.bankRow.done.${decision}`),
    viewLink: {
      href: `/transactions?targetTransactionId=${entry.transactionId}`,
      label: t('confirmAction.viewTransaction'),
    },
  };
}
