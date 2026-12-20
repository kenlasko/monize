'use client';

import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import { SortableHeader } from '@/components/ui/SortableHeader';
import type { TransactionSort, TransactionSortField } from '@/lib/transaction-sort';

/**
 * A register column header: a sort control where the surface offers sorting,
 * and exactly today's cell where it does not.
 *
 * Seven surfaces draw this register and only the Transactions page passes a
 * sort, so the plain branch has to stay byte-identical -- the `inline-flex`
 * wrapper the Date column's year toggle sits in included.
 *
 * `className` is passed through whole rather than composed here: it carries
 * each column's `registerColumnClass(...)` call, and the register's column
 * guard reads those literals out of this file in source order to check them
 * against the column contract. Moving them into a lookup table would leave
 * that guard with nothing to read.
 *
 * `pressHandlers` (a hideable column's long-press / right-click "Hide column"
 * sheet, from `useColumnHeaderActions`) is forwarded on both branches: the
 * plain header spreads them so the sheet opens on every surface, and the sort
 * header hands them to `SortableHeader`, which sorts from their click instead
 * of its own so one press never both opens the sheet and sorts.
 */
export function RegisterHeader({
  field,
  sort,
  onSortChange,
  align = 'left',
  className,
  controls,
  pressHandlers,
  children,
}: {
  field: TransactionSortField;
  sort?: TransactionSort;
  onSortChange?: (field: TransactionSortField) => void;
  align?: 'left' | 'right' | 'center';
  className: string;
  controls?: React.ReactNode;
  pressHandlers?: LongPressRowHandlers;
  children: React.ReactNode;
}) {
  if (!sort || !onSortChange) {
    return (
      <th className={className} {...pressHandlers}>
        {controls ? (
          <span className="inline-flex items-center gap-1">
            {children}
            {controls}
          </span>
        ) : (
          children
        )}
      </th>
    );
  }

  return (
    <SortableHeader<TransactionSortField>
      field={field}
      sortField={sort.field}
      sortDirection={sort.direction}
      onSort={onSortChange}
      align={align}
      className={className}
      controls={controls}
      pressHandlers={pressHandlers}
    >
      {children}
    </SortableHeader>
  );
}

/**
 * The day/month date-view toggle that drops the year from the Date column. It
 * lives in the register's column header and, on a phone at Normal density, in
 * the wrapped card's slim control header -- one button, so the two cannot
 * drift.
 */
export function CompactDatesToggle({
  active,
  onToggle,
  label,
  title,
}: {
  active: boolean;
  onToggle: () => void;
  label: string;
  title: string;
}) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={active}
      aria-label={label}
      title={title}
      className={`rounded p-0.5 focus-visible:outline-2 focus-visible:outline-blue-500 ${
        active
          ? 'text-blue-600 dark:text-blue-400'
          : 'text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300'
      }`}
    >
      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V6a2 2 0 012-2h2M4 16v2a2 2 0 002 2h2m8-16h2a2 2 0 012 2v2m-4 12h2a2 2 0 002-2v-2M9 12h6" />
      </svg>
    </button>
  );
}

