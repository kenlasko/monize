'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useSortableTable } from '@/hooks/useSortableTable';
import {
  BILLS_SORT_STORAGE_KEY,
  DEFAULT_BILLS_SORT,
  nextBillsSort,
  resolveBillsSort,
  scheduledCategoryText,
  sortBills,
  type BillsSort,
  type BillsSortField,
} from '@/lib/bills-sort';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/**
 * The Bills & Deposits list's order: the sort remembered in this browser,
 * resolved to one the list can draw, the rows in that order, and the header
 * click that moves it. The click toggles from the sort on screen, never the
 * stored one. Amount compares in the reader's default currency, Category by
 * the text its cell shows.
 */
export function useBillsSort(
  rows: readonly ScheduledTransaction[],
  convertToDefault: (amount: number, fromCurrency: string) => number | null,
  categoryLabelMap: Map<string, string>,
): {
  sorted: ScheduledTransaction[];
  sort: BillsSort;
  changeSort: (field: BillsSortField) => void;
} {
  const t = useTranslations('scheduledTransactions');
  const { sortField, sortDirection, setSort } = useSortableTable<BillsSortField>(
    BILLS_SORT_STORAGE_KEY,
    DEFAULT_BILLS_SORT,
  );
  const sort = useMemo(
    () => resolveBillsSort({ field: sortField, direction: sortDirection }),
    [sortField, sortDirection],
  );
  const sorted = useMemo(() => {
    const words = {
      investment: t('form.tabs.investment'),
      transfer: t('form.tabs.transfer'),
      split: (count: number) => t('list.splitBadge', { count }),
    };
    return sortBills(rows, sort, {
      convertToDefault,
      categoryText: (st) =>
        scheduledCategoryText(
          st,
          words,
          st.category ? (categoryLabelMap.get(st.category.id) ?? null) : null,
        ),
    });
  }, [rows, sort, convertToDefault, categoryLabelMap, t]);
  const changeSort = useCallback(
    (field: BillsSortField) => setSort(nextBillsSort(sort, field)),
    [sort, setSort],
  );
  return { sorted, sort, changeSort };
}
