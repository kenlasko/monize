'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import {
  accountRuleSuggestions,
  matchFilterSuggestions,
  notChosen,
  type PatchSuggestion,
} from '@/components/filters/filter-suggestions';
import { AccountFilterFields } from '@/components/filters/AccountFilterFields';
import { FilterBar } from '@/components/filters/FilterBar';
import { FilterChoices } from '@/components/filters/FilterChoices';
import { FilterPanel } from '@/components/filters/FilterPanel';
import { FilterSearch } from '@/components/filters/FilterSearch';
import { FilterSection } from '@/components/filters/FilterSection';
import { PanelAccountFilters } from '@/components/filters/PanelAccountFilters';
import { usePanelAccountFilters } from '@/components/filters/usePanelAccountFilters';
import { useAccountFilterText } from '@/components/filters/useAccountFilterText';
import { useFilterControls } from '@/components/filters/useFilterControls';
import { useFilterText, type FilterText, type FilterValue } from '@/components/filters/useFilterText';
import { useSavedFilters } from '@/components/filters/useSavedFilters';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import { useCategoryFilterLabels } from '@/hooks/useCategoryFilterLabels';
import type { OfferedAccount } from '@/lib/account-choice';
import {
  EMPTY_BILLS_FILTERS,
  billsAccounts,
  billsFilterNames,
  billsFiltersFromSaved,
  savedFromBillsFilters,
  withOfferedAccounts,
  withoutBillsFilter,
  type BillsFilterName,
  type BillsFilterState,
  type BillsPayeeOption,
  type BillsTypeFilter,
  listedCategoryIds,
  withUnlistedCategories,
} from '@/lib/bills-filters';
import {
  SPECIAL_CATEGORY_FILTER_IDS,
  buildCategoryFilterOptions,
  buildCategoryLabelMap,
  buildDescendantIdSet,
  isSpecialCategoryFilterId,
} from '@/lib/categoryUtils';
import type { Category } from '@/types/category';
import type { Institution } from '@/types/institution';
import { useBillsAccountFilter } from './useBillsAccountFilter';

const NONE: Institution[] = [];

const TYPES = [
  { type: 'all', countKey: 'viewTabs.filterAll' },
  { type: 'bills', countKey: 'viewTabs.filterBills' },
  { type: 'deposits', countKey: 'viewTabs.filterDeposits' },
  { type: 'transfers', countKey: 'viewTabs.filterTransfers' },
] as const;

const TYPE_LABEL_KEYS = {
  bills: 'viewTabs.chipBills',
  deposits: 'viewTabs.chipDeposits',
  transfers: 'viewTabs.chipTransfers',
} as const;

interface BillsFilterControlsProps {
  value: BillsFilterState;
  onChange: (next: BillsFilterState) => void;
  /** How many schedules each type would show. */
  typeCounts: Record<BillsTypeFilter, number>;
  /** Every account, an investment pair as one. */
  offered: readonly OfferedAccount[];
  /**
   * The ones a schedule is on, and the categories schedules use: the panel and
   * the search box offer these alone, so no choice empties the list. A saved
   * filter is still named and put on against everything.
   */
  scheduledAccounts: ReadonlySet<string>;
  scheduledCategories: ReadonlySet<string>;
  /** `undefined` while there is nothing to say of them, `null` when they could not be read. */
  institutions: Institution[] | null | undefined;
  /** The payees the schedules name. */
  payees: BillsPayeeOption[];
  categories: Category[];
  /** How many schedules the filters leave. */
  matching: number;
}

/** The Bills & Deposits filters: the bar above the list, and the panel it opens. */
export function BillsFilterControls({
  value,
  onChange,
  typeCounts,
  offered,
  scheduledAccounts,
  scheduledCategories,
  institutions,
  payees,
  categories,
  matching,
}: BillsFilterControlsProps) {
  const t = useTranslations('bills');
  const tTx = useTranslations('transactions');
  const { named, summary } = useFilterText();
  const categoryTypeLabels = useCategoryFilterLabels();
  const accounts = useMemo(() => billsAccounts(offered), [offered]);
  const accountsText = useAccountFilterText({ accounts, institutions: institutions ?? NONE });
  const active = billsFilterNames(value).length > 0 || value.search.trim() !== '';
  const controls = useFilterControls({ value, empty: EMPTY_BILLS_FILTERS, active, onChange });

  const tc = useTranslations('common');
  // One already chosen stays on offer whatever the schedules use: a filter has
  // to be visible in the control that set it.
  const listedAccounts = useMemo(
    () => accounts.filter(({ id }) => scheduledAccounts.has(id) || value.accountIds.includes(id)),
    [accounts, scheduledAccounts, value.accountIds],
  );
  const accountFilter = useBillsAccountFilter(value, listedAccounts, controls.patch);
  const { accountFilterOptions } = accountFilter;
  const payeeOptions = useMemo(() => payees.map((p) => ({ value: p.id, label: p.name })), [payees]);
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const listedCategories = useMemo(
    () => listedCategoryIds(categories, scheduledCategories, value.categoryIds),
    [categories, scheduledCategories, value.categoryIds],
  );
  // The ones that go with their parent are neither rows nor counted as choices.
  const ownCategories = (ids: string[]) => {
    const listed = listedCategoryIds(categories, scheduledCategories, ids);
    return ids.filter((id) => listed.has(id) || !categoryLabels.has(id));
  };
  const categoryOptions = useMemo(
    () =>
      withCategoryIcons(
        buildCategoryFilterOptions(
          categories.filter(({ id }) => listedCategories.has(id)),
          categoryTypeLabels,
        ).filter(({ value: id }) => listedCategories.has(id)),
        categories,
      ),
    [categories, listedCategories, categoryTypeLabels],
  );

  const labelOf = (name: BillsFilterName) =>
    name === 'type' ? t('viewTabs.filterLabel') : tTx(`filter.names.${name}`);
  // An id whose record is gone from these lists (its last schedule was
  // deleted) is still counted, so its filter is never out of sight.
  const describe = (state: BillsFilterState): FilterText[] => {
    const namesOf = (records: ReadonlyArray<{ id: string; name: string }>, ids: string[]) =>
      ids.map((id) => records.find((r) => r.id === id)?.name).filter((name) => name !== undefined);
    const valueOf: Record<BillsFilterName, () => FilterValue> = {
      type: () => ({ value: state.type === 'all' ? '' : t(TYPE_LABEL_KEYS[state.type]) }),
      accounts: () => accountsText(state, state.accountStatus),
      category: () => {
        const chosen = ownCategories(state.categoryIds);
        return named(
          chosen
            .map((id) => (isSpecialCategoryFilterId(id) ? categoryTypeLabels[id] : categoryLabels.get(id)))
            .filter((name) => name !== undefined),
          chosen.length,
        );
      },
      payee: () => named(namesOf(payees, state.payeeIds), state.payeeIds.length),
    };
    return billsFilterNames(state).map((name) => ({
      name,
      label: labelOf(name),
      ...valueOf[name](),
    }));
  };
  const described = describe(value);
  const section = (name: BillsFilterName) => ({
    name,
    label: labelOf(name),
    value: described.find((filter) => filter.name === name)?.value,
    full: described.find((filter) => filter.name === name)?.full,
  });

  // Everything the typed text can name, less what is already set.
  const candidates = useMemo<PatchSuggestion<BillsFilterState>[]>(
    () => [
      ...notChosen(payeeOptions, value.payeeIds).map((o) => ({
        id: `payee-${o.value}`,
        label: o.label,
        kind: tTx('filter.suggestions.payee'),
        patch: { payeeIds: [...value.payeeIds, o.value] },
      })),
      ...notChosen(
        [
          ...[...categoryLabels].map(([id, label]) => ({ value: id, label })),
          ...SPECIAL_CATEGORY_FILTER_IDS.map((id) => ({ value: id, label: categoryTypeLabels[id] })),
        ].filter((o) => scheduledCategories.has(o.value)),
        value.categoryIds,
      ).map((o) => ({
        id: `category-${o.value}`,
        label: o.label,
        kind: tTx('filter.suggestions.category'),
        // The list is filtered here and not by the server, which would expand a
        // category to the ones under it: named by typing, it is ticked as the
        // panel ticks it.
        patch: {
          categoryIds: [
            ...new Set([...value.categoryIds, ...buildDescendantIdSet(categories, o.value)]),
          ],
        },
      })),
      ...notChosen(accountFilterOptions, value.accountIds).map((o) => ({
        id: `account-${o.value}`,
        label: o.label,
        searchText: o.name,
        icon: o.icon,
        kind: tTx('filter.suggestions.account'),
        patch: { accountIds: [...value.accountIds, o.value] },
      })),
      ...accountRuleSuggestions({
        accounts: listedAccounts,
        institutions: institutions ?? NONE,
        state: value,
        accountStatus: value.accountStatus,
        t: tTx,
        tc,
      }),
      ...(['bills', 'deposits', 'transfers'] as const)
        .filter((type) => type !== value.type && typeCounts[type] > 0)
        .map((type) => ({
          id: `type-${type}`,
          label: t(TYPE_LABEL_KEYS[type]),
          kind: t('viewTabs.filterLabel'),
          patch: { type },
        })),
    ],
    [
      value,
      payeeOptions,
      categories,
      scheduledCategories,
      categoryLabels,
      categoryTypeLabels,
      accountFilterOptions,
      listedAccounts,
      institutions,
      typeCounts,
      t,
      tTx,
      tc,
    ],
  );
  const suggestions = useMemo(
    () => matchFilterSuggestions(candidates, controls.searchText),
    [candidates, controls.searchText],
  );
  const saved = useSavedFilters({
    surface: 'bills',
    current: savedFromBillsFilters(value),
    describe: (values) => {
      const state = withOfferedAccounts(billsFiltersFromSaved(values), offered);
      return summary(describe(state), state.search);
    },
    held: (values) => savedFromBillsFilters(withOfferedAccounts(billsFiltersFromSaved(values), offered)),
    onApply: (values) => controls.replace(withOfferedAccounts(billsFiltersFromSaved(values), offered)),
  });

  const results = t('filters.count', { count: matching });
  const accountFilters = usePanelAccountFilters(accountFilter, offered);

  return (
    <>
      <FilterBar
        search={
          <FilterSearch
            label={tTx('filter.fields.search')}
            placeholder={tTx('filter.searchPlaceholder')}
            value={controls.searchText}
            onChange={controls.setSearchText}
            onSubmit={controls.submitSearch}
            onHold={controls.holdSearch}
            suggestions={suggestions}
            onChoose={(suggestion) => controls.applyTyped(suggestion.patch)}
          />
        }
        filters={described.map((filter) => ({
          ...filter,
          editable: true,
          onRemove: () =>
            controls.remove(withoutBillsFilter(filter.name as BillsFilterName), filter.label),
        }))}
        results={results}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        canUndo={controls.canUndo}
        removedLabel={controls.removedLabel}
        onUndo={controls.undo}
        saved={saved}
      />
      <FilterPanel
        saved={saved}
        accounts={accountFilters.toSave}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        results={results}
        doneLabel={t('filters.showResults', { count: matching })}
      >
        <FilterSection {...section('type')}>
          <FilterChoices
            ariaLabel={t('viewTabs.filterLabel')}
            options={TYPES.filter(
              ({ type }) => type === 'all' || type === value.type || typeCounts[type] > 0,
            ).map(({ type, countKey }) => ({
              value: type,
              label: t(countKey, { count: typeCounts[type] }),
            }))}
            neutral="all"
            isPressed={(type) => value.type === type}
            onChoose={(type) => controls.patch({ type })}
          />
        </FilterSection>
        <FilterSection {...section('accounts')}>
          <PanelAccountFilters accounts={accountFilters}>
            <AccountFilterFields
              filters={accountFilter}
              accounts={listedAccounts}
              institutions={institutions}
            />
          </PanelAccountFilters>
        </FilterSection>
        <FilterSection {...section('category')}>
          <MultiSelectList
            variant="panel"
            options={categoryOptions}
            value={ownCategories(value.categoryIds)}
            onChange={(ticked) =>
              controls.patch({
                categoryIds: withUnlistedCategories(categories, listedCategories, ticked),
              })
            }
            searchLabel={tTx('filter.find.category')}
            ariaLabel={tTx('filter.names.category')}
            autoFocusSearch
          />
        </FilterSection>
        <FilterSection {...section('payee')}>
          <MultiSelectList
            variant="panel"
            options={payeeOptions}
            value={value.payeeIds}
            onChange={(payeeIds) => controls.patch({ payeeIds })}
            searchLabel={tTx('filter.find.payee')}
            ariaLabel={tTx('filter.names.payee')}
            autoFocusSearch
          />
        </FilterSection>
      </FilterPanel>
    </>
  );
}
