import { hasAccountFacets, type AccountFacets, type AccountStatusFilter } from '@/lib/account-scope';
import { hasDates } from '@/lib/period-filter';
import {
  EMPTY_TRANSACTION_FILTERS,
  tagKeyConditionApplies,
  type AccountRuleState,
  type TransactionFilterState,
} from '@/lib/transaction-filters';

/** The fields each filter is made of, in the order the panel lists them. */
const FILTER_FIELDS = {
  report: ['reportSide', 'budgetFloat', 'sankeyFlow'],
  accounts: ['accountIds', 'institutionIds', 'accountTypes', 'taxAdvantaged'],
  date: ['timePeriod', 'startDate', 'endDate'],
  amount: ['amountFrom', 'amountTo', 'amountDirection'],
  category: ['categoryIds'],
  payee: ['payeeIds', 'payeeExclude'],
  tags: ['tagIds'],
  tagKey: ['tagKey', 'tagKeyOp', 'tagKeyValue'],
  status: ['statuses'],
  attachments: ['hasAttachments'],
  currency: ['originalCurrencyCodes'],
} as const satisfies Record<string, ReadonlyArray<keyof TransactionFilterState>>;

/**
 * A filter as the reader sees it: one name, one chip, one section of the
 * panel. The search is not one of them: its text stays on screen in its box.
 */
export type TransactionFilterName = keyof typeof FILTER_FIELDS;

export function accountFacetsOf(
  state: AccountRuleState,
  status: AccountStatusFilter,
): AccountFacets {
  return {
    status,
    institutionIds: state.institutionIds,
    accountTypes: state.accountTypes,
    taxAdvantaged: state.taxAdvantaged,
  };
}

/** The filters in force, in the order the panel lists them. */
export function appliedFilterNames(
  state: TransactionFilterState,
  accountStatus: AccountStatusFilter,
): TransactionFilterName[] {
  const applies: Record<TransactionFilterName, boolean> = {
    report: !!(state.reportSide || state.budgetFloat || state.sankeyFlow),
    accounts:
      state.accountIds.length > 0 || hasAccountFacets(accountFacetsOf(state, accountStatus)),
    date: hasDates(state),
    amount:
      !!(state.amountFrom || state.amountTo) ||
      state.amountDirection === 'in' ||
      state.amountDirection === 'out',
    category: state.categoryIds.length > 0,
    payee: state.payeeIds.length > 0,
    tags: state.tagIds.length > 0,
    // A contains / notContains with no term yet is no condition: the server
    // (parseTagKeyFilter) applies none, so it is not counted as one.
    tagKey: tagKeyConditionApplies(state),
    status: state.statuses.length > 0,
    attachments: state.hasAttachments !== '',
    currency: state.originalCurrencyCodes.length > 0,
  };
  return (Object.keys(FILTER_FIELDS) as TransactionFilterName[]).filter((name) => applies[name]);
}

/** The change that takes one filter off, and leaves the others alone. */
export function withoutFilter(name: TransactionFilterName): Partial<TransactionFilterState> {
  return Object.fromEntries(
    FILTER_FIELDS[name].map((field) => [field, EMPTY_TRANSACTION_FILTERS[field as keyof TransactionFilterState]]),
  );
}
