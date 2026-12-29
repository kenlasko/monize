import { accountStatusFromLink, type AccountStatusFilter } from '@/lib/account-scope';
import { isNamedPeriod } from '@/lib/period-filter';
import { filterValues, savedParams, type SavedFilterValues } from '@/lib/saved-filters';
import {
  FROM_SAVED_PARAM,
  filtersFromParams,
  filtersToParams,
  type TransactionFilterState,
} from '@/lib/transaction-filters';

/** The parameters that are lists; every other one is a single value. */
const LIST_PARAMS = new Set([
  'accountIds', 'institutionIds', 'accountTypes', 'categoryIds', 'payeeIds', 'excludePayeeIds',
  'tagIds', 'statuses', 'originalCurrencyCodes', 'flowAccountIds',
]);

/**
 * The page's filters as they are saved: its own link, less what a saved filter
 * must not freeze. A named period is kept by name, so "Last Month" is last
 * month on the day it is used.
 */
export function savedFromTransactionFilters(
  state: TransactionFilterState,
  accountStatus: AccountStatusFilter,
): SavedFilterValues {
  const params = filtersToParams(state, { accountStatus: accountStatus || null });
  params.delete(FROM_SAVED_PARAM);
  if (isNamedPeriod(state.timePeriod)) {
    params.delete('startDate');
    params.delete('endDate');
  }
  return filterValues(
    Object.fromEntries(
      [...params].map(([name, value]) => [
        name,
        LIST_PARAMS.has(name) ? value.split(',').filter(Boolean) : value,
      ]),
    ),
  );
}

export function transactionFiltersFromSaved(values: SavedFilterValues): {
  filters: TransactionFilterState;
  accountStatus: AccountStatusFilter;
} {
  const params = savedParams(values);
  return {
    filters: { ...filtersFromParams(params), fromSaved: true },
    accountStatus: accountStatusFromLink(params) ?? '',
  };
}
