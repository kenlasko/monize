'use client';

import { useCallback, useMemo } from 'react';
import { useSortableTable } from '@/hooks/useSortableTable';
import { useHiddenColumns } from '@/hooks/useHiddenColumns';
import { useRegisterPhoneCard } from '@/hooks/useRegisterPhoneCard';
import {
  DEFAULT_INVESTMENT_TRANSACTION_SORT,
  INVESTMENT_TRANSACTION_SORT_STORAGE_KEY,
  nextInvestmentTransactionSort,
  resolveInvestmentRegisterSort,
  type InvestmentTransactionSort,
  type InvestmentTransactionSortField,
} from '@/lib/investment-transaction-sort';
import {
  DEFAULT_TRANSACTION_SORT,
  nextTransactionSort,
  resolveRegisterSort,
  type TransactionSort,
  type TransactionSortField,
} from '@/lib/transaction-sort';

/**
 * Where the Investments page's cash register remembers its sort. Its own
 * entry rather than the Transactions page's: the two are different screens,
 * and a reader who sorts one by payee has not asked for the other to follow.
 */
export const INVESTMENTS_CASH_SORT_STORAGE_KEY = 'investments.cash.sort';

/**
 * The brokerage register's sort: the remembered one, resolved to the one in
 * force (`resolveInvestmentRegisterSort`), and the header click that moves it.
 * The click toggles from the sort on screen, never the stored one, so a click
 * on a column whose remembered sort was resolved away always moves the arrow,
 * and returns the register to page 1 (`onPageReset`): page 3 of one order is a
 * different set of rows from page 3 of another.
 */
export function useBrokerageRegisterSort(onPageReset: (page: number) => void): {
  sort: InvestmentTransactionSort;
  changeSort: (field: InvestmentTransactionSortField) => void;
} {
  const { sortField, sortDirection, setSort } = useSortableTable<InvestmentTransactionSortField>(
    INVESTMENT_TRANSACTION_SORT_STORAGE_KEY,
    DEFAULT_INVESTMENT_TRANSACTION_SORT,
  );
  const { hidden } = useHiddenColumns('investmentRegister');
  const sort = useMemo(
    () => resolveInvestmentRegisterSort({ field: sortField, direction: sortDirection }, hidden),
    [sortField, sortDirection, hidden],
  );
  const changeSort = useCallback(
    (field: InvestmentTransactionSortField) => {
      setSort(nextInvestmentTransactionSort(sort, field));
      onPageReset(1);
    },
    [sort, setSort, onPageReset],
  );
  return { sort, changeSort };
}

/**
 * The cash register's sort, resolved by the Transactions page's own rule
 * (`resolveRegisterSort`): no Account sort on one account's register, none on
 * a hidden column, and none on a field the phone card does not show while the
 * card is drawn. Storage is left alone in each case.
 */
export function useCashRegisterSort(
  isSingleAccountView: boolean,
  onPageReset: (page: number) => void,
): {
  sort: TransactionSort;
  changeSort: (field: TransactionSortField) => void;
} {
  const { sortField, sortDirection, setSort } = useSortableTable<TransactionSortField>(
    INVESTMENTS_CASH_SORT_STORAGE_KEY,
    DEFAULT_TRANSACTION_SORT,
  );
  const { hidden } = useHiddenColumns('transactions');
  // The Investments page's cash register draws no foreign-currency columns.
  const phoneCard = useRegisterPhoneCard('investments', false);
  const sort = useMemo(
    () =>
      resolveRegisterSort(
        { field: sortField, direction: sortDirection },
        isSingleAccountView,
        hidden,
        phoneCard,
      ),
    [sortField, sortDirection, isSingleAccountView, hidden, phoneCard],
  );
  const changeSort = useCallback(
    (field: TransactionSortField) => {
      setSort(nextTransactionSort(sort, field));
      onPageReset(1);
    },
    [sort, setSort, onPageReset],
  );
  return { sort, changeSort };
}
