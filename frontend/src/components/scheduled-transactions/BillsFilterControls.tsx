'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import {
  matchFilterSuggestions,
  notChosen,
  type PatchSuggestion,
} from '@/components/filters/filter-suggestions';
import { AccountFilterFields } from '@/components/filters/AccountFilterFields';
import { FilterBar } from '@/components/filters/FilterBar';
import { FilterPanel } from '@/components/filters/FilterPanel';
import { FilterSearch } from '@/components/filters/FilterSearch';
import { FilterSection } from '@/components/filters/FilterSection';
import { PanelAccountFilters } from '@/components/filters/PanelAccountFilters';
import { useAccountFilterText } from '@/components/filters/useAccountFilterText';
import { useFilterControls } from '@/components/filters/useFilterControls';
import { useFilterText, type FilterText } from '@/components/filters/useFilterText';
import { useSavedFilters } from '@/components/filters/useSavedFilters';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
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
] as const;

interface BillsFilterControlsProps {
  value: BillsFilterState;
  onChange: (next: BillsFilterState) => void;
  /** How many schedules each type would show. */
  typeCounts: Record<BillsTypeFilter, number>;
  /** Every account, an investment pair as one. */
  offered: readonly OfferedAccount[];
  /** The ones a schedule is on: what typing offers, so no suggestion empties the list. */
  scheduledAccounts: ReadonlySet<string>;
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
  institutions,
  payees,
  categories,
  matching,
}: BillsFilterControlsProps) {
  const t = useTranslations('bills');
  const tTx = useTranslations('transactions');
  const { brief, summary } = useFilterText();
  const categoryTypeLabels = useCategoryFilterLabels();
  const accounts = useMemo(() => billsAccounts(offered), [offered]);
  const accountsText = useAccountFilterText({ accounts, institutions: institutions ?? NONE });
  const active = billsFilterNames(value).length > 0 || value.search.trim() !== '';
  const controls = useFilterControls({ value, empty: EMPTY_BILLS_FILTERS, active, onChange });

  const accountFilter = useBillsAccountFilter(value, accounts, controls.patch);
  const { accountFilterOptions } = accountFilter;
  const payeeOptions = useMemo(() => payees.map((p) => ({ value: p.id, label: p.name })), [payees]);
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const categoryOptions = useMemo(
    () => withCategoryIcons(buildCategoryFilterOptions(categories, categoryTypeLabels), categories),
    [categories, categoryTypeLabels],
  );

  const labelOf = (name: BillsFilterName) =>
    name === 'type' ? t('viewTabs.filterLabel') : tTx(`filter.names.${name}`);
  // An id whose record is gone from these lists (its last schedule was
  // deleted) is still counted, so its filter is never out of sight.
  const describe = (state: BillsFilterState): FilterText[] => {
    const namesOf = (records: ReadonlyArray<{ id: string; name: string }>, ids: string[]) =>
      ids.map((id) => records.find((r) => r.id === id)?.name).filter((name) => name !== undefined);
    const valueOf: Record<BillsFilterName, () => string> = {
      type: () => t(state.type === 'bills' ? 'viewTabs.chipBills' : 'viewTabs.chipDeposits'),
      accounts: () => accountsText(state, state.accountStatus),
      category: () =>
        brief(
          state.categoryIds
            .map((id) => (isSpecialCategoryFilterId(id) ? categoryTypeLabels[id] : categoryLabels.get(id)))
            .filter((name) => name !== undefined),
          state.categoryIds.length,
        ),
      payee: () => brief(namesOf(payees, state.payeeIds), state.payeeIds.length),
    };
    return billsFilterNames(state).map((name) => ({
      name,
      label: labelOf(name),
      value: valueOf[name](),
    }));
  };
  const described = describe(value);
  const section = (name: BillsFilterName) => ({
    name,
    label: labelOf(name),
    value: described.find((filter) => filter.name === name)?.value,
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
        ],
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
      ...notChosen(
        accountFilterOptions.filter((o) => scheduledAccounts.has(o.value)),
        value.accountIds,
      ).map((o) => ({
        id: `account-${o.value}`,
        label: o.label,
        searchText: o.name,
        icon: o.icon,
        kind: tTx('filter.suggestions.account'),
        patch: { accountIds: [...value.accountIds, o.value] },
      })),
      ...(['bills', 'deposits'] as const)
        .filter((type) => type !== value.type)
        .map((type) => ({
          id: `type-${type}`,
          label: t(type === 'bills' ? 'viewTabs.chipBills' : 'viewTabs.chipDeposits'),
          kind: t('viewTabs.filterLabel'),
          patch: { type },
        })),
    ],
    [value, payeeOptions, categories, categoryLabels, categoryTypeLabels, accountFilterOptions, scheduledAccounts, t, tTx],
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
            suggestions={suggestions}
            onChoose={(suggestion) => controls.applyTyped(suggestion.patch)}
          />
        }
        filters={described.map((filter) => ({
          ...filter,
          editable: true,
          onRemove: () => controls.patch(withoutBillsFilter(filter.name as BillsFilterName)),
        }))}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        canUndo={controls.canUndo}
        onUndo={controls.undo}
        saved={saved}
      />
      <FilterPanel
        saved={saved}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        doneLabel={t('filters.showResults', { count: matching })}
      >
        <FilterSection {...section('type')}>
          <div
            role="group"
            aria-label={t('viewTabs.filterLabel')}
            className={`${SEGMENTED_GROUP_CLASS} w-full`}
          >
            {TYPES.map(({ type, countKey }) => (
              <button
                key={type}
                type="button"
                aria-pressed={value.type === type}
                onClick={() => controls.patch({ type })}
                className={`${segmentClass(value.type === type)} min-h-9 flex-1 px-1.5! focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
              >
                {t(countKey, { count: typeCounts[type] })}
              </button>
            ))}
          </div>
        </FilterSection>
        <FilterSection {...section('accounts')}>
          <PanelAccountFilters filters={accountFilter} offered={offered}>
            <AccountFilterFields
              filters={accountFilter}
              accounts={accounts}
              institutions={institutions}
            />
          </PanelAccountFilters>
        </FilterSection>
        <FilterSection {...section('category')}>
          <MultiSelectList
            variant="panel"
            options={categoryOptions}
            value={value.categoryIds}
            onChange={(categoryIds) => controls.patch({ categoryIds })}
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
