'use client';

import { useTranslations } from 'next-intl';
import { NoMatches, type FilterRemoval } from '@/components/filters/NoMatches';
import { useFilterWayOut } from '@/components/filters/useFilterWayOut';
import { investmentsApi } from '@/lib/investments';
import {
  EMPTY_BROKERAGE_FILTERS,
  EMPTY_CASH_FILTERS,
  WITHOUT_BROKERAGE_FILTER,
  WITHOUT_CASH_FILTER,
  brokerageFilterNames,
  brokerageFilterQuery,
  cashFilterNames,
  cashFilterQuery,
  type BrokerageFilterValues,
  type CashFilterValues,
} from '@/lib/investment-register-filters';
import { transactionsApi } from '@/lib/transactions';
import { useBrokerageFilterLabels } from './useBrokerageFilterLabels';

interface RegisterProps<F> {
  /** The filters in force, their period worked out. */
  filters: F;
  onChange: (next: F) => void;
  /** The register's own accounts; empty for every one of them. */
  accountIds: string[];
}

/** A brokerage register whose filters match nothing: which one to take off. */
export function NoMatchingTrades({ filters, onChange, accountIds }: RegisterProps<BrokerageFilterValues>) {
  const t = useTranslations('transactions');
  const labels = useBrokerageFilterLabels();
  const wayOut = useFilterWayOut(filters, EMPTY_BROKERAGE_FILTERS, onChange);
  const without = (name: string, label: string, patch: Partial<BrokerageFilterValues>): FilterRemoval => {
    const next = { ...filters, ...patch };
    return {
      name,
      label,
      onRemove: () => wayOut.remove(patch, label),
      count: () =>
        investmentsApi
          .getTransactions({
            ...brokerageFilterQuery(next),
            accountIds: accountIds.length > 0 ? accountIds.join(',') : undefined,
            page: 1,
            limit: 1,
          })
          .then(({ pagination }) => pagination.total),
    };
  };
  return (
    <NoMatches
      removals={[
        ...brokerageFilterNames(filters).map((name) =>
          without(name, labels[name], WITHOUT_BROKERAGE_FILTER[name]),
        ),
        ...(filters.search?.trim()
          ? [without('search', t('filter.names.search'), { search: undefined })]
          : []),
      ]}
      requestKey={JSON.stringify([filters, accountIds])}
      onClearAll={wayOut.clear}
    />
  );
}

/** The same for a cash register. */
export function NoMatchingCash({ filters, onChange, accountIds }: RegisterProps<CashFilterValues>) {
  const t = useTranslations('transactions');
  const wayOut = useFilterWayOut(filters, EMPTY_CASH_FILTERS, onChange);
  const without = (name: string, patch: Partial<CashFilterValues>): FilterRemoval => {
    const label = t(`filter.names.${name}`);
    const next = { ...filters, ...patch };
    return {
      name,
      label,
      onRemove: () => wayOut.remove(patch, label),
      count: () =>
        transactionsApi
          .getAll({ ...cashFilterQuery(next), accountIds, page: 1, limit: 1 })
          .then(({ pagination }) => pagination.total),
    };
  };
  return (
    <NoMatches
      removals={[
        ...cashFilterNames(filters).map((name) => without(name, WITHOUT_CASH_FILTER[name])),
        ...(filters.search.trim() ? [without('search', { search: '' })] : []),
      ]}
      requestKey={JSON.stringify([filters, accountIds])}
      onClearAll={wayOut.clear}
    />
  );
}
