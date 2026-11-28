'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { Td, Th, TABLE_BODY_CLASS, TABLE_CLASS } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DeletedTransactionRecord } from '@/types/transaction';

// A value outside these lists (a newer server) reads as unknown, never a guess.
const AUTHORS = ['self', 'delegate', 'other'] as const;
const SOURCES = ['app', 'api', 'mcp', 'assistant', 'import', 'bank_sync', 'system'] as const;

/** Columns hidden below `lg` are repeated in the identity cell's caption. */
const SECONDARY = 'hidden lg:table-cell';

export function DeletedTransactionsTable({ rows }: { rows: DeletedTransactionRecord[] }) {
  const t = useTranslations('transactions');
  const { formatNumber } = useNumberFormat();
  const { formatDate, formatDateTime } = useDateFormat();

  const author = (r: DeletedTransactionRecord) =>
    r.deletedBy && (AUTHORS as readonly string[]).includes(r.deletedBy)
      ? t(`deleted.by.${r.deletedBy}`)
      : t('deleted.unknown');
  const source = (r: DeletedTransactionRecord) =>
    r.deletedVia && (SOURCES as readonly string[]).includes(r.deletedVia)
      ? t(`deleted.via.${r.deletedVia}`)
      : t('deleted.unknown');
  const account = (r: DeletedTransactionRecord) => r.accountName ?? t('deleted.accountDeleted');
  const category = (r: DeletedTransactionRecord) =>
    r.categoryName ??
    (r.isTransfer
      ? t('list.row.transfer')
      : r.isSplit
        ? t('list.row.split')
        : t('list.row.uncategorized'));
  const status = (r: DeletedTransactionRecord) => (
    <>
      {r.restoredAt && (
        <Badge variant="green">{t('deleted.restoredAt', { date: formatDateTime(r.restoredAt) })}</Badge>
      )}
      {r.superseded && <Badge variant="gray">{t('deleted.replaced')}</Badge>}
    </>
  );

  return (
    <table className={TABLE_CLASS}>
      <thead>
        <tr>
          <Th className="hidden sm:table-cell">{t('deleted.columns.date')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.account')}</Th>
          <Th>{t('deleted.columns.payee')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.category')}</Th>
          <Th align="right">{t('deleted.columns.amount')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.deletedAt')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.deletedBy')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.via')}</Th>
          <Th className={SECONDARY}>{t('deleted.columns.status')}</Th>
        </tr>
      </thead>
      <tbody className={TABLE_BODY_CLASS}>
        {rows.map((r) => (
          <tr key={r.id} data-testid="deleted-transaction-row">
            <Td className="hidden sm:table-cell whitespace-nowrap">{formatDate(r.transactionDate)}</Td>
            <Td className={SECONDARY}>{account(r)}</Td>
            <Td className="break-words">
              {r.payeeName}
              {/* A search matches the description, so a row always shows it. */}
              {r.description && (
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  <LinkifiedText text={r.description} />
                </div>
              )}
              <div className="lg:hidden text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
                {/* The Date column is hidden below `sm` so the amount fits a phone. */}
                <div className="sm:hidden" data-testid="deleted-date-caption">
                  {formatDate(r.transactionDate)}
                </div>
                <div>{t('deleted.accountCategoryCaption', { account: account(r), category: category(r) })}</div>
                <div>
                  {t('deleted.deletedCaption', {
                    date: formatDateTime(r.deletedAt),
                    by: author(r),
                    via: source(r),
                  })}
                </div>
                <div className="flex flex-wrap gap-1">{status(r)}</div>
              </div>
            </Td>
            <Td className={SECONDARY}>{category(r)}</Td>
            <Td align="right" className="whitespace-nowrap">
              {/* Rows are in several currencies: the number at its places, then the code, never a symbol. */}
              {t('deleted.amountWithCode', {
                amount: formatNumber(r.amount, getDecimalPlacesForCurrency(r.currencyCode)),
                code: r.currencyCode,
              })}
            </Td>
            <Td className={`${SECONDARY} whitespace-nowrap`}>{formatDateTime(r.deletedAt)}</Td>
            <Td className={SECONDARY}>{author(r)}</Td>
            <Td className={SECONDARY}>{source(r)}</Td>
            <Td className={SECONDARY}>
              <div className="flex flex-wrap gap-1">{status(r)}</div>
            </Td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
