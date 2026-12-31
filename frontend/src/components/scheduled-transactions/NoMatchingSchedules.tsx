'use client';

import { useTranslations } from 'next-intl';
import { NoMatches, type FilterRemoval } from '@/components/filters/NoMatches';
import { useFilterWayOut } from '@/components/filters/useFilterWayOut';
import {
  EMPTY_BILLS_FILTERS,
  billsFilterNames,
  withoutBillsFilter,
  type BillsFilterState,
} from '@/lib/bills-filters';

/** Bills & Deposits whose filters match nothing: which one to take off. */
export function NoMatchingSchedules({
  filters,
  onChange,
  countMatching,
}: {
  filters: BillsFilterState;
  onChange: (next: BillsFilterState) => void;
  /** How many schedules a set of filters leaves. */
  countMatching: (filters: BillsFilterState) => number;
}) {
  const t = useTranslations('bills');
  const tTx = useTranslations('transactions');
  const wayOut = useFilterWayOut(filters, EMPTY_BILLS_FILTERS, onChange);
  const without = (name: string, label: string, patch: Partial<BillsFilterState>): FilterRemoval => {
    const next = { ...filters, ...patch };
    return {
      name,
      label,
      onRemove: () => wayOut.remove(patch, label),
      count: async () => countMatching(next),
    };
  };
  return (
    <NoMatches
      removals={[
        ...billsFilterNames(filters).map((name) =>
          without(
            name,
            name === 'type' ? t('viewTabs.filterLabel') : tTx(`filter.names.${name}`),
            withoutBillsFilter(name),
          ),
        ),
        ...(filters.search.trim()
          ? [without('search', tTx('filter.names.search'), { search: '' })]
          : []),
      ]}
      requestKey={JSON.stringify(filters)}
      onClearAll={wayOut.clear}
      words={{
        title: t('filters.noMatch'),
        body: t('filters.noMatchBody'),
        count: (count) => t('filters.count', { count }),
      }}
    />
  );
}
