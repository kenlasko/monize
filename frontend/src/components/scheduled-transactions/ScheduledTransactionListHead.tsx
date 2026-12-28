'use client';

import { useTranslations } from 'next-intl';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { PHONE_HEADER_CLASS } from '@/components/ui/Table';
import type { BillsSort, BillsSortField } from '@/lib/bills-sort';

const HEADER_TEXT = 'text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ui-th';

/**
 * The width each column appears at, read by the header and the row alike, and
 * measured on the list itself (`@container/bills`), not the window: the MS Money
 * style's side pane takes 200px of it. The figures a bill is read for (name,
 * amount, date) are never the ones that give way: with every column on, the
 * table was wider than a 1280px page and the pinned Actions cell covered the
 * due date. What is dropped is in the phone card and on the schedule itself.
 *
 * `schedule` alone follows the window, because it changes places with the line
 * under the name, which does.
 */
export const BILLS_COLUMN_CLASS: Record<BillsSortField, string> = {
  name: '',
  account: 'hidden @min-[720px]/bills:table-cell',
  category: 'hidden @min-[960px]/bills:table-cell',
  amount: '',
  schedule: 'hidden sm:table-cell',
  lastPaid: 'hidden @min-[1390px]/bills:table-cell',
  autoPost: 'hidden @min-[1110px]/bills:table-cell',
};

/** Five action icons where they fit, else the one button that opens the sheet holding them. */
export const BILLS_ACTIONS_INLINE = 'hidden @min-[1220px]/bills:block';
export const BILLS_ACTIONS_BUTTON = '@min-[1220px]/bills:hidden';

interface BillsColumn<K extends BillsSortField> {
  field: K;
  label: string;
  /** Alignment; the width it is drawn from is `BILLS_COLUMN_CLASS`. */
  className: string;
  align?: 'right' | 'center';
}

interface ScheduledTransactionListHeadProps {
  /** The phone card layout: no column header, only the sort chips. */
  wrapped: boolean;
  headerPadding: string;
  sort: BillsSort;
  /** Absent on a list that does not sort: plain labels, and no chips. */
  onSortChange?: (field: BillsSortField) => void;
}

/**
 * The Bills & Deposits list's `<thead>`. Every column header is a
 * `SortableHeader`; on a phone at Normal density, where the card labels its
 * own values and the column header goes, the sort controls come back as a
 * strip of chips, one per column: a header that holds controls is replaced,
 * never hidden. Both rows render from one record exhaustive over the sort
 * fields, so a sortable column cannot ship with no header or no chip.
 */
export function ScheduledTransactionListHead({
  wrapped,
  headerPadding,
  sort,
  onSortChange,
}: ScheduledTransactionListHeadProps) {
  const t = useTranslations('scheduledTransactions');
  const tTx = useTranslations('transactions');
  const columns: { [K in BillsSortField]: BillsColumn<K> } = {
    name: { field: 'name', label: t('list.columns.namePayee'), className: 'text-left' },
    account: {
      field: 'account',
      label: t('list.columns.account'),
      className: 'text-left',
    },
    category: {
      field: 'category',
      label: t('list.columns.category'),
      className: 'text-left',
    },
    amount: {
      field: 'amount',
      label: t('list.columns.amount'),
      className: 'text-right',
      align: 'right',
    },
    schedule: {
      field: 'schedule',
      label: t('list.columns.schedule'),
      className: 'text-left',
    },
    lastPaid: {
      field: 'lastPaid',
      label: t('list.columns.lastPaid'),
      className: 'text-left whitespace-nowrap',
    },
    autoPost: {
      field: 'autoPost',
      label: t('list.columns.auto'),
      className: 'text-center whitespace-nowrap',
      align: 'center',
    },
  };
  const ordered: BillsColumn<BillsSortField>[] = Object.values(columns);

  if (wrapped) {
    // The card labels its own values, so without sorting there is nothing in
    // this header to keep, and a column label over the one card cell would
    // misdescribe it.
    if (!onSortChange) return null;
    return (
      <thead className="bg-gray-50 dark:bg-gray-800">
        <tr
          role="row"
          aria-label={tTx('list.sort.stripLabel')}
          className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2"
        >
          {ordered.map((column) => (
            <SortableHeader<BillsSortField>
              key={column.field}
              field={column.field}
              sortField={sort.field}
              sortDirection={sort.direction}
              onSort={onSortChange}
              className={PHONE_HEADER_CLASS}
            >
              {column.label}
            </SortableHeader>
          ))}
        </tr>
      </thead>
    );
  }

  return (
    <thead className="bg-gray-50 dark:bg-gray-800">
      <tr>
        {ordered.map((column) => {
          const className = `${headerPadding} ${HEADER_TEXT} ${column.className} ${BILLS_COLUMN_CLASS[column.field]}`;
          return onSortChange ? (
            <SortableHeader<BillsSortField>
              key={column.field}
              field={column.field}
              sortField={sort.field}
              sortDirection={sort.direction}
              onSort={onSortChange}
              align={column.align}
              className={className}
            >
              {column.label}
            </SortableHeader>
          ) : (
            <th key={column.field} className={className}>
              {column.label}
            </th>
          );
        })}
        <th className={`${headerPadding} ${HEADER_TEXT} text-right sticky right-0 bg-gray-50 dark:bg-gray-800`}>
          {/* One button wide, the column's name is only read. */}
          <span className="@max-[1220px]/bills:sr-only">{t('list.columns.actions')}</span>
        </th>
      </tr>
    </thead>
  );
}
