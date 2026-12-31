'use client';

import { useTranslations } from 'next-intl';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { PHONE_HEADER_CLASS } from '@/components/ui/Table';
import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import type { HideableColumn } from '@/lib/hidden-columns';
import {
  INVESTMENT_TRANSACTION_SORT_FIELDS,
  type InvestmentTransactionSort,
  type InvestmentTransactionSortField,
} from '@/lib/investment-transaction-sort';

type BrokerageColumn = HideableColumn<'investmentRegister'>;

const HEADER_TEXT = 'text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider';

/**
 * The width each column appears at, read by the header and the row alike, and
 * measured on the table itself (`BROKERAGE_TABLE_CONTAINER`), not the window:
 * the filter panel takes 375px of it, and measured on the window the pinned
 * Actions cell then covered the price, the fees and the total. Account gives
 * way first, then the fees, which the total already includes, then the price:
 * the total is the last to go. Status is the last column, so it costs the
 * figures nothing and can be scrolled to. The phone card carries every column.
 */
export const BROKERAGE_COLUMN_CLASS: Record<InvestmentTransactionSortField, string> = {
  date: '',
  account: 'hidden @min-[1240px]/brokerage:table-cell',
  action: '',
  symbol: '',
  shares: 'hidden @min-[680px]/brokerage:table-cell',
  price: 'hidden @min-[900px]/brokerage:table-cell',
  charges: 'hidden @min-[1120px]/brokerage:table-cell',
  total: '',
  status: 'hidden @min-[1000px]/brokerage:table-cell',
};

/** What the widths above are measured on. */
export const BROKERAGE_TABLE_CONTAINER = '@container/brokerage';

/**
 * Normal density's side padding below the widest tier, for the `<table>`: 24px
 * a side is a third of a register beside the filter panel, and it scrolled the
 * total under the pinned Actions. Only the blank goes; the row height stays.
 */
export const BROKERAGE_NARROW_INSET =
  'sm:@max-[1240px]/brokerage:[&_:is(th,td)]:px-3 sm:@max-[800px]/brokerage:[&_:is(th,td)]:px-2';

/** The actions as words where they fit, else as icons. */
export const BROKERAGE_ACTIONS_WORDS = 'hidden @min-[1240px]/brokerage:block';
export const BROKERAGE_ACTIONS_ICONS = '@min-[1240px]/brokerage:hidden';

/** Folio's key to the status marks: drawn while the Status column is. */
export const BROKERAGE_LEGEND = 'hidden @min-[1000px]/brokerage:block';

/**
 * Each column's alignment. Exhaustive over the sort fields, so a field added
 * to the union is a compile error here rather than a column with no header,
 * and a remembered sort with no control.
 */
const COLUMN_CLASS: Record<InvestmentTransactionSortField, string> = {
  date: 'text-left',
  account: 'text-left',
  action: 'text-left',
  symbol: 'text-left',
  shares: 'text-right',
  price: 'text-right',
  charges: 'text-right',
  total: 'ui-register-money text-right',
  status: 'text-center',
};

const COLUMN_ALIGN: Partial<Record<InvestmentTransactionSortField, 'right' | 'center'>> = {
  shares: 'right',
  price: 'right',
  charges: 'right',
  total: 'right',
  status: 'center',
};

const HIDEABLE: ReadonlySet<string> = new Set<BrokerageColumn>(['shares', 'price', 'charges', 'status']);

interface InvestmentRegisterHeadProps {
  /** The phone card layout: no column header, only the sort chips (when the register sorts). */
  wrapped: boolean;
  /** The chips alone, unpadded and on no band: Pebble's strip above its day blocks. */
  bare?: boolean;
  /** Folio's date groups replace the Date column; its sort control then leads the Action header. */
  groupedByDate: boolean;
  headerPadding: string;
  isVisible: (id: BrokerageColumn) => boolean;
  /** `useColumnHeaderActions`' handlers: "Hide column" on a long-press, the sort on a click. */
  headerHandlers: (id: string) => LongPressRowHandlers | undefined;
  hasActions: boolean;
  /** Absent on a surface that does not sort (the account detail panel): plain headers, the server's order. */
  sort?: InvestmentTransactionSort;
  onSortChange?: (field: InvestmentTransactionSortField) => void;
}

/**
 * The brokerage register's `<thead>`. Where the register sorts, every column
 * header is a `SortableHeader`, and on a phone (where the card labels its own
 * values and the column header goes) the sort controls come back as a strip
 * of chips, one per visible column: a header that holds controls is replaced,
 * never hidden.
 */
export function InvestmentRegisterHead({
  wrapped,
  bare = false,
  groupedByDate,
  headerPadding,
  isVisible,
  headerHandlers,
  hasActions,
  sort,
  onSortChange,
}: InvestmentRegisterHeadProps) {
  const t = useTranslations('investments');
  const tTx = useTranslations('transactions');
  const labels: Record<InvestmentTransactionSortField, string> = {
    date: t('transactionList.dateColumn'),
    account: t('transactionList.accountColumn'),
    action: t('transactionList.actionColumn'),
    symbol: t('transactionList.symbolColumn'),
    shares: t('transactionList.sharesColumn'),
    price: t('transactionList.priceColumn'),
    charges: t('transactionList.chargesColumn'),
    total: t('transactionList.totalColumn'),
    status: tTx('list.header.status'),
  };
  const shown = (field: InvestmentTransactionSortField) =>
    !HIDEABLE.has(field) || isVisible(field as BrokerageColumn);

  if (wrapped) {
    // The card carries every column, so every visible one gets a chip. Without
    // sorting there is nothing in this header to keep, and a `<th>` bearing a
    // column label would misdescribe the single card cell below.
    if (!sort || !onSortChange) return null;
    return (
      <thead className={bare ? undefined : 'bg-gray-50 dark:bg-gray-800'}>
        <tr
          role="row"
          aria-label={tTx('list.sort.stripLabel')}
          className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${bare ? '' : 'px-4 py-2'}`}
        >
          {INVESTMENT_TRANSACTION_SORT_FIELDS.filter(shown).map((field) => (
            <SortableHeader<InvestmentTransactionSortField>
              key={field}
              field={field}
              sortField={sort.field}
              sortDirection={sort.direction}
              onSort={onSortChange}
              className={PHONE_HEADER_CLASS}
            >
              {labels[field]}
            </SortableHeader>
          ))}
        </tr>
      </thead>
    );
  }

  const columns = INVESTMENT_TRANSACTION_SORT_FIELDS.filter(
    (field) => shown(field) && !(groupedByDate && field === 'date'),
  );
  const dateControl =
    groupedByDate && sort && onSortChange ? (
      /* Folio's date groups replace the Date column, so its sort control leads
         the header row. Marked as header controls so a press sorts by date only. */
      <span
        data-header-controls=""
        role="presentation"
        className="mr-4 inline-flex items-center"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onSortChange('date')}
          className="ui-register-sort whitespace-nowrap"
          aria-label={`${labels.date}: ${sort.field === 'date' && sort.direction === 'asc' ? '↑' : '↓'}`}
        >
          {labels.date} {sort.field === 'date' && sort.direction === 'asc' ? '↑' : '↓'}
        </button>
      </span>
    ) : null;

  return (
    <thead className="bg-gray-50 dark:bg-gray-800">
      <tr>
        {columns.map((field) => {
          const className = `${headerPadding} ${HEADER_TEXT} ${COLUMN_CLASS[field]} ${BROKERAGE_COLUMN_CLASS[field]}`;
          const content = (
            <>
              {field === 'action' && dateControl}
              {labels[field]}
            </>
          );
          return sort && onSortChange ? (
            <SortableHeader<InvestmentTransactionSortField>
              key={field}
              field={field}
              sortField={sort.field}
              sortDirection={sort.direction}
              onSort={onSortChange}
              align={COLUMN_ALIGN[field]}
              className={className}
              pressHandlers={headerHandlers(field)}
            >
              {content}
            </SortableHeader>
          ) : (
            <th key={field} className={className} {...headerHandlers(field)}>
              {content}
            </th>
          );
        })}
        {hasActions && (
          <th className={`${headerPadding} ${HEADER_TEXT} text-right hidden min-[480px]:table-cell sticky right-0 bg-gray-50 dark:bg-gray-800`}>
            {t('transactionList.actionsColumn')}
          </th>
        )}
      </tr>
    </thead>
  );
}
