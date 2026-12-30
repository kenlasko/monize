'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DateFilterFields } from '@/components/filters/DateFilterFields';
import {
  matchFilterSuggestions,
  notChosen,
  periodSuggestions,
  type PatchSuggestion,
} from '@/components/filters/filter-suggestions';
import { FilterBar, type AppliedFilter } from '@/components/filters/FilterBar';
import { AccountFilterFields } from '@/components/filters/AccountFilterFields';
import { FilterPanel } from '@/components/filters/FilterPanel';
import { PanelAccountFilters } from '@/components/filters/PanelAccountFilters';
import { FilterSearch } from '@/components/filters/FilterSearch';
import { FilterSection } from '@/components/filters/FilterSection';
import { useFilterText } from '@/components/filters/useFilterText';
import { useSavedFilters } from '@/components/filters/useSavedFilters';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import { useCategoryFilterLabels } from '@/hooks/useCategoryFilterLabels';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import type { TransactionFilterName } from '@/lib/applied-transaction-filters';
import { offerAccounts } from '@/lib/account-choice';
import { registerAccounts } from '@/lib/account-scope';
import { SPECIAL_CATEGORY_FILTER_IDS } from '@/lib/categoryUtils';
import { currencySymbolFor } from '@/lib/currency-decimals';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { MAX_FILTER_IDS } from '@/lib/payee-selection';
import {
  savedFromTransactionFilters,
  transactionFiltersFromSaved,
} from '@/lib/saved-transaction-filters';
import type { SavedFilterValues } from '@/lib/saved-filters';
import { collectTagKeys } from '@/lib/tag-key-value';
import type { TransactionFilterState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { TransactionStatus, type SearchInterpretation } from '@/types/transaction';
import { SearchInterpretationLine } from '../SearchInterpretationLine';
import { SearchSyntaxHelp } from '../SearchSyntaxHelp';
import {
  AmountFilterFields,
  AttachmentFilterFields,
  TagKeyFilterFields,
} from './TransactionFilterFields';
import { FavouriteAccountsRow } from './FavouriteAccountsRow';
import { STATUS_LABEL_KEYS, type DescribeTransactionFilters } from './useAppliedTransactionFilters';

/** The currencies the reader works in; empty until known, or when the lookup fails. */
function useActiveCurrencyCodes(): string[] {
  const [codes, setCodes] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    exchangeRatesApi
      .getCurrencies()
      .then((rows) => {
        if (!cancelled) setCodes(rows.filter((c) => c.isActive).map((c) => c.code));
      })
      .catch(() => {
        /* the filter then offers only the codes already chosen */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return codes;
}

/** A currency as an option: its code, with its symbol where that says more than the code. */
function currencyOption(code: string) {
  const symbol = currencySymbolFor(code);
  return { value: code, label: code, icon: symbol === code ? undefined : symbol };
}

interface TransactionFilterControlsProps {
  filters: TransactionFilters;
  /** The filters in force in words (`useAppliedTransactionFilters`). */
  applied: AppliedFilter[];
  describe: DescribeTransactionFilters;
  accounts: Account[];
  /** `undefined` while there is nothing to say of them, `null` when they could not be read. */
  institutions: Institution[] | null | undefined;
  /** How the server read the search now applied. */
  searchInterpretation: SearchInterpretation | undefined;
  /** The calendar shows one month of its own, so the date filter is not in force. */
  calendarView: boolean;
  /** Rows matching now; `null` while they are being counted. */
  matching: number | null;
  /** Narrow the list to one account, as the account card's own switcher does. */
  onSwitchAccount: (accountId: string) => void;
}

/**
 * The Transactions page's filters: the favourite accounts and the bar above the
 * chart, and the panel the bar opens. All of them read and change the one state
 * `useTransactionFilters` holds.
 */
export function TransactionFilterControls({
  filters,
  applied,
  describe,
  accounts,
  institutions,
  searchInterpretation,
  calendarView,
  matching,
  onSwitchAccount,
}: TransactionFilterControlsProps) {
  const t = useTranslations('transactions');
  const stripName = useMainAccountName();
  // The register reads the cash ledger of an investment pair.
  const ledgers = useMemo(() => registerAccounts(accounts), [accounts]);
  const offeredAccounts = useMemo(
    () => offerAccounts(accounts, 'transactions', undefined, stripName),
    [accounts, stripName],
  );
  const {
    filterState: state,
    filterAccountStatus,
    applyFilterSet,
    outsideReplacements,
    searchInput,
    handleSearchChange,
    submitSearch,
    applyTypedFilter,
    patchFilters,
    clearFilters,
    canUndoClear,
    undoClearFilters,
    accountFilterOptions,
    categoryFilterOptions,
    categoryLabelMap,
    payeeFilterOptions,
    tagFilterOptions,
  } = filters;
  const categoryTypeLabels = useCategoryFilterLabels();
  const { summary } = useFilterText();
  // A coin's symbol comes from the currency registry, which can fill in later.
  useCurrencyDecimalsVersion();
  const activeCurrencies = useActiveCurrencyCodes();
  const currencyCodes = useMemo(
    () => [...new Set([...activeCurrencies, ...state.originalCurrencyCodes])].sort(),
    [activeCurrencies, state.originalCurrencyCodes],
  );
  // Offered only to someone who has KEY:VALUE tags, or a link that uses one.
  const tagKeys = useMemo(() => {
    const keys = collectTagKeys(tagFilterOptions.map((o) => o.label));
    return state.tagKey && !keys.includes(state.tagKey) ? [...keys, state.tagKey].sort() : keys;
  }, [tagFilterOptions, state.tagKey]);

  // Everything the typed text can name, less what is already set.
  const candidates = useMemo<PatchSuggestion<TransactionFilterState>[]>(() => {
    const kind = (name: string) => t(`filter.suggestions.${name}`);
    const categoryOptions = [
      ...[...categoryLabelMap].map(([value, label]) => ({ value, label })),
      ...SPECIAL_CATEGORY_FILTER_IDS.map((value) => ({ value, label: categoryTypeLabels[value] })),
    ];
    return [
      ...notChosen(payeeFilterOptions, state.payeeExclude ? [] : state.payeeIds).map((o) => ({
        id: `payee-${o.value}`,
        label: o.label,
        icon: o.icon,
        kind: kind('payee'),
        // Typed, a payee means "show these", also over an "all except" list.
        patch: {
          payeeIds: state.payeeExclude ? [o.value] : [...state.payeeIds, o.value],
          payeeExclude: false,
        },
      })),
      ...notChosen(categoryOptions, state.categoryIds).map((o) => ({
        id: `category-${o.value}`,
        label: o.label,
        kind: kind('category'),
        patch: { categoryIds: [...state.categoryIds, o.value] },
      })),
      ...notChosen(accountFilterOptions, state.accountIds).map((o) => ({
        id: `account-${o.value}`,
        label: o.label,
        searchText: o.name,
        icon: o.icon,
        kind: kind('account'),
        patch: { accountIds: [...state.accountIds, o.value] },
      })),
      ...notChosen(tagFilterOptions, state.tagIds).map((o) => ({
        id: `tag-${o.value}`,
        label: o.label,
        kind: kind('tag'),
        patch: { tagIds: [...state.tagIds, o.value] },
      })),
      ...Object.values(TransactionStatus)
        .filter((status) => !state.statuses.includes(status))
        .map((status) => ({
          id: `status-${status}`,
          label: t(STATUS_LABEL_KEYS[status]),
          kind: kind('status'),
          patch: { statuses: [...state.statuses, status] },
        })),
      ...(calendarView ? [] : periodSuggestions(t, state.timePeriod)),
      ...(['out', 'in'] as const)
        .filter((direction) => direction !== state.amountDirection)
        .map((direction) => ({
          id: `amount-${direction}`,
          label: t(`filter.amount.${direction}`),
          kind: kind('amount'),
          patch: { amountDirection: direction },
        })),
      ...(['yes', 'no'] as const)
        .filter((value) => value !== state.hasAttachments)
        .map((value) => ({
          id: `attachments-${value}`,
          label: t(value === 'yes' ? 'filter.chips.hasAttachments' : 'filter.chips.noAttachments'),
          kind: kind('attachments'),
          patch: { hasAttachments: value },
        })),
      ...currencyCodes
        .filter((code) => !state.originalCurrencyCodes.includes(code))
        .map((code) => ({
          id: `currency-${code}`,
          label: code,
          kind: kind('currency'),
          patch: { originalCurrencyCodes: [...state.originalCurrencyCodes, code] },
        })),
    ];
  }, [
    state,
    payeeFilterOptions,
    categoryLabelMap,
    categoryTypeLabels,
    accountFilterOptions,
    tagFilterOptions,
    currencyCodes,
    calendarView,
    t,
  ]);
  const suggestions = useMemo(
    () => matchFilterSuggestions(candidates, searchInput),
    [candidates, searchInput],
  );

  const valueOf = new Map(applied.map((filter) => [filter.name, filter.value]));
  const section = (name: TransactionFilterName) => ({
    name,
    label: t(`filter.names.${name}`),
    value: valueOf.get(name),
  });
  const canClear = applied.length > 0 || state.search !== '' || searchInput !== '';
  const describeSaved = (values: SavedFilterValues) => {
    const { filters: saved, accountStatus } = transactionFiltersFromSaved(values);
    return summary(describe(saved, accountStatus), saved.search);
  };
  const saved = useSavedFilters({
    surface: 'transactions',
    current: savedFromTransactionFilters(state, filterAccountStatus),
    describe: describeSaved,
    onApply: (values) => {
      const { filters: saved, accountStatus } = transactionFiltersFromSaved(values);
      applyFilterSet(saved, accountStatus);
    },
    replacements: outsideReplacements,
  });

  return (
    <>
      <FavouriteAccountsRow
        accounts={filters.filteredAccounts}
        selectedIds={state.accountIds}
        onSwitchAccount={onSwitchAccount}
        onShowAll={() => patchFilters({ accountIds: [] })}
      />
      <FilterBar
        search={
          <FilterSearch
            label={t('filter.fields.search')}
            placeholder={t('filter.searchPlaceholder')}
            value={searchInput}
            onChange={handleSearchChange}
            onSubmit={submitSearch}
            suggestions={suggestions}
            onChoose={(suggestion) => applyTypedFilter(suggestion.patch)}
            trailing={<SearchSyntaxHelp onExample={handleSearchChange} />}
          />
        }
        filters={applied}
        canClear={canClear}
        onClearAll={clearFilters}
        canUndo={canUndoClear}
        onUndo={undoClearFilters}
        saved={saved}
        note={
          state.search !== '' && <SearchInterpretationLine interpretation={searchInterpretation} />
        }
      />
      <FilterPanel
        saved={saved}
        canClear={canClear}
        onClearAll={clearFilters}
        doneLabel={
          matching === null
            ? t('filter.showResultsUnknown')
            : t('filter.showResults', { count: matching })
        }
      >
        <FilterSection {...section('accounts')}>
          <PanelAccountFilters filters={filters} offered={offeredAccounts}>
            <AccountFilterFields
              filters={filters}
              accounts={ledgers}
              institutions={institutions}
            />
          </PanelAccountFilters>
        </FilterSection>
        <FilterSection {...section('date')}>
          {calendarView ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">{t('filter.calendarDates')}</p>
          ) : (
            <DateFilterFields value={state} onChange={patchFilters} />
          )}
        </FilterSection>
        <FilterSection {...section('amount')}>
          <AmountFilterFields
            filters={filters}
            accounts={filters.selectedAccounts.length > 0 ? filters.selectedAccounts : filters.filteredAccounts}
          />
        </FilterSection>
        <FilterSection {...section('category')}>
          <MultiSelectList
            variant="panel"
            options={categoryFilterOptions}
            value={state.categoryIds}
            onChange={(categoryIds) => patchFilters({ categoryIds })}
            searchLabel={t('filter.find.category')}
            ariaLabel={t('filter.names.category')}
            autoFocusSearch
          />
        </FilterSection>
        <FilterSection {...section('payee')}>
          <MultiSelectList
            variant="panel"
            options={payeeFilterOptions}
            value={state.payeeIds}
            exclude={state.payeeExclude}
            onSelectionChange={(payeeIds, payeeExclude) => patchFilters({ payeeIds, payeeExclude })}
            maxSelected={MAX_FILTER_IDS}
            searchLabel={t('filter.find.payee')}
            ariaLabel={t('filter.names.payee')}
            autoFocusSearch
          />
        </FilterSection>
        <FilterSection {...section('tags')}>
          <MultiSelectList
            variant="panel"
            optionStyle="pills"
            options={tagFilterOptions}
            value={state.tagIds}
            onChange={(tagIds) => patchFilters({ tagIds })}
            searchLabel={t('filter.find.tags')}
            ariaLabel={t('filter.names.tags')}
            autoFocusSearch
          />
        </FilterSection>
        {tagKeys.length > 0 && (
          <FilterSection {...section('tagKey')}>
            <TagKeyFilterFields filters={filters} tagKeys={tagKeys} />
          </FilterSection>
        )}
        <FilterSection {...section('status')}>
          <MultiSelectList
            variant="panel"
            optionStyle="pills"
            showSearch={false}
            options={Object.values(TransactionStatus).map((status) => ({
              value: status,
              label: t(STATUS_LABEL_KEYS[status]),
            }))}
            value={state.statuses}
            onChange={(values) => patchFilters({ statuses: values as TransactionStatus[] })}
            ariaLabel={t('filter.names.status')}
          />
        </FilterSection>
        <FilterSection {...section('attachments')}>
          <AttachmentFilterFields filters={filters} />
        </FilterSection>
        {currencyCodes.length > 0 && (
          <FilterSection {...section('currency')}>
            <MultiSelectList
              variant="panel"
              optionStyle="pills"
              showSearch={currencyCodes.length > 8}
              options={currencyCodes.map(currencyOption)}
              value={state.originalCurrencyCodes}
              onChange={(originalCurrencyCodes) => patchFilters({ originalCurrencyCodes })}
              searchLabel={t('filter.find.currency')}
              ariaLabel={t('filter.names.currency')}
            />
          </FilterSection>
        )}
      </FilterPanel>
    </>
  );
}
