'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { TABLE_BODY_CLASS, Td, Th } from '@/components/ui/Table';
import { useIsMobile } from '@/hooks/useIsMobile';
import type { BankSyncDownloadedOutcome, BankSyncDownloadedRow } from '@/types/bank-sync';
import { useBankRowText } from './useBankRowText';

/** The outcomes in the order their tabs take, with the pill colour of each. */
const OUTCOME_VARIANTS: Record<
  BankSyncDownloadedOutcome,
  'green' | 'gray' | 'red' | 'amber' | 'blue' | 'purple'
> = {
  waiting: 'amber',
  imported: 'green',
  merged: 'green',
  kept: 'green',
  replaced: 'green',
  in_monize: 'gray',
  not_imported: 'blue',
  excluded: 'purple',
  refused: 'red',
  before_cutoff: 'blue',
};
const OUTCOMES = Object.keys(OUTCOME_VARIANTS) as BankSyncDownloadedOutcome[];

const CELL_CLASS = 'px-3 align-top';
const STICKY_TH_CLASS =
  'sticky top-0 z-10 border-b border-gray-200 bg-white px-3 dark:border-gray-700 dark:bg-gray-800';
const LIST_SCROLL_CLASS = 'scrollbar-slim min-h-40 flex-1 overflow-y-auto';

interface RowActions {
  /** Whether the first import of the account is still to confirm. */
  needsPreview: boolean;
  /** The exception being taken back; every other button waits for it. */
  removingKey: string | null;
  onRemoveException: (key: string) => void;
}

interface RowProps extends RowActions {
  row: BankSyncDownloadedRow;
  accountCurrency: string;
}

interface BankSyncDownloadedListProps extends RowActions {
  rows: readonly BankSyncDownloadedRow[];
  /** Transactions the bank had not booked yet: counted above the list, never in it. */
  pending: number;
  accountCurrency: string;
}

/** What happened to a row, why, and the one thing that can be done from here. */
function RowOutcome({
  row,
  payeeText,
  refusalText,
  needsPreview,
  removingKey,
  onRemoveException,
}: Omit<RowProps, 'accountCurrency'> & { payeeText: string; refusalText: string }) {
  const t = useTranslations('settings.bankSync.downloads');
  const note = row.transactionDeleted
    ? t('transactionDeleted')
    : row.outcome === 'not_imported'
      ? t(needsPreview ? 'notImportedFirstHint' : 'notImportedHint')
      : row.outcome === 'refused'
        ? refusalText
        : null;
  const { exceptionKey } = row;
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={OUTCOME_VARIANTS[row.outcome]}>{t(`outcome.${row.outcome}`)}</Badge>
      {note && <p className="text-xs text-gray-500 dark:text-gray-400">{note}</p>}
      {exceptionKey !== null && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t('removeExceptionOf', { payee: payeeText })}
          onClick={() => onRemoveException(exceptionKey)}
          disabled={removingKey !== null}
        >
          {t('removeException')}
        </Button>
      )}
    </div>
  );
}

/** The bank's own text about a row: its description, then its reference. */
function RowText({ row }: { row: BankSyncDownloadedRow }) {
  const lines = [row.description, row.referenceNumber].filter((line) => line !== null);
  return lines.map((line, index) => (
    <div
      key={index}
      className="min-w-0 truncate text-xs text-gray-500 dark:text-gray-400"
      title={line}
    >
      <LinkifiedText text={line} />
    </div>
  ));
}

function DownloadedRow({ row, accountCurrency, ...actions }: RowProps) {
  const tPreview = useTranslations('settings.bankSync.preview');
  const text = useBankRowText(row, accountCurrency);
  const payeeText = row.payeeText ?? tPreview('noPayee');
  return (
    <tr>
      <Td className={`${CELL_CLASS} whitespace-nowrap`}>{text.dateText}</Td>
      <Td className={CELL_CLASS}>
        <div className="min-w-0 truncate" title={payeeText}>
          {payeeText}
        </div>
        <RowText row={row} />
      </Td>
      <Td align="right" className={`${CELL_CLASS} whitespace-nowrap tabular-nums`}>
        <span className={text.amountClass}>{text.amountText}</span>
      </Td>
      <Td className={CELL_CLASS}>
        <RowOutcome row={row} payeeText={payeeText} refusalText={text.refusalText} {...actions} />
      </Td>
    </tr>
  );
}

function DownloadedCard({ row, accountCurrency, ...actions }: RowProps) {
  const tPreview = useTranslations('settings.bankSync.preview');
  const text = useBankRowText(row, accountCurrency);
  const payeeText = row.payeeText ?? tPreview('noPayee');
  return (
    <li className="space-y-1 py-3 text-sm text-gray-900 dark:text-gray-100">
      <div className="flex items-center justify-between gap-3">
        <span className="whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">{text.dateText}</span>
        <span className={`whitespace-nowrap font-medium tabular-nums ${text.amountClass}`}>
          {text.amountText}
        </span>
      </div>
      <div className="min-w-0 truncate font-medium" title={payeeText}>
        {payeeText}
      </div>
      <RowText row={row} />
      <RowOutcome row={row} payeeText={payeeText} refusalText={text.refusalText} {...actions} />
    </li>
  );
}

/**
 * The rows of the last download with a tab per outcome there is, so an exception
 * is found without reading every row.
 */
export function BankSyncDownloadedList({
  rows,
  pending,
  accountCurrency,
  ...actions
}: BankSyncDownloadedListProps) {
  const t = useTranslations('settings.bankSync.downloads');
  const tPreview = useTranslations('settings.bankSync.preview');
  const isPhone = useIsMobile();
  const [filter, setFilter] = useState<BankSyncDownloadedOutcome | 'all'>('all');

  if (rows.length === 0) {
    return <EmptyState title={pending > 0 ? t('noneBooked') : tPreview('empty.all')} />;
  }

  const countOf = (outcome: BankSyncDownloadedOutcome) =>
    rows.filter((row) => row.outcome === outcome).length;
  const tabs = [
    { key: 'all' as const, label: t('filterAll'), count: rows.length },
    ...OUTCOMES.map((key) => ({ key, label: t(`outcome.${key}`), count: countOf(key) })),
  ].filter(({ count }) => count > 0);
  // Taking back the last exception empties its tab, which is then gone.
  const active = tabs.some(({ key }) => key === filter) ? filter : 'all';
  const shown = active === 'all' ? rows : rows.filter((row) => row.outcome === active);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div
        role="group"
        aria-label={tPreview('filterLabel')}
        className={`${SEGMENTED_GROUP_CLASS} shrink-0 flex-wrap`}
      >
        {tabs.map(({ key, label, count }) => (
          <button
            key={key}
            type="button"
            aria-pressed={active === key}
            className={segmentClass(active === key)}
            onClick={() => setFilter(key)}
          >
            {tPreview('filter.withCount', { label, count })}
          </button>
        ))}
      </div>
      {isPhone ? (
        <ul className={`${LIST_SCROLL_CLASS} ${TABLE_BODY_CLASS}`}>
          {shown.map((row, index) => (
            <DownloadedCard key={index} row={row} accountCurrency={accountCurrency} {...actions} />
          ))}
        </ul>
      ) : (
        <div className={LIST_SCROLL_CLASS}>
          <table className="w-full table-fixed">
            <colgroup>
              <col className="w-32" />
              <col />
              <col className="w-40" />
              <col className="w-64" />
            </colgroup>
            <thead>
              <tr>
                <Th className={STICKY_TH_CLASS}>{tPreview('columns.date')}</Th>
                <Th className={STICKY_TH_CLASS}>{tPreview('columns.payee')}</Th>
                <Th align="right" className={STICKY_TH_CLASS}>
                  {tPreview('columns.amount')}
                </Th>
                <Th className={STICKY_TH_CLASS}>{tPreview('columns.status')}</Th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY_CLASS}>
              {shown.map((row, index) => (
                <DownloadedRow key={index} row={row} accountCurrency={accountCurrency} {...actions} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
